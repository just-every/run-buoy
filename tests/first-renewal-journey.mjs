import assert from 'node:assert/strict'
import {csvRows} from '../src/buoy/migrate/csv.ts'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {code,rpc} from './retention-fixture.mjs'

const key=()=>crypto.randomUUID()
const scopes='renewals.list account.inspect account.save account.contract renewal.prepare renewal.record renewals.retention task.create'
const blocked={...autonomousPolicy(),rules:[{id:'deny',class:'*',do:'blocked'}]}

// A new installation, one signed agent and no staff data entry: the agent
// brings in the customers, finds the risk and records one renewal and one loss.
export async function firstRenewalJourney(policy){
 const held=policy==='held',app=await pairedWorker({clock:Date.now,initialPolicy:held?heldPolicy():autonomousPolicy()}),{api,refresh}=app
 const day=offset=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10)
 try{
  const token=await app.signed(scopes)
  const call=(name,args,bearer=token)=>rpc(app,bearer,'tools/call',{name:'buoy.'+name,arguments:args})
  const done=(answer,disposition=held?'review':'autonomous')=>{
   assert.equal(code(answer),undefined,JSON.stringify(answer.result?.content))
   assert.equal(answer.result._meta['com.runeditrun/decision'].disposition,disposition)
   return answer.result.structuredContent
  }
  const write=async(name,args)=>done(await call(name,{...args,idempotency_key:key()}))
  const said=answer=>JSON.parse(answer.result.content[0].text)
  const native=async(path,options={})=>(await app.request('/agents/api/'+path,{cookie:app.cookie,...options})).json()
  // Company policy decides binding work: it runs, or the elected person approves the exact call.
  const binding=async(name,input,shown)=>{
   const args={...input,idempotency_key:key()},answer=await call(name,args)
   if(!held)return [done(answer),args]
   assert.equal(code(answer),'approval_required')
   const {approval}=await native('approvals/'+answer.result._meta['com.runeditrun/error'].approval.id)
   assert.ok(!name.endsWith('save')||approval.summary.items.length===1+shown.length,'Only changed fields are shown')
   for(const text of shown)assert.ok(approval.summary.items.some(item=>item.includes(text)),text)
   const {revision,summary_sha256}=approval
   assert.equal((await native('approvals/'+approval.id+'/approve',{method:'POST',body:{revision,summary_sha256}})).approval.state,'executed')
   return [done(await call(name,args),'approval'),args]
  }
  const inspect=async accountId=>done(await call('account.inspect',{accountId}))

  assert.deepEqual(done(await call('renewals.list',{})),{accounts:[]})
  const add=async(accountId,end,urgentTickets)=>{
   const {revision}=await write('account.save',{accountId,name:'Customer '+accountId,renewalDate:end,noticeDays:14,renewalEvidence:'Signed order '+accountId,
    support:{observedAt:day(0),reference:'Export fails for '+accountId,openTickets:urgentTickets,urgentTickets}})
   return write('account.contract',{accountId,accountRevision:revision,contract:{currency:'USD',contractStart:day(-300),contractEnd:end,
    source:{reference:'Signed order '+accountId,confirmedOn:day(-300)},lines:[{product:'Workspace',quantity:10,amountMinor:10000,frequency:'monthly',entitlements:'Ten seats'}]}})
  }
  const kept=await add('northwind',day(40),1),lost=await add('globex',day(50),2),calm=await add('acme',day(60),0)
  assert.equal(kept.arrMinor,120000)
  const {accounts}=done(await call('renewals.list',{}))
  assert.deepEqual(accounts.filter(a=>a.health.status==='at-risk').map(a=>a.id).sort(),['globex','northwind'])
  assert.match(JSON.stringify(accounts.find(a=>a.id==='northwind').health.reasons),/Export fails/)

  // USD 420.00 a month, signed elsewhere for three whole months: a yearly rate of 5,040.00 and 1,260.00 in all.
  const month=offset=>{const now=new Date();return new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+offset,1)).toISOString().slice(0,10)}
  const contractStart=month(-1),contractEnd=new Date(Date.parse(month(2))-86400000).toISOString().slice(0,10)
  const fern=await write('account.save',{accountId:'fern',name:'Customer fern',renewalDate:contractEnd,noticeDays:null,renewalEvidence:'Signed order fern'})
  const short=await write('account.contract',{accountId:'fern',accountRevision:fern.revision,contract:{currency:'USD',contractStart,contractEnd,
   source:{reference:'Signed order fern',confirmedOn:contractStart},lines:[{product:'Care plan',quantity:1,amountMinor:42000,frequency:'monthly',entitlements:'Care'}]}})
  assert.deepEqual([short.arrMinor,short.termMonths,short.termMinor],[504000,3,126000])
  const seen=await inspect('fern'),[open]=seen.renewals
  assert.equal(seen.contract.sourceKind,'agent-recorded','No person confirmed what an agent recorded')
  assert.match(seen.contract.recordedBy,/^agent:.+ for person:/)
  assert.deepEqual([open.forecast,open.arrMinor,open.termMinor,open.offer],['not-judged',504000,126000,null])
  const week=async()=>done(await call('renewals.list',{cohort:{metric:'worklist',from:day(0),to:day(70)}})).cohort.rows.find(r=>r.accountId==='fern')
  const due=await week()
  assert.deepEqual([due.dueOn,due.arrMinor,due.termMinor,due.offer],[contractEnd,504000,126000,null])
  // The owner decides on the page the agent links to. It is no answer from the customer.
  const {revision}=(await api('/renewals')).records.find(r=>r.id===short.renewalId)
  // The agent proposes a price in the link. It fills in the owner's form and saves nothing.
  const values={amountMinor:'45050','monthly|annual|term':'annual',months:'6',reference:'Price & "seat" review'}
  const suggestion=open.suggestOfferHref.replace(/\{([^}]+)\}/g,(_,name)=>encodeURIComponent(values[name]))
  const opened=async()=>(await app.request(suggestion.split('#')[0],{cookie:app.cookie})).text(),filled=await opened()
  assert.match(filled,/id="renewal-offer-editor" open>/)
  for(const part of ['name="amount" type="text" value="450.50"','value="annual" selected','name="months" type="number" value="6"','value="Price &amp; &quot;seat&quot; review"','name="revision" value="'+revision+'"','Nothing is saved until you save it'])assert.ok(filled.includes(part),part)
  assert.equal((await inspect('fern')).renewals[0].offer,null)
  await api('/renewals/'+short.renewalId+'/paperwork','PUT',{revision,item:'offer',value:{decision:'offer',amountMinor:45000,frequency:'monthly',months:6},reference:'Price review'})
  const [offered]=(await inspect('fern')).renewals
  const outdated=await opened()
  assert.ok(outdated.includes('suggested before this renewal changed')&&!outdated.includes('450.50'))
  assert.deepEqual([offered.offer.termMinor,offered.offer.reference,offered.outcome,offered.termMinor],[270000,'Price review',null,126000])
  assert.equal((await week()).offer,'offer')
  assert.deepEqual([offered.offer.firstDay,offered.offer.quantities],[new Date(Date.parse(contractEnd)+86400000).toISOString().slice(0,10),[{product:'Care plan',quantity:1}]])
  // Nobody owns this customer or its renewal. The agent that may record the answer records that the offer went out.
  const unsent=await write('renewal.prepare',{accountId:'fern',payload:{outcome:'churned',reason:'Left',evidence:'Mail',renewalId:short.renewalId,resultArrMinor:0}})
  assert.ok(unsent.approval.some(part=>part.startsWith('Nothing shows that the customer ever got the offer')),unsent.approval.join('\n'))
  const sending={accountId:'fern',accountRevision:(await inspect('fern')).revision,renewalId:short.renewalId,sentOn:day(0),reference:'Message 81',idempotency_key:key()}
  assert.equal(code(await call('renewal.offer_sent',{...sending,sentOn:day(1),idempotency_key:key()})),'invalid_arguments')
  const sent=done(await call('renewal.offer_sent',sending))
  assert.deepEqual(done(await call('renewal.offer_sent',sending)),sent)
  assert.deepEqual((await inspect('fern')).renewals.map(r=>[r.offer.sent.sentOn,r.offer.sent.reference,r.offer.termMinor,r.outcome]),[[day(0),'Message 81',270000,null]])
  assert.equal(code(await call('renewal.offer_sent',{...sending,accountId:'acme',accountRevision:calm.revision,renewalId:calm.renewalId,idempotency_key:key()})),'native_conflict','Without a saved offer there is nothing to send')

  // Refusals leave the record alone and say what to correct.
  const bad=await call('account.save',{accountId:'northwind',accountRevision:kept.revision,support:{observedAt:day(0),reference:'x',openTickets:0,urgentTickets:1},idempotency_key:key()})
  assert.equal(code(bad),'invalid_arguments')
  assert.match(said(bad).message,/urgentTickets cannot exceed openTickets/)
  const again=await call('account.save',{accountId:'northwind',name:'Other',renewalDate:day(9),noticeDays:1,renewalEvidence:'x',idempotency_key:key()})
  assert.equal(code(again),'native_conflict')
  assert.match(said(again).next,/account\.inspect/)
  const [local]=[await api('/agent-tokens','POST',{label:'Local reader',scopes:['renewals.list','renewal.prepare']})]
  assert.equal(code(await call('account.save',{accountId:'local',idempotency_key:key()},local.token)),'insufficient_scope')
  assert.equal((await inspect('northwind')).revision,kept.revision)

  const fixed=await write('account.save',{accountId:'northwind',accountRevision:kept.revision,support:{observedAt:day(0),reference:'Export fixed, customer confirmed',openTickets:0,urgentTickets:0}})
  const current=await inspect('northwind')
  assert.equal(current.revision,fixed.revision)
  assert.notEqual(current.health.status,'at-risk')
  assert.equal(current.renewalEvidence,'Signed order northwind')

  const prepare=(accountId,payload)=>write('renewal.prepare',{accountId,payload})
  const unlinked=await prepare('acme',{outcome:'renewed',reason:'Asked',evidence:'Call note'})
  assert.equal(code(await call('renewal.record',{accountId:'acme',proposalId:unlinked.id,idempotency_key:key()})),'native_conflict')
  const stale=await prepare('acme',{outcome:'deferred',reason:'Budget review',evidence:'Email',renewalId:calm.renewalId,resultArrMinor:120000})
  const moved={accountId:'acme',accountRevision:calm.revision,renewalDate:day(61)}
  await binding('account.save',moved,['Renewal date: '+day(61),`Last day to give notice: ${day(47)}, was ${day(46)}`,'The recorded terms still run through '+day(60)])
  assert.equal(code(await call('renewal.record',{accountId:'acme',proposalId:stale.id,idempotency_key:key()})),'revision_conflict')

  const won=await prepare('northwind',{outcome:'renewed',reason:'Export fixed',evidence:'Signed order R-9',renewalId:kept.renewalId,resultArrMinor:120000})
  const [recorded,original]=await binding('renewal.record',{accountId:'northwind',proposalId:won.id},['renewed','The yearly rate stays 1,200 USD','Export fixed','Signed order R-9','cannot be undone'])
  assert.deepEqual([recorded.outcome,recorded.renewalId],['renewed',kept.renewalId])
  assert.deepEqual(done(await call('renewal.record',original),held?'approval':'autonomous'),recorded)
  assert.equal(code(await call('renewal.record',{...original,idempotency_key:key()})),'native_conflict')
  const loss=await prepare('globex',{outcome:'churned',reason:'Reports too slow',evidence:'Customer notice 14',renewalId:lost.renewalId,resultArrMinor:0})
  const input={accountId:'globex',proposalId:loss.id}
  if(!held){
   // Losing a customer is measured by what is lost, so a small limit still holds it.
   await refresh({...autonomousPolicy(),rules:[{id:'small',class:'commitment',do:'autonomous',max:{amount:1000,currency:'USD'}},{id:'ask',class:'commitment',do:'approval',approver:['sponsor'],wait:'PT1H'},{id:'rest',class:'*',do:'autonomous'}]})
   assert.equal(code(await call('renewal.record',{...input,idempotency_key:key()})),'approval_required')
   await refresh(blocked)
   assert.equal(code(await call('renewal.record',{...input,idempotency_key:key()})),'policy_blocked')
   await refresh(autonomousPolicy(),{paused:true})
   assert.equal(code(await call('renewal.record',{...input,idempotency_key:key()})),'agents_paused')
   await refresh()
   assert.equal((await inspect('globex')).decisions.length,0)
  }
  await binding('renewal.record',input,['Customer globex left','Loses a yearly rate of 1,200 USD','Reports too slow'])

  const report=done(await call('renewals.retention',{from:day(0),to:day(70)}))
  assert.deepEqual(['retained','lost','unresolved'].map(name=>report.counts[name].commitments),[1,1,2])
  const {operator,decisions,proposals}=await api('/state')
  assert.deepEqual(decisions.map(d=>[d.accountId,d.outcome,d.reason]).sort(),[['globex','churned','Reports too slow'],['northwind','renewed','Export fixed']])
  for(const by of [...decisions.map(d=>d.recordedBy),proposals.find(p=>p.id===won.id).approvedBy])assert.match(by,new RegExp(`^agent:.+ \\[person:${operator.id}\\]$`))
  const audit=await api('/audit?action=renewal.recorded')
  assert.ok(audit.entries.length===2&&audit.entries.every(row=>row.actor.startsWith('agent:')&&row.actor.endsWith(' for person:'+operator.id)))

  // An end date sent as the day after the last covered day is corrected on the same renewal.
  const late=new Date(Date.parse(contractEnd)+86400000).toISOString().slice(0,10)
  const signed=end=>({currency:'USD',contractStart,contractEnd:end,source:{reference:'Signed order',confirmedOn:contractStart},
   lines:[{product:'Care plan',quantity:1,amountMinor:42000,frequency:'monthly',entitlements:'Care'}]})
  const sentLate=async accountId=>{
   const {revision}=await write('account.save',{accountId,name:'Customer '+accountId,renewalDate:late,noticeDays:14,renewalEvidence:'Signed order '+accountId})
   return write('account.contract',{accountId,accountRevision:revision,contract:signed(late)})
  }
  const correct=async accountId=>(await binding('account.contract',{accountId,accountRevision:(await inspect(accountId)).revision,contract:signed(contractEnd)},['Replaces']))[0]
  const periods=async accountId=>(await inspect(accountId)).renewals.map(r=>[r.id,r.renewalDate,r.termMinor])

  const wrong=await sentLate('moss')
  assert.equal(wrong.termMinor,null)
  const right=await correct('moss')
  assert.deepEqual([right.renewalId,right.termMinor],[wrong.renewalId,126000])
  assert.deepEqual(await periods('moss'),[[wrong.renewalId,contractEnd,126000]])
  const corrected=(await api('/renewals')).records.find(r=>r.id===wrong.renewalId)
  assert.deepEqual([corrected.noticeDeadline,corrected.riskReasons],[null,['Confirmed account notice terms do not match this contract end date.']])

  // Once the customer has answered, on the renewal or from the account page, it keeps its date and gets no twin.
  const elm=await sentLate('elm')
  const deferred=await prepare('elm',{outcome:'deferred',reason:'Budget review',evidence:'Email',renewalId:elm.renewalId,resultArrMinor:504000})
  await binding('renewal.record',{accountId:'elm',proposalId:deferred.id},['deferred'])
  await correct('elm')
  assert.deepEqual(await periods('elm'),[[elm.renewalId,late,null]])
  const reed=await sentLate('reed')
  const answer=await api('/proposals','POST',{accountId:'reed',kind:'renewal',payload:{outcome:'churned',reason:'customer-confirmed',evidence:'Customer letter'}},201)
  await api('/proposals/'+answer.id+'/approve','POST',{})
  await correct('reed')
  assert.deepEqual(await periods('reed'),[[reed.renewalId,late,null]])

  const terms={currency:'USD',contractStart:day(41),contractEnd:day(400),source:{reference:'Signed order R-9',confirmedOn:day(0)},lines:[{product:'Workspace',quantity:12,amountMinor:150000,frequency:'annual',entitlements:'Twelve seats'}]}
  const [next]=await binding('account.contract',{accountId:'northwind',accountRevision:recorded.accountRevision,contract:terms},['a yearly rate of 1,500 USD','The terms before them count through '+day(40)+'. These take over by themselves on '+day(41)])
  assert.deepEqual([next.arrMinor,next.renewalId,next.status],[150000,null,'scheduled'])
  const {arrMinor,contract:running,nextContracts}=await inspect('northwind')
  assert.deepEqual([arrMinor,running.contractEnd,running.status,nextContracts.map(c=>[c.contractStart,c.arrMinor])],[120000,day(40),'active',[[day(41),150000]]])
  // This installation has no mail service, so its route does not send the owner to a switch that refuses.
  assert.match((await api('/outreach')).routes.renewals.reason,/the owner cannot turn on sending yet/)
  assert.deepEqual(nextContracts[0].lines,terms.lines,'What was bought can be read back as it was recorded')

  // The customer took the saved offer: one yes records the answer, the next terms and the renewal date.
  const start=late,months=new Date(start);months.setUTCMonth(months.getUTCMonth()+6)
  const end=new Date(months-86400000).toISOString().slice(0,10)
  const nextContract={...signed(end),contractStart:start,source:{reference:'Signed order F-2',confirmedOn:day(0)},lines:[{product:'Care plan',quantity:1,amountMinor:45000,frequency:'monthly',entitlements:'Care'}]}
  const yearOn=date=>new Date(Date.parse(date)+365*86400000).toISOString().slice(0,10)
  const skipping=await call('renewal.prepare',{accountId:'fern',idempotency_key:key(),payload:{outcome:'renewed-with-expansion',reason:'Took the offer',evidence:'Signed order F-2',renewalId:short.renewalId,nextContract:{...nextContract,contractStart:yearOn(start),contractEnd:yearOn(end)}}})
  assert.equal(code(skipping),'invalid_arguments')
  assert.match(said(skipping).message,/leaves a whole year without terms after the recorded ones/)
  const mistaken=await prepare('fern',{outcome:'churned',reason:'Misread the mail',evidence:'Mail',renewalId:short.renewalId,resultArrMinor:0})
  const accepted=await prepare('fern',{outcome:'renewed-with-expansion',reason:'Took the offer',evidence:'Signed order F-2',renewalId:short.renewalId,nextContract,noticeDays:45})
  // The agent's new draft withdrew its own mistaken one, and the notice asking for its approval.
  assert.deepEqual((await api('/state')).proposals.filter(p=>p.accountId==='fern').map(p=>p.id),[accepted.id])
  // What waits for a yes stands above the board, and the link leads to its button.
  const waits=await (await app.request('/app/renewals?renewal='+short.renewalId,{cookie:app.cookie})).text(),at=waits.indexOf('id="renewals-waiting"')
  assert.ok(at>0&&at<waits.indexOf('id="renewal-board"')&&waits.includes('/app/renewals?renewal='+short.renewalId+'#renewal-approvals">Customer fern</a>'))
  assert.ok(waits.indexOf('id="renewal-approve-'+accepted.id)>waits.indexOf('id="renewal-approvals"'))
  assert.deepEqual((await api('/notifications')).items.filter(n=>n.accountId==='fern'&&n.type==='approval').length,1)
  assert.ok(code(await call('renewal.record',{accountId:'fern',proposalId:mistaken.id,idempotency_key:key()})))
  assert.ok(accepted.approval.some(part=>/^Exactly the offer .+: 2,700 USD for 6 months/.test(part)),accepted.approval.join('\n'))
  const narrow=await app.signed('renewal.record')
  assert.equal(code(await call('renewal.record',{accountId:'fern',proposalId:accepted.id,idempotency_key:key()},narrow)),'insufficient_scope')
  const [done1]=await binding('renewal.record',{accountId:'fern',proposalId:accepted.id},['renewed for more','Records the next terms: '+start+' through '+end+', 2,700 USD in all for 6 months','Moves the renewal date','Replaces the renewal evidence on the account, now “','Exactly the offer'])
  assert.deepEqual([done1.renewalDate,done1.resultArrMinor],[end,540000])
  assert.ok(accepted.approval.some(part=>/The notice period goes from .+ to 45 days\./.test(part)&&part.endsWith(` The last day to give notice is then ${new Date(Date.parse(end)-45*86400000).toISOString().slice(0,10)}.`)),accepted.approval.join('\n'))
  assert.equal((await api('/state')).accounts.find(a=>a.id==='fern').noticeDays,45)
  const renewed=await inspect('fern')
  assert.deepEqual([renewed.renewalDate,renewed.contract.contractEnd,renewed.nextContracts.map(c=>[c.contractStart,c.termMinor]),renewed.decisions.length],[end,contractEnd,[[start,270000]],1])
  assert.equal(!!renewed.decisions[0].approvedBy,held)
  // On the way out, a customer who gave notice is still in force, and what they answered stands beside it with the terms it is about.
  const [columns,...customers]=csvRows(await (await app.request('/api/buoy/company-files/customers.csv',{cookie:app.cookie})).text())
  const left=id=>{const row=customers.find(row=>row[0]===id);return ['Contract','Recorded outcome','Outcome is for terms to'].map(name=>row[columns.indexOf(name)])}
  assert.deepEqual(['globex','reed','elm','fern','northwind','acme'].map(left),[['in force','churned',day(50)],['in force','churned',late],['in force','deferred',late],
   ['in force','renewed-with-expansion',contractEnd],['in force','renewed',day(40)],['in force','','']])
  // Money comes in after the signature, so a decided renewal still takes a colleague's step.
  await write('task.create',{accountId:'fern',accountRevision:renewed.revision,renewalId:short.renewalId,title:'Ask when the invoice is paid',dueDate:day(30)})
  if(held){
   // Erasure clears the customer's words from reviews and approvals and closes a pending call.
   const pending=await call('account.save',{accountId:'northwind',accountRevision:next.revision,renewalDate:day(400),idempotency_key:key()})
   const id=pending.result._meta['com.runeditrun/error'].approval.id
   const copies=async()=>(await app.db.prepare('SELECT saved,result FROM agent_door_approvals UNION ALL SELECT saved,NULL FROM agent_door_reviews').all()).results
    .filter(row=>/Customer northwind|Export f|Signed order (northwind|R-9)|Twelve seats/.test(JSON.stringify(row))).length
   assert.ok(await copies()>=6)
   await api('/accounts/northwind','DELETE',{confirmation:'Customer northwind'})
   assert.equal((await native('approvals/'+id)).approval.state,'expired')
   // The other customers' complaints stay.
   assert.equal(await copies(),2)
   const back=await call('account.save',{accountId:'northwind',name:'Back',renewalDate:day(9),noticeDays:1,renewalEvidence:'x',idempotency_key:key()})
   assert.equal(code(back),'native_conflict')

   // The owner may let papers signed exactly as offered go without a yes. Anything that differs is asked, and a policy that forbids still does.
   const answered=async(id,quantity=10,notice={})=>{
    const added=await add(id,day(45),0),row=(await api('/renewals')).records.find(r=>r.id===added.renewalId)
    await api('/renewals/'+row.id+'/paperwork','PUT',{revision:row.revision,item:'offer',value:{decision:'offer',amountMinor:150000,frequency:'annual',months:12},reference:'Price review'})
    const until=new Date(day(46));until.setUTCFullYear(until.getUTCFullYear()+1)
    const paper={currency:'USD',contractStart:day(46),contractEnd:new Date(until-86400000).toISOString().slice(0,10),source:{reference:'Order '+id+' 2',confirmedOn:day(0)},lines:[{product:'Workspace',quantity,amountMinor:150000,frequency:'annual',entitlements:'Seats'}]}
    const {id:proposalId}=await prepare(id,{outcome:'renewed-with-expansion',reason:'Took the offer',evidence:'Order '+id+' 2',renewalId:row.id,nextContract:paper,...notice})
    return ()=>call('renewal.record',{accountId:id,proposalId,idempotency_key:key()})
   }
   const waiting=await answered('hazel')
   assert.equal(code(await waiting()),'approval_required','Nothing changes until the owner allows it')
   assert.equal((await api('/renewals/as-offered','PUT',{enabled:true})).asOffered.by,operator.id)
   assert.equal(code(await waiting()),'approval_required','An answer prepared before keeps waiting')
   const fewer=await answered('kapok',3),longer=await answered('maple',10,{noticeDays:90}),exact=await answered('juniper',10,{noticeDays:14})
   const notice=async id=>(await api('/notifications')).items.find(n=>n.accountId===id&&n.type==='approval').email
   assert.equal(await notice('juniper'),'pending','The owner is not mailed at once about papers that may need no yes')
   assert.equal(code(await fewer()),'approval_required')
   assert.equal(code(await longer()),'approval_required','A changed notice period is no part of the offer, so it is asked')
   await refresh(blocked)
   assert.equal(code(await exact()),'policy_blocked')
   await refresh(heldPolicy())
   assert.match(done(await exact()).effect.at(-1),/^Recorded without asking a person: it is exactly the saved offer/)
   assert.deepEqual((await api('/renewals')).recordedAsOffered.map(r=>[r.name,r.outcome,r.resultArrMinor]),[['Customer juniper renewal','renewed-with-expansion',150000]])
   // The owner is mailed about the two that wait, and never about the one that is recorded already.
   await app.scheduled()
   assert.equal(await notice('juniper'),'decided')
   for(const id of ['kapok','maple'])assert.ok(!['pending','decided'].includes(await notice(id)),id)
   const last=await answered('laurel')
   assert.equal((await api('/renewals/as-offered','PUT',{enabled:false})).asOffered,null)
   assert.equal(code(await last()),'approval_required')

   // Nobody is asked to approve a year that nobody has looked at. The same key works once the agent has, and the approval says so.
   const late=day(45+365),odd={accountId:'laurel',accountRevision:(await inspect('laurel')).revision,contract:{...signed(late),contractStart:day(65),source:{reference:'Signed order laurel',confirmedOn:day(-300)}},idempotency_key:key()}
   assert.equal(code(await call('account.contract',odd)),'invalid_arguments')
   const asked=await call('account.contract',{...odd,datesConfirmed:true})
   assert.equal(code(asked),'approval_required')
   const {approval:shown}=await native('approvals/'+asked.result._meta['com.runeditrun/error'].approval.id)
   assert.ok(shown.summary.items.some(item=>/^Buoy asked about the year, and whoever sent these terms confirmed it\./.test(item)),shown.summary.items.join('\n'))
  }
  await refresh(held?heldPolicy():autonomousPolicy(),{revoked:{agents:[],consents:[app.consent]}})
  assert.equal(code(await call('account.save',{accountId:'northwind',accountRevision:next.revision,name:'Late',idempotency_key:key()})),'unauthenticated')
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}
