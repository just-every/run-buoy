import assert from 'node:assert/strict'
import {rm} from 'node:fs/promises'
import {pairedWorker} from './cohort-journey.mjs'
import {restartedWorker} from './restarted-worker.mjs'
import {content,fixture} from './retention-fixture.mjs'
import {rpc} from './task-fixture.mjs'

const quarter={from:'2054-01-01',to:'2054-04-01'}
const terms=(contractStart,contractEnd,amountMinor)=>({
 currency:'USD',contractStart,contractEnd,source:{confirmedOn:'2054-01-19',reference:'Order '+contractStart},
 lines:[{product:'Workspace',quantity:1,amountMinor,frequency:'annual',entitlements:'One'}],
})
const end='2054-02-14',original='2054-02-28',january='2054-01-31'

// The account date already names February when the owner records January's answer.
// Three successive terms, two unfinished promises and a correction of the middle term.
export async function renewalWorklistJourney(){
 let now=Date.parse('2054-01-25T12:00:00Z')
 let app=await pairedWorker({clock:()=>now,keepPersistence:true})
 const {api,origin,directory,trust,signed}=app,accountId='marsh'
 try{
  const state=()=>api('/state')
  const record=async contract=>{
   now+=1000
   await api('/accounts/marsh/contract','POST',{revision:(await state()).accounts[0].revision,contract})
   return (await api('/renewals')).records.find(r=>r.renewalDate===contract.contractEnd).id
  }
  const prepare=(kind,payload)=>api('/proposals','POST',{accountId,kind,payload})
  const approve=({id})=>api('/proposals/'+id+'/approve','POST',{})
  const task=async(renewalId,dueDate)=>{
   const proposal=await prepare('playbook',{renewalId,title:'Check order '+dueDate,type:'renewal',dueDate})
   await approve(proposal)
   return (await state()).tasks.find(t=>t.proposalId===proposal.id)
  }
  await api('/accounts','POST',{id:accountId,name:'Marsh',renewalDate:end,noticeDays:7,renewalEvidence:'February notice clause',billing:null,
   support:{observedAt:'2054-01-20',reference:'Case M1',openTickets:1,urgentTickets:1}})
  const first=await record(terms('2053-02-01',january,120000)),old=await task(first,'2054-01-23')
  await fixture(api).close(accountId,january,'renewed',120000)
  const second=await record(terms('2054-02-01',original,180000)),current=await task(second,'2054-02-03')
  const draft=await prepare('renewal',{renewalId:second,outcome:'renewed',resultArrMinor:180000,reason:'Accepted',evidence:'Order M2'})
  const cohort=async metric=>content(await app.call('buoy.renewals.list',{cohort:{metric,...quarter}})).cohort
  assert.equal((await cohort('worklist')).rows[0].decisionDraft,'waiting-for-approval')
  const correction=terms('2054-02-01',end,180000)
  assert.equal(await record(correction),second)
  assert.equal((await app.request('/api/buoy/proposals/'+draft.id+'/approve',{method:'POST',cookie:app.cookie,body:{}})).status,409)
  // Restating the old end and correcting it again cannot revive the stale approval.
  assert.equal(await record(terms('2054-02-01',original,180000)),second)
  const restored=await cohort('worklist')
  assert.deepEqual(restored.rows.map(r=>[r.renewalId,r.dueOn,r.decisionDraft]),[[second,original,'out-of-date']])
  assert.equal(await record(correction),second)
  const before=await cohort('worklist')
  assert.deepEqual((await api('/notice-days')).days.map(d=>[d.accountId,d.left]),[[accountId,13]])
  const history=await cohort('decisions')
  const {count,expectedUsdMinor,actualCount}=(await api('/renewals/forecast?period=quarter&start='+quarter.from)).summary
  assert.deepEqual([count,expectedUsdMinor,actualCount],[2,300000,1])
  assert.deepEqual(app.outbound,[])
  await app.close()
  app=null
  await restartedWorker(directory,origin,trust,async mf=>{
   const call=async(name,args)=>{
    const {method,headers,token,body}=rpc('buoy.'+name,args,await signed(name))
    return content(await (await mf.dispatchFetch(origin+'/mcp',{method,headers:{origin,...headers,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)})).json())
   }
   const read=async metric=>(await call('renewals.list',{cohort:{metric,...quarter}})).cohort
   const inspect=()=>call('account.inspect',{accountId})
   const save=async contract=>(await call('account.contract',{accountId,accountRevision:(await inspect()).revision,contract,idempotency_key:crypto.randomUUID()})).renewalId
   const work=async()=>(await read('worklist')).rows.map(r=>[r.renewalId,r.dueOn,r.arrMinor,r.openTasks,r.nextTaskDue,r.decisionDraft])
   const middle=[second,end,180000,1,current.dueDate,'out-of-date']
   assert.deepEqual(await read('worklist'),before)
   assert.deepEqual(await read('decisions'),history)
   const {summary:reopened}=await call('renewals.forecast',{period:'quarter',start:quarter.from})
   assert.deepEqual([reopened.count,reopened.expectedUsdMinor,reopened.actualCount],[count,expectedUsdMinor,actualCount])
   assert.deepEqual(await work(),[middle])
   assert.ok(!before.rows[0].signals.some(s=>s.kind==='unlinked-decision'))
   assert.deepEqual((await read('notice_days')).rows.map(r=>[r.renewalId,r.endsOn,r.day]),[[second,end,'2054-02-07']])
   assert.equal(await save(correction),second)
   assert.deepEqual(await work(),[middle])
   const third=await save(terms('2054-02-15','2054-03-31',240000))
   assert.deepEqual(await work(),[middle,[third,'2054-03-31',240000,0,null,null]])
   const {decisions,tasks,renewals}=await inspect(),report=await read('decisions')
   assert.deepEqual(tasks.map(t=>[t.id,t.renewalId,t.dueDate,t.completedAt]),[[old.id,first,old.dueDate,null],[current.id,second,current.dueDate,null]])
   assert.deepEqual(decisions.map(d=>[d.renewalId,d.renewalDate,d.accountDate,d.outcome,d.evidence]),[[first,january,end,'renewed','Private evidence']])
   assert.deepEqual(report.rows.map(r=>[r.renewalId,r.dueOn,r.outcome]),[[first,january,'renewed']])
   assert.deepEqual(report.unlinked,[])
   assert.deepEqual(report.native[0].renewed,{terms:1,arrMinor:120000})
   assert.equal(renewals.length,3)
   const {summary}=await call('renewals.forecast',{period:'quarter',start:quarter.from})
   assert.deepEqual([summary.count,summary.expectedUsdMinor,summary.actualCount,summary.actualUsdMinor],[3,540000,1,null])
  },now)
 }finally{await app?.close();await rm(directory,{recursive:true,force:true})}
}

// An answered opportunity keeps its original date. A deferral is still work.
export async function answeredCorrectionJourney(){
 let now=Date.parse('2054-01-20T12:00:00Z')
 const app=await pairedWorker({clock:()=>now}),{api}=app
 try{
  const {account,close}=fixture(api),ids=[]
  const write=async(id,contract)=>{
   now+=1000
   const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
   await api('/accounts/'+id+'/contract','POST',{revision,contract})
  }
  for(const [id,outcome] of [['elm','renewed'],['oak','deferred']]){
   await account(id,original)
   const start='2053-03-01'
   await write(id,terms(start,original,300000))
   ids.push((await close(id,original,outcome,300000)).id)
   if(outcome==='deferred'){
    const {summary}=await api('/renewals/forecast?period=quarter&start='+quarter.from)
    assert.deepEqual([summary.count,summary.expectedUsdMinor,summary.actualCount],[2,null,1])
   }
   const corrected=terms(start,end,360000)
   await write(id,{...corrected,corrects:start})
   await write(id,corrected)
  }
  const records=(await api('/renewals')).records
  assert.deepEqual(records.map(r=>[r.accountId,r.id,r.renewalDate,r.outcome]).sort(),[['elm',ids[0],original,'renewed'],['oak',ids[1],original,'deferred']])
  const rows=async(metric,window=quarter)=>content(await app.call('buoy.renewals.list',{cohort:{metric,...window}})).cohort
  const work=await rows('worklist')
  assert.deepEqual(work.rows.map(r=>[r.renewalId,r.dueOn,r.arrMinor]),[[ids[1],end,360000]])
  assert.ok(work.rows[0].signals.some(s=>s.kind==='deferred'))
  assert.deepEqual((await rows('notice_days')).rows.map(r=>[r.renewalId,r.day,r.yearlyMinor]),[[ids[1],'2054-02-07',360000]])
  const [history]=(await rows('decisions')).native
  assert.deepEqual([history.renewed,history.deferred],[{terms:1,arrMinor:300000},{terms:1,arrMinor:300000}])
  const counts=await rows('renewals')
  assert.deepEqual([counts.numerator,counts.denominator,counts.forecasts,counts.unknown],[1,2,0,1])
  const {summary,records:forecast}=await api('/renewals/forecast?period=quarter&start='+quarter.from)
  // Only the still-pending term follows its correction. The other keeps its approved rate.
  assert.deepEqual(forecast.map(r=>[r.accountId,r.renewalDate,r.forecastUsdMinor,r.actualUsdMinor]).sort(),
   [['elm',original,300000,300000],['oak',end,360000,null]])
  assert.deepEqual([summary.count,summary.expectedUsdMinor,summary.actualCount,summary.actualUsdMinor],[2,660000,1,null])

  // A new contract can be due in the requested month before it has an opportunity.
  // Neither a prior loss nor work still open on a different term can hide its notice.
  const october={from:'2054-10-01',to:'2054-11-01'},later=terms('2054-08-01','2054-10-31',150000)
  for(const id of ['ash','fir']){
   await account(id,january)
   await write(id,terms('2053-02-01',january,10000))
   if(id==='ash')await close(id,january,'churned',0)
   await write(id,later)
  }
  const upcoming=(await rows('worklist',october)).rows.filter(r=>r.dueOn===later.contractEnd)
  assert.deepEqual(upcoming.map(r=>[r.accountId,r.renewalId,r.arrMinor]),[['ash',null,150000],['fir',null,150000]])
  assert.deepEqual((await rows('notice_days',october)).rows.map(r=>[r.accountId,r.day]),[['ash','2054-10-24'],['fir','2054-10-24']])
  assert.equal((await rows('renewals',october)).denominator,2)

  // A new rate and seat count on the very same dates must also retire a
  // stale offer form. Another open customer contributes its own rate once.
  const first='2053-05-01',last='2054-04-30',month={period:'month',start:quarter.to}
  await account('ivy',last)
  await write('ivy',terms(first,last,147500))
  const ivy=async()=>(await api('/renewals')).records.find(r=>r.accountId==='ivy')
  const {id,revision,stage,ownerId}=await ivy()
  await api('/renewals/'+id,'PUT',{revision,stage,ownerId,forecast:'at-risk',riskReasons:['Budget review']})
  await close('ivy',last,'deferred',147500)
  await api('/renewals/'+id+'/paperwork','PUT',{revision:(await ivy()).revision,item:'offer',
   value:{decision:'offer',amountMinor:150000,frequency:'annual',months:12},reference:'One seat'})
  const old=await ivy(),revised=terms(first,last,360000)
  revised.lines[0].quantity=6
  await write('ivy',{...revised,corrects:first})
  await account('pine',last)
  await write('pine',terms(first,last,100000))
  const {summary:book}=content(await app.call('buoy.renewals.forecast',month))
  assert.deepEqual([book.count,book.expectedUsdMinor,book.currencies[0].expectedMinor,book.actualUsdMinor,book.gaps],
   [2,460000,460000,null,['deferred']])
  assert.deepEqual([book.atRiskUsdMinor,book.currencies[0].atRiskMinor,book.notJudgedCount],[360000,360000,1])
  assert.equal((await api('/renewals/forecast?'+new URLSearchParams(month))).summary.expectedUsdMinor,460000)
  const save=revision=>app.request('/api/buoy/renewals/'+id+'/paperwork',{method:'PUT',cookie:app.cookie,
   body:{revision,item:'offer',value:{decision:'offer',amountMinor:330000,frequency:'annual',months:12},reference:'Six seats'}})
  assert.equal((await save(old.revision)).status,409)
  const current=await ivy()
  assert.deepEqual([current.expectedArrMinor,current.currentTerms.expectedArrMinor,current.offer],[147500,360000,old.offer])
  const page=await (await app.request('/app/renewals?renewal='+id,{cookie:app.cookie})).text()
  assert.ok(page.includes('1 × Workspace')&&page.includes('name="firstDay" type="date" value=""'))
  assert.ok(/name="quantities"[^>]*><\/textarea>/.test(page))
  assert.equal((await save(current.revision)).status,200)
  const {offer}=await ivy()
  assert.deepEqual([offer.firstDay,offer.quantities],['2054-05-01',[{product:'Workspace',quantity:6}]])
  const nextContract=terms(offer.firstDay,'2055-04-30',330000)
  nextContract.lines[0].quantity=6
  const payload={renewalId:id,nextContract,outcome:'renewed-with-contraction',reason:'Price',evidence:'Signed for six'}
  const proposal=content(await app.call('buoy.renewal.prepare',{accountId:'ivy',payload,idempotency_key:crypto.randomUUID()}))
  assert.match(proposal.approval.join(' '),/Exactly the offer .*6 × Workspace/)
  const approve=()=>api('/proposals/'+proposal.id+'/approve','POST',{})
  assert.deepEqual(await approve(),await approve())
  const {summary:after}=content(await app.call('buoy.renewals.forecast',month))
  assert.deepEqual([after.count,after.expectedUsdMinor,after.actualCount,after.actualUsdMinor,after.gaps],[2,430000,1,null,[]])
  assert.deepEqual([after.atRiskUsdMinor,after.worstUsdMinor],[0,330000])
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}
