import assert from 'node:assert/strict'
import {pairedWorker} from './cohort-journey.mjs'
import {code,content,rpc} from './retention-fixture.mjs'
import {csvRows} from '../src/buoy/migrate/csv.ts'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'

const line=amountMinor=>[{product:'Workspace',quantity:1,amountMinor,frequency:'annual',entitlements:'One workspace'}]
const terms=(contractStart,contractEnd,amountMinor,confirmedOn,reference)=>({currency:'USD',contractStart,contractEnd,lines:line(amountMinor),source:{reference,confirmedOn}})

// Renewals agreed before, inside and after a quarter. The running terms count
// until the next ones start, in the reports and in what the agent reads.
export async function renewedTermsJourney(){
 let at=Date.parse('2054-03-03T12:00:00Z')
 const app=await pairedWorker({mailSink:true,clock:()=>at})
 const api=async path=>{
  const response=await app.request('/api/buoy'+path,{cookie:app.cookie})
  assert.equal(response.status,200)
  return response.json()
 }
 try{
  const scopes='account.inspect account.save account.contract renewals.forecast'
  let token=await app.signed(scopes)
  const raw=(name,args)=>rpc(app,token,'tools/call',{name:'buoy.'+name,arguments:args}),call=async(name,args)=>content(await raw(name,args))
  const inspect=accountId=>call('account.inspect',{accountId})
  const recording=async(accountId,contract)=>({accountId,accountRevision:(await inspect(accountId)).revision,contract,idempotency_key:crypto.randomUUID()})
  const record=async(accountId,contract)=>call('account.contract',await recording(accountId,contract))
  const customer=async(accountId,end,amount=120000)=>{
   await call('account.save',{accountId,name:'Customer '+accountId,renewalDate:end,noticeDays:30,renewalEvidence:'Order '+accountId,idempotency_key:crypto.randomUUID()})
   await record(accountId,terms('2053-04-01',end,amount,'2053-04-01','Order '+accountId))
  }
  for(const id of ['early','smaller','late','lost','typo','moved'])await customer(id,'2054-03-31')
  await customer('gap','2054-02-28')

  // Wrong first days, one corrected from the same paper and one by a paper signed after the terms had begun.
  // The open renewal goes along, and nothing counts as lost, new or won back because of it.
  const open=async id=>(await inspect(id)).renewals.map(r=>[r.id,r.renewalDate,r.outcome]),[typoId,movedId]=[(await open('typo'))[0][0],(await open('moved'))[0][0]]
  await record('typo',terms('2053-07-01','2054-06-30',120000,'2053-04-01','Order typo'))
  const later=terms('2053-07-01','2054-06-30',120000,'2053-09-01','Correction moved')
  assert.equal(code(await raw('account.contract',await recording('moved',{...later,corrects:'2053-05-01'}))),'invalid_arguments')
  const moved=await record('moved',{...later,corrects:'2053-04-01'})
  assert.match(moved.effect[0],/^Replaces 2053-04-01 through 2054-03-31/)
  assert.deepEqual([await open('typo'),await open('moved')],[[[typoId,'2054-06-30',null]],[[movedId,'2054-06-30',null]]])
  const expected=async start=>{const {summary:s}=await call('renewals.forecast',{period:'quarter',start});return [s.count,s.expectedUsdMinor,s.notOfferedUsdMinor,s.endedUsdMinor]}
  assert.deepEqual(await expected('2054-04-01'),[2,240000,0,0])
  // A renewal the owner decided not to offer brings nothing and is told apart.
  const {revision:undecided}=(await api('/renewals')).records.find(r=>r.id===typoId)
  await app.api('/renewals/'+typoId+'/paperwork','PUT',{revision:undecided,item:'offer',value:{decision:'do-not-offer'},reference:'Closing the service'})
  assert.deepEqual(await expected('2054-04-01'),[2,120000,120000,0])

  const early=await record('early',terms('2054-04-01','2055-03-31',150000,'2054-03-03','Order early 2'))
  assert.equal(early.status,'scheduled')
  assert.deepEqual(early.effect,['The terms before them count through 2054-03-31. These take over by themselves on 2054-04-01.'])
  // A wrong price on the next terms is corrected in place and leaves the running ones alone.
  await record('smaller',terms('2054-04-01','2055-03-31',999999,'2054-03-03','Order smaller 2'))
  const fixed=await record('smaller',terms('2054-04-01','2055-03-31',90000,'2054-03-03','Order smaller 2'))
  assert.match(fixed.effect[0],/^Replaces 2054-04-01 through 2055-03-31, 9,999\.99 USD/)
  const gap=await record('gap',terms('2054-04-01','2055-03-31',120000,'2054-03-02','Order gap 2'))
  assert.match(gap.effect[0],/^No terms cover 2054-03-01 through 2054-03-31.+lost until 2054-03-02, when these terms were agreed/)
  const before=await inspect('early')
  assert.deepEqual([before.arrMinor,before.contract.status,before.contract.contractEnd],[120000,'active','2054-03-31'])
  assert.deepEqual(before.nextContracts.map(c=>[c.contractStart,c.arrMinor,c.status]),[['2054-04-01',150000,'scheduled']])
  const page=await (await app.request('/app/accounts/early',{cookie:app.cookie})).text()
  for(const text of ['In force now.','Next terms, from','$1,500 a year'])assert.ok(page.includes(text),text)

  // The company's own files tell the terms apart by the same rule. Two renewals for one corrected term become one, and it is the one that names whom Buoy may write to.
  const file=async name=>csvRows(await (await app.request('/api/buoy/company-files/'+name+'.csv',{cookie:app.cookie})).text()),states=async id=>(await file('contracts')).filter(r=>r[0]===id).map(r=>r[2]+' '+r[4]).sort()
  assert.deepEqual(await Promise.all(['early','typo','smaller'].map(states)),[
   ['2053-04-01 in force','2054-04-01 not started'],['2053-04-01 replaced','2053-07-01 in force'],['2053-04-01 in force','2054-04-01 not started','2054-04-01 replaced']])
  await customer('twice','2054-03-31')
  const [[twiceId]]=await open('twice')
  await app.api('/customer-fields','POST',{key:'renewal_outreach',label:'Permitted renewal and template',type:'text'})
  const {id:contact}=await app.api('/customer-people','POST',{kind:'contact',name:'Ada',accountIds:['twice'],source:'Order twice'})
  await app.api('/customer-people/'+contact+'/fields','PUT',{revision:(await api('/customer-people')).records[0].revision,values:{renewal_outreach:twiceId+':check-in'},sourceAccountId:'twice',source:'Order twice'})
  const other=terms('2054-04-01','2054-05-31',120000,'2054-03-03','Order twice 2')
  await record('twice',other)
  assert.equal((await open('twice')).length,2)
  await record('twice',{...other,corrects:'2053-04-01',source:{...other.source,reference:'Order twice 2, corrected'}})
  assert.deepEqual(await open('twice'),[[twiceId,'2054-05-31',null]])
  await app.api('/accounts/twice','DELETE',{confirmation:'Customer twice'})

  // A paper typed with the wrong year is asked about before anything is saved, in the staff form and for the agent.
  await call('account.save',{accountId:'heath',name:'Customer heath',renewalDate:'2054-03-31',noticeDays:30,renewalEvidence:'Order heath',idempotency_key:crypto.randomUUID()})
  const wrong=terms('2054-04-01','2055-03-31',70000,'2053-04-01','Order heath'),right=terms('2053-04-01','2054-03-31',70000,'2053-04-01','Order heath'),{revision:typed}=await inspect('heath')
  const fields={action:'contract',revision:typed,contractLineCount:'1',contractCurrency:'USD',contractStart:wrong.contractStart,contractEnd:wrong.contractEnd,contractReference:'Order heath',contractConfirmedOn:'2053-04-01',contractCorrects:'',contractLine0product:'Workspace',contractLine0quantity:'1',contractLine0amountMinor:'70000',contractLine0frequency:'annual',contractLine0entitlements:'One workspace'}
  const form=await app.dispatch(new Request(app.origin+'/app/accounts/heath',{method:'POST',headers:{origin:app.origin,cookie:app.cookie},body:new URLSearchParams(fields)})),asked=await form.text()
  assert.equal(form.status,400)
  for(const text of ['exactly one year later than the renewal date of this account, 2054-03-31','name="datesConfirmed">The year is right','value="2055-03-31"','value="Order heath"'])assert.ok(asked.includes(text),text)
  assert.ok(!page.includes('datesConfirmed'),'Ordinary terms have no question to answer')
  const said=answer=>JSON.parse(answer.result.content[0].text),odd=await recording('heath',wrong),refused=await raw('account.contract',odd)
  assert.equal(code(refused),'invalid_arguments')
  assert.match(said(refused).message,/^These terms run 2054-04-01 through 2055-03-31\. Their last day is exactly one year later than the renewal date.+Is the year right\? Nothing was saved/)
  assert.match(said(refused).next,/corrects.+datesConfirmed true/)
  assert.deepEqual([(await inspect('heath')).revision,(await open('heath')).length],[typed,0])
  // Somebody insists. The right paper then finds the wrong one, instead of standing beside it.
  await call('account.contract',{...odd,datesConfirmed:true})
  const twin=await raw('account.contract',await recording('heath',right))
  assert.match(said(twin).message,/exactly one year earlier than the terms recorded from 2054-04-01 through 2055-03-31, and both name the same source.+correct the ones from 2054-04-01/)
  await record('heath',{...right,corrects:'2054-04-01'})
  const [[heathId,...heathOpen],...others]=await open('heath')
  assert.deepEqual([heathOpen,others],[['2054-03-31',null],[]])
  // The mail about a waiting answer says what is asked, for how much, and that the year was asked about.
  const propose=body=>app.request('/api/buoy/proposals',{method:'POST',cookie:app.cookie,body:{accountId:'heath',kind:'renewal',payload:{outcome:'renewed-with-expansion',reason:'Private reason',evidence:'Letter',renewalId:heathId,...body}}})
  const skipped={nextContract:terms('2055-04-01','2056-03-31',90000,'2054-03-03','Order heath 2')},unsure=await propose(skipped)
  assert.equal(unsure.status,400)
  assert.match((await unsure.json()).error,/exactly 2 years later than the renewal date/)
  assert.equal((await propose({...skipped,datesConfirmed:true})).status,201)
  const mail=app.mails.at(-1)
  assert.match(mail.subject,/: Approve: Customer heath renewed for more, 900 USD a year instead of 700 USD a year$/)
  for(const text of ['the terms that end on 2054-03-31','Next terms: 2055-04-01 through 2056-03-31','Buoy asked about the year, and whoever sent these terms confirmed it.','only when an owner or administrator approves it. Prepared by '])assert.ok(mail.text.includes(text),mail.text)
  assert.ok(!mail.text.includes('Private reason'))
  await app.api('/accounts/heath','DELETE',{confirmation:'Customer heath'})

  // Nothing is written on the first day. The new terms count because it has come.
  const {revision}=before
  at=Date.parse('2054-04-05T12:00:00Z')
  await app.refresh()
  app.cookie=await app.signIn('owner@example.test')
  token=await app.signed(scopes)
  const after=await inspect('early')
  assert.deepEqual([after.revision,after.arrMinor,after.contract.contractEnd,after.nextContracts],[revision,150000,'2055-03-31',[]])
  await record('late',terms('2054-04-01','2055-03-31',120000,'2054-04-05','Order late 2'))

  // The five terms that ended without a recorded answer bring nothing to their quarter any more.
  assert.deepEqual(await expected('2054-01-01'),[5,0,0,600000])

  // One rule for the quarter and the months: next terms agreed by the measured day make a gap, not a loss.
  const quarter=await api('/revenue/retention?period=quarter&end=2054-03-31')
  const {startMinor,churnMinor,betweenTermsMinor,contractionMinor,expansionMinor,endCohortMinor,logoRetention}=quarter.usd
  assert.deepEqual([startMinor,churnMinor,betweenTermsMinor,contractionMinor,expansionMinor,endCohortMinor],[840000,0,120000,0,0,720000])
  assert.deepEqual([logoRetention.retained,logoRetention.starting],[7,7])
  assert.deepEqual(quarter.rows.map(r=>[r.accountId,r.movement]),[['early','unchanged'],['gap','between-terms'],['late','unchanged'],['lost','unchanged'],['moved','unchanged'],['smaller','unchanged'],['typo','unchanged']])
  assert.match(quarter.exceptions.find(e=>e.accountId==='gap').reason,/ended on 2054-02-28 and the next ones, already agreed, begin on 2054-04-01/)
  assert.deepEqual(quarter.upcoming.map(u=>[u.accountId,u.contractStart,u.arrMinor]),[['early','2054-04-01',150000],['gap','2054-04-01',120000],['smaller','2054-04-01',90000]])

  const monthly=(await api('/revenue')).monthly,all=id=>monthly.find(h=>h.accountId===id).months,months=id=>all(id).slice(-2).map(m=>[m.currencies[0].movement,m.currencies[0].end.arrMinor])
  assert.deepEqual(['early','smaller','late','lost','gap'].map(months),[
   [['unchanged',120000],['expansion',150000]],[['unchanged',120000],['contraction',90000]],[['unchanged',120000],['unchanged',120000]],
   [['unchanged',120000],['churn',0]],[['between-terms',0],['resumed',120000]]])
  for(const id of ['typo','moved'])assert.deepEqual(all(id).map(m=>m.month+' '+m.currencies[0].movement).filter(m=>!m.endsWith('unchanged')),['2053-07 new'],id)

  // An answer from the account page names no renewal. The file finds it by its date.
  const post=async(path,body)=>(await app.request('/api/buoy/proposals'+path,{method:'POST',cookie:app.cookie,body})).json()
  const {id:left}=await post('',{accountId:'lost',kind:'renewal',payload:{outcome:'churned',reason:'Chose another tool',evidence:'Letter'}})
  await post('/'+left+'/approve',{})
  const [head,...answers]=await file('renewals'),told=id=>answers.filter(r=>r[0]===id).map(r=>['Decision','Decided on','Reason','Offered from','Offered quantities'].map(name=>r[head.indexOf(name)]))
  assert.deepEqual([told('lost'),told('late')],[[['churned','2054-04-05','Chose another tool','','']],[['not decided','','','','']]])

  // The agreed next terms sent once more change nothing and need nobody. As a correction of the running ones they end those, which is a commitment.
  await customer('running','2055-03-31')
  const next=terms('2055-04-01','2056-03-31',90000,'2054-04-05','Order running 2')
  await record('running',next)
  await app.refresh({...autonomousPolicy(),rules:[{id:'work',class:'standard',do:'autonomous'},{id:'rest',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]})
  token=await app.signed(scopes)
  await record('running',next)
  const ending=await recording('running',{...next,corrects:'2053-04-01'})
  assert.match(said(await raw('account.contract',ending)).message,/Is the year right\? Nothing was saved/)
  assert.equal(code(await raw('account.contract',{...ending,datesConfirmed:true})),'approval_required','A year that is confirmed is no yes to the change')
  assert.equal((await inspect('running')).contract.contractEnd,'2055-03-31')
 }finally{await app.close()}
}
