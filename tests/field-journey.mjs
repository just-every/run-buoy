import assert from 'node:assert/strict'
// ACCOUNT-004: actual Worker HTTP, with only the paid mail-provider edge faked.
export async function fieldJourney({call,json,request,cookie,member,account,signIn}) {
 const read=async()=>json(await call('/fields'))
 const define=async d=>json(await call('/fields','POST',d),201)
 const defs=[{key:'seats_used',label:'Seats used',type:'number'},{key:'seats_purchased',label:'Seats purchased',type:'number'},
  {key:'plan',label:'Plan',type:'picklist',options:['Starter','Enterprise']},{key:'contract',label:'Contract value',type:'currency'},
  {key:'start',label:'Contract start',type:'date'},{key:'modules',label:'Modules',type:'multi-select',options:['Billing','Support']},
  {key:'active',label:'Active',type:'boolean'},{key:'reference',label:'Customer statement',type:'text'}]
 for(let i=0;i<10;i++)await json(await call('/accounts','POST',{...account('field-'+i),name:'Field customer '+i}),201)
 assert.equal((await request('/api/buoy/fields')).status,401)
 assert.equal((await call('/fields','POST',defs[0],{cookie:member})).status,403)
 assert.equal((await call('/fields','POST',defs[0],{headers:{origin:'https://foreign.invalid'}})).status,403)
 for(const d of defs)await define(d)
 const save=async(id,values,source='Customer-confirmed license record L-18')=>{
  const a=(await read()).accounts.find(a=>a.id===id)
  return json(await call('/accounts/'+id+'/fields','PUT',{revision:a.revision,values,source}))
 }
 const existing=(await read()).accounts.find(a=>a.id==='field-0')
 const writeInput={revision:existing.revision,values:{seats_used:12},source:'License source'}
 for(const [path,method,body] of [['/fields','GET'],['/fields','POST',defs[0]],['/fields/preview','POST',defs[0]],['/accounts/field-0/fields','PUT',writeInput]]){
  assert.equal((await request('/api/buoy'+path,{method,body})).status,401)
  if(method!=='GET'){
   assert.equal((await call(path,method,body,{headers:{origin:'https://foreign.invalid'}})).status,403)
   assert.equal((await call(path,method,body,{cookie:member})).status,403)
  }
 }
 const agent=await json(await call('/agent-tokens','POST',{label:'ACCOUNT-004 scope probe'}),201)
 for(const [path,method,body] of [['/fields','GET'],['/fields','POST',defs[0]],['/fields/preview','POST',defs[0]],['/accounts/field-0/fields','PUT',writeInput]])assert.equal((await call(path,method,body,{token:agent.token})).status,403)
 await json(await call('/agent-tokens/'+agent.id,'DELETE'))
 const values=i=>({seats_used:20+i,seats_purchased:40,plan:'Enterprise',contract:{currency:'USD',amountMinor:1200000},start:'2026-01-01',modules:['Billing'],active:true,reference:'License statement confirmed by customer'})
 for(let i=0;i<10;i++)await save('field-'+i,values(i))
 assert.equal((await call('/fields','POST',{key:'plan',label:'Package',type:'picklist',options:['Starter']})).status,400,'ACCOUNT-004 a used option cannot be removed')
 assert.equal((await call('/fields','POST',{key:'seats_used',label:'Seats',type:'text'})).status,400,'ACCOUNT-004 a used field type cannot change')
 const formula={key:'utilization',label:'Seats used divided by purchased',type:'formula',formula:'custom.seats_used / custom.seats_purchased'}
 const before=await read(),preview=await json(await call('/fields/preview','POST',formula))
 assert.equal(preview.accounts.filter(a=>a.id.startsWith('field-')).length,10,'ACCOUNT-004 preview uses ten actual accounts')
 for(let i=0;i<10;i++){const a=preview.accounts.find(a=>a.id==='field-'+i);assert.equal(a.values.utilization,(20+i)/40);assert.match(a.explanations.utilization,/custom.seats_used=/);assert.match(a.explanations.utilization,/custom.seats_purchased=40/)}
 assert.deepEqual(await read(),before,'ACCOUNT-004 preview saves no values, definition or history')
 await define(formula)
 for(const d of [
  {key:'conditional',label:'Conditional',formula:'if(custom.active == true, custom.utilization * 100, 0)'},
  {key:'days',label:'Contract duration',formula:'days(renewalDate, custom.start)'},
  {key:'rollup',label:'Portfolio notice days',formula:'sum(noticeDays)'},
  {key:'average',label:'Average notice',formula:'avg(noticeDays)'},
  {key:'count',label:'Account count',formula:'count(id)'},
  {key:'arithmetic',label:'Arithmetic',formula:'(2 + 3) * 4 - 6 / 2'},
 ])await define({...d,type:'formula'})
 let state=await read(),a=state.accounts.find(a=>a.id==='field-0')
 assert.equal(a.values.utilization,.5);assert.equal(a.values.conditional,50);assert.equal(a.values.arithmetic,17)
 assert.equal(a.values.days,(Date.parse(account().renewalDate)-Date.parse('2026-01-01'))/86400000)
 const natives=(await json(await call('/state'))).accounts,noticeTotal=natives.reduce((sum,a)=>sum+a.noticeDays,0)
 assert.equal(a.values.rollup,noticeTotal);assert.equal(a.values.average,noticeTotal/natives.length);assert.equal(a.values.count,natives.length)
 assert.match(a.explanations.rollup,/Portfolio sum\(noticeDays\)/)
 const stale=a.revision,actor=`person:${(await json(await call('/state'))).operator.id}`,source='License meter export row 88'
 await save('field-0',{...values(0),seats_used:30},source)
 state=await read();a=state.accounts.find(a=>a.id==='field-0');assert.equal(a.values.utilization,.75);assert.equal(a.values.conditional,75)
 const history=state.history.filter(h=>h.accountId==='field-0'&&h.source===source).sort((a,b)=>a.key.localeCompare(b.key))
 assert.deepEqual(history.map(({accountId,key,oldValue,newValue,actor,source})=>({accountId,key,oldValue,newValue,actor,source})),[
  {accountId:'field-0',key:'conditional',oldValue:50,newValue:75,actor,source},
  {accountId:'field-0',key:'seats_used',oldValue:20,newValue:30,actor,source},
  {accountId:'field-0',key:'utilization',oldValue:.5,newValue:.75,actor,source},
 ],'ACCOUNT-004 persisted history reconciles every input and dependent formula change exactly once')
 for(const entry of history){
  assert.match(entry.actor,/^person:/)
  assert.match(entry.recordedAt,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  const recorded=Date.parse(entry.recordedAt)
  assert.ok(Number.isFinite(recorded),'ACCOUNT-004 history records a valid UTC instant')
  assert.equal(new Date(recorded).toISOString(),entry.recordedAt)
 }
 assert.equal(new Set(history.map(entry=>entry.recordedAt)).size,1,'ACCOUNT-004 one saved change records one instant')
 assert.deepEqual(await read(),state,'ACCOUNT-004 a fresh public read retains the complete saved history')
 assert.equal((await call('/accounts/field-0/fields','PUT',{revision:stale,values:values(0),source:'stale'})).status,409)
 assert.deepEqual(await read(),state,'ACCOUNT-004 a stale write changes no values, revisions or history')
 for(const invalid of [{...values(0),plan:'Unknown'},{...values(0),start:'2026-02-30'},{...values(0),active:'true'},{...values(0),contract:{currency:'ABC',amountMinor:4}},{...values(0),utilization:.8},{...values(0),modules:['Billing','Billing']},{...values(0),seats_used:'20'},{...values(0),contract:{currency:'USD',amountMinor:-1}}]){
  const current=(await read()).accounts.find(a=>a.id==='field-0')
  assert.equal((await call('/accounts/field-0/fields','PUT',{revision:current.revision,values:invalid,source:'invalid'})).status,400)
 }
 for(const formula of ['custom.unknown / 2','custom.utilization / custom.seats_purchased','1 +','globalThis.process()']){
  const d={key:formula.includes('custom.utilization')?'utilization':'invalid',label:'Invalid',type:'formula',formula}
  assert.equal((await call('/fields/preview','POST',d)).status,400,'ACCOUNT-004 rejects unknown, circular and invalid formulas')
 }
 await save('field-0',{...values(0),seats_purchased:0});a=(await read()).accounts.find(a=>a.id==='field-0');assert.equal(a.values.utilization,null);assert.match(a.explanations.utilization,/zero/)
 await save('field-0',{...values(0),seats_purchased:null});a=(await read()).accounts.find(a=>a.id==='field-0');assert.equal(a.values.utilization,null);assert.match(a.explanations.utilization,/Missing/)
 const missingStart={...values(0)};delete missingStart.start
 await save('field-0',missingStart);assert.equal((await read()).accounts.find(a=>a.id==='field-0').values.days,null,'ACCOUNT-004 omitted keys explicitly clear their values')
 await save('field-0',{...values(0),seats_used:30})
 const segment=await json(await call('/segments','POST',{name:'ACCOUNT-004 seats over half',mode:'dynamic',rules:{match:'all',conditions:[{field:'custom.utilization',op:'gt',value:.7}]},accountIds:[],tier:null,stage:null,playbook:null}),201)
 const moneySegment={name:'ACCOUNT-004 USD contract',mode:'dynamic',rules:{match:'all',conditions:[{field:'custom.contract.amountMinor',op:'gte',value:1200000}]},accountIds:[],tier:null,stage:null,playbook:null}
 assert.equal((await call('/segments','POST',moneySegment)).status,400)
 moneySegment.rules.conditions.push({field:'custom.contract.currency',op:'eq',value:'USD'})
 const moneyRule=await json(await call('/segments','POST',moneySegment),201)
 assert.equal((await json(await call(`/segments/${moneyRule.id}/report`))).count,10)
 assert.deepEqual((await json(await call(`/segments/${segment.id}/report`))).accounts.map(a=>a.accountId).sort(),['field-0','field-9'])
 await save('field-0',values(0));assert.deepEqual((await json(await call(`/segments/${segment.id}/report`))).accounts.map(a=>a.accountId),['field-9'])
 await define({key:'native',label:'Native support count',type:'formula',formula:'support.openTickets * 2'})
 const native=(await json(await call('/state'))).accounts.find(a=>a.id==='field-0')
 await json(await call('/accounts/field-0','PUT',{...account('field-0'),name:native.name,revision:native.revision,support:{...account().support,openTickets:9}}))
 a=(await read()).accounts.find(a=>a.id==='field-0');assert.equal(a.values.native,18)
 assert.ok((await read()).history.some(h=>h.accountId==='field-0'&&h.key==='native'&&h.newValue===18&&h.source==='Calculated from current account inputs'))
 const memberRead=await json(await call('/fields','GET',undefined,{cookie:member}));assert.deepEqual(memberRead,await read())
 const adminAddress=['synthetic-buoy-2','example.test'].join('@')
 const adminResponse=await request('/auth/invite',{method:'POST',cookie,body:{email:adminAddress,displayName:'Field admin',role:'admin'}});assert.equal(adminResponse.status,202)
 const admin=await signIn(adminAddress)
 assert.equal((await call('/fields','POST',{key:'admin_note',label:'Admin note',type:'text'},{cookie:admin})).status,201)
 assert.equal((await call('/fields/preview','POST',{key:'admin_preview',label:'Admin calculation',type:'formula',formula:'noticeDays + 1'},{cookie:admin})).status,200)
 assert.equal((await request('/app/fields',{cookie})).status,200)
 assert.equal((await call('/fields/preview','POST',formula,{cookie:member})).status,403)
 await define({key:'portfolio_seat_count',label:'Portfolio accounts with seats',type:'formula',formula:'count(custom.seats_used)'})
 const confidential={...values(0)};delete confidential.seats_used
 await save('field-0',confidential,'Field customer 0 private license reference')
 await json(await call('/accounts/field-0','DELETE',{confirmation:'Field customer 0'}))
 state=await read();assert.ok(!state.accounts.some(a=>a.id==='field-0'));assert.ok(!state.history.some(h=>h.accountId==='field-0'));assert.equal(JSON.stringify(state).includes('Field customer 0 private license reference'),false,'ACCOUNT-004 ERASE-001 portfolio history retains no erased source details')

 const initial = {...account('field-at-creation'), name: 'One-step account'}
 for (const customFields of [{plan: 'Unknown'}, {unknown: 'Starter'}, {utilization: 1}, {utilization: null}, null]) {
  assert.equal((await call('/accounts', 'POST', {...initial, customFields})).status, 400)
 }
 assert.deepEqual(await read(), state, 'Invalid initial values leave accounts and field history unchanged.')
 const customFields = {plan: 'Starter', seats_used: 12, seats_purchased: 24}
 assert.equal((await request('/api/buoy/accounts', {method: 'POST', body: {...initial, customFields}})).status, 401)
 assert.equal((await call('/accounts', 'POST', {...initial, customFields}, {cookie: member})).status, 403)
 assert.equal((await call('/accounts', 'POST', {...initial, customFields}, {headers: {origin: 'https://foreign.invalid'}})).status, 403)
 assert.deepEqual(await read(), state, 'Refused initial values leave accounts and field history unchanged.')
 const created = await json(await call('/accounts', 'POST', {...initial, customFields}), 201)
 const fieldsAfterCreate = await read()
 const entry = fieldsAfterCreate.accounts.find(a => a.id === created.id)
 assert.equal(entry.revision, created.revision)
 assert.equal(entry.values.plan, 'Starter')
 assert.equal(entry.values.utilization, .5)
 assert.ok(fieldsAfterCreate.history.some(h => h.accountId === created.id && h.key === 'plan'
  && h.oldValue === null && h.newValue === 'Starter' && h.source === 'Account creation'))
 const search = await json(await call('/search?q=Starter'))
 assert.ok(search.results.some(r => r.kind === 'account' && r.id === created.id))
 assert.equal((await call('/accounts', 'POST', {...initial, name: 'Duplicate account', customFields: {plan: 'Enterprise'}})).status, 409)
 assert.equal((await call('/accounts/' + created.id, 'PUT', {...initial, revision: created.revision, customFields})).status, 400)
 assert.deepEqual(await read(), fieldsAfterCreate)

 const report = await json(await call('/reports', 'POST', {spec: {
  name: 'Accounts by plan', object: 'account', groupBy: 'custom.plan',
  measure: 'count', operation: 'count', chart: 'table', segmentId: null,
  rules: {match: 'all', conditions: []}, formula: null, sharedRoles: [],
 }}), 201)
 const csv = await call('/reports/' + report.id + '/export.csv')
 assert.equal(csv.status, 200)
 assert.match(await csv.text(), /"Accounts by plan","Starter","","1","0","1","accounts","count"/)
}
