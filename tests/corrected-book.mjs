import assert from 'node:assert/strict'
import {rm} from 'node:fs/promises'
import {pairedWorker} from './cohort-journey.mjs'
import {restartedWorker} from './restarted-worker.mjs'
import {content,fixture} from './retention-fixture.mjs'
import {rpc} from './task-fixture.mjs'

const january={from:'2054-01-01',to:'2054-02-01'},february={from:january.to,to:'2054-03-01'}
const start='2053-03-01',jan='2054-01-31',feb='2054-02-28'
const forecast='/renewals/forecast?period=quarter&start='+january.from

function recorder(app,tick){
 const {api}=app
 return async(accountId,contractStart,contractEnd,amountMinor,corrects,agent=false)=>{
  tick()
  const {revision}=(await api('/state')).accounts.find(a=>a.id===accountId)
  const contract={currency:'USD',contractStart,contractEnd,corrects,
   source:{confirmedOn:'2053-12-20',reference:'Order '+accountId+' '+contractStart+' '+contractEnd},
   lines:[{product:'Seats',quantity:1,amountMinor,frequency:'annual',entitlements:'Team'}]}
  if(agent)return content(await app.call('buoy.account.contract',{accountId,accountRevision:revision,contract,idempotency_key:crypto.randomUUID()}))
  return api('/accounts/'+accountId+'/contract','POST',{revision,contract})
 }
}

async function enter(app,tick){
 const {api}=app,{account,close}=fixture(api),record=recorder(app,tick)
 await account('grow',feb)
 const original=await record('grow',start,feb,120000)
 await account('wait',feb)
 await record('wait',start,feb,300000)
 await account('lost',jan)
 await record('lost',start,jan,90000)
 await api('/renewals/forecast/snapshots','POST',{})
 const baseline=(await api(forecast)).baseline
 const grow=await close('grow',feb,'renewed-with-expansion',150000)
 const wait=await close('wait',feb,'deferred',300000)
 const lost=await close('lost',jan,'churned',0)
 // Staff identify duplicate periods after one or both opportunities have answers.
 for(const id of ['twin','split']){
  await account(id,feb)
  await record(id,start,jan,60000)
  await close(id,jan,'churned',0)
  await record(id,february.from,feb,60000)
  if(id==='split')await close(id,feb,'renewed',60000)
  await record(id,february.from,feb,60000,start)
 }
 const {settings:{revision,stages}}=await api('/renewals')
 await api('/renewals/settings','PUT',{revision,stages,leadDays:10})
 await record('grow',start,'2054-02-14',120000,start)
 await record('grow',start,jan,120000,start,true)
 const next=await record('grow',february.from,feb,240000,undefined,true)
 assert.equal(next.renewalId,null)
 await record('wait','2053-04-01',jan,330000,start)
 await record('wait',start,feb,360000,'2053-04-01',true)
 await record('lost','2053-04-01','2054-01-10',96000,start)
 return {grow,wait,lost,original,baseline}
}

async function read(call){
 const cohort=async(metric,window=february)=>(await call('renewals.list',{cohort:{metric,...window}})).cohort
 const retention=window=>call('renewals.retention',window)
 return {work:await cohort('worklist'),notice:await cohort('notice_days'),decisions:await cohort('decisions'),
  janCounts:await cohort('renewals',january),febCounts:await cohort('renewals'),churn:await cohort('churn',january),
  january:await retention(january),february:await retention(february)}
}

function restartCall(mf,{origin,signed}){
 return async(name,args)=>{
  const {method,headers,token,body}=rpc('buoy.'+name,args,await signed(name))
  return content(await (await mf.dispatchFetch(origin+'/mcp',{method,headers:{origin,...headers,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)})).json())
 }
}

export async function correctedBookJourney(){
 let now=Date.parse('2054-02-12T12:00:00Z')
 let app=await pairedWorker({clock:()=>now,keepPersistence:true})
 const {api,directory,origin,trust,signed,refresh}=app
 try{
  const {grow,wait,lost,original,baseline}=await enter(app,()=>now+=1000)
  const records=async()=>(await api('/renewals')).records
  const saved=await records()
  const twins=saved.filter(r=>r.accountId==='twin')
  assert.equal(twins.length,2)
  assert.equal(saved.filter(r=>r.accountId==='split'&&r.outcome).length,2)
  const before=await read(async(name,args)=>content(await app.call('buoy.'+name,args)))
  const {work,notice,decisions,janCounts,febCounts,churn,january:first,february:second}=before
  assert.deepEqual([work.coverage,notice.coverage,janCounts.coverage],['partial','partial','partial'])
  assert.match(work.reason,/Multiple opportunities/)
  assert.deepEqual(work.rows.map(r=>[r.accountId,r.renewalId,r.dueOn,r.arrMinor,r.termMonths,r.termMinor]).sort(),[
   ['grow',null,feb,240000,null,null],['wait',wait.id,feb,360000,12,360000],
  ])
  assert.ok(work.rows.find(r=>r.renewalId===wait.id).signals.some(s=>s.kind==='deferred'))
  assert.deepEqual(notice.rows.map(r=>[r.accountId,r.renewalId,r.day,r.yearlyMinor]),[
   ['grow',null,'2054-02-21',240000],['wait',wait.id,'2054-02-21',360000],
  ])
  assert.deepEqual((await api('/notice-days')).days.map(d=>[d.accountId,d.left]),[['grow',9],['wait',9]])
  assert.deepEqual([janCounts,febCounts].map(c=>[c.numerator,c.denominator,c.forecasts,c.unknown]),[[0,2,0,0],[1,4,0,3]])
  assert.deepEqual([churn.numerator,churn.denominator,churn.unknown],[1,3,0])
  assert.deepEqual(first.rows.map(r=>[r.accountId,r.dueOn,r.bucket,r.dueArrMinor,r.resultArrMinor]),[
   ['lost',jan,'lost',90000,0],['twin',jan,'lost',60000,0],
  ])
  assert.equal(first.rows[0].renewalId,lost.id)
  assert.ok(first.rows[1].gaps.includes('duplicate_opportunity'))
  assert.ok(second.excluded.some(e=>e.renewalId===twins.find(r=>!r.outcome).id&&e.reason==='duplicate_opportunity'))
  const [approved,successor,disputed,deferred]=second.rows
  assert.deepEqual([disputed.accountId,disputed.bucket,disputed.renewalId,disputed.resultArrMinor],['split','unresolved',null,null])
  assert.ok(disputed.gaps.includes('conflicting_decisions'))
  assert.deepEqual([first,second].flatMap(report=>report.excluded.filter(e=>e.accountId==='split').map(e=>e.renewalId)).sort(),
   saved.filter(r=>r.accountId==='split').map(r=>r.id).sort())
  assert.deepEqual([approved.renewalId,approved.dueOn,approved.source.id,approved.bucket,approved.dueArrMinor,approved.resultArrMinor],
   [grow.id,feb,original.versionId,'expanded',120000,150000])
  assert.deepEqual([successor.accountId,successor.contractStart,successor.dueOn,successor.renewalId,successor.dueArrMinor,successor.resultArrMinor],
   ['grow',february.from,feb,null,240000,null])
  assert.ok(successor.gaps.includes('no_opportunity'))
  assert.deepEqual([deferred.renewalId,deferred.dueArrMinor,deferred.source.arrMinor,deferred.conflictingSource.arrMinor,deferred.resultArrMinor],
   [wait.id,null,300000,360000,null])
  assert.deepEqual([second.native[0].expansionArrMinor,second.native[0].comparable,first.native[0].lostArrMinor],[30000,1,150000])
  assert.deepEqual([decisions.native[0].deferred.arrMinor,decisions.native[0].grown.arrMinor],[300000,30000])
  assert.equal(baseline.length,3)
  assert.deepEqual((await api(forecast)).baseline,baseline)
  assert.deepEqual(await records(),saved)
  assert.deepEqual(app.outbound,[])
  await app.close()
  app=null
  await restartedWorker(directory,origin,trust,async mf=>{
   assert.deepEqual(await read(restartCall(mf,{origin,signed})),before)
  },now)
  now+=7*86400000
  await restartedWorker(directory,origin,trust,async mf=>{
   await refresh(undefined,{},mf)
   const call=restartCall(mf,{origin,signed})
   // Once the lead window opens, the successor gets an ID of its own.
   const {revision}=await call('account.inspect',{accountId:'grow'})
   const {renewalId}=await call('account.contract',{accountId:'grow',accountRevision:revision,idempotency_key:crypto.randomUUID(),
    contract:{currency:'USD',contractStart:february.from,contractEnd:feb,source:{reference:'Order grow February',confirmedOn:'2054-02-12'},
     lines:[{product:'Seats',quantity:1,amountMinor:240000,frequency:'annual',entitlements:'Team'}]}})
   assert.ok(renewalId&&renewalId!==grow.id)
   const after=await read(call)
   assert.deepEqual(after.work.rows.filter(r=>r.accountId==='grow').map(r=>[r.renewalId,r.arrMinor]),[[renewalId,240000]])
   assert.deepEqual(after.february.rows[0],approved)
   assert.deepEqual([after.febCounts.numerator,after.febCounts.denominator,after.febCounts.forecasts,after.febCounts.unknown],[1,4,1,2])
  },now)
  // The February snapshot still describes only the two original opportunities.
  now=Date.parse('2054-03-01T12:00:00Z')
  await restartedWorker(directory,origin,trust,async mf=>{
   await refresh(undefined,{},mf)
   const {retained}=await restartCall(mf,{origin,signed})('renewals.forecast',{period:'month',start:february.from})
   assert.deepEqual(retained,{on:'2054-02-12',count:2,expectedUsdMinor:420000,gaps:[]})
  },now)
 }finally{await app?.close();await rm(directory,{recursive:true,force:true})}
}

// Reproduce the retained shape of 0.1.44 using two periods that staff later
// identify as the same agreement. No older checkout is needed in the suite.
export async function deferredDecisionJourney(){
 let now=Date.parse('2054-01-31T12:00:00Z')
 let app=await pairedWorker({clock:()=>now,keepPersistence:true})
 const {api,db,directory,origin,trust,signed,refresh}=app,{account,close}=fixture(api),record=recorder(app,()=>now+=1000)
 const end='2054-02-19',call=async(name,args)=>content(await app.call('buoy.'+name,args))
 const list=async()=>(await api('/renewals')).records
 const post=(path,body)=>app.request('/api/buoy'+path,{method:'POST',cookie:app.cookie,body})
 try{
  for(const id of ['wait','done','split']){
   await account(id,end)
   await record(id,start,jan,id==='wait'?300000:60000)
  }
  await api('/renewals/forecast/snapshots','POST',{})
  const {baseline,summary}=await api(forecast)
  assert.deepEqual([summary.count,summary.expectedUsdMinor],[3,420000])
  now=Date.parse('2054-02-01T12:00:00Z')
  await app.refresh()
  for(const id of ['wait','done','split']){
   await close(id,jan,id==='wait'?'deferred':'churned',id==='wait'?300000:0)
   const amount=id==='wait'?360000:60000
   await record(id,february.from,end,amount)
   if(id==='split')await close(id,end,'renewed',amount)
   await record(id,february.from,end,amount,start)
  }
  // A retained billing period without a live connection. Only the owner
  // can say this is a second obligation, even on exactly the same dates.
  const bill={accountId:'wait',name:'Other agreement',ownerId:null,renewalDate:end,noticeDeadline:'2054-02-12',
   expectedArrMinor:45000,currency:'USD',contractStart:february.from,sourceVersionId:'lab-observation',sourceReference:'Lab subscription',
   sourceKind:'stripe-test',sourceCustomerId:'lab',sourceSubscriptionId:'second',sourcePeriodStart:february.from+'T00:00:00Z',
   sourcePeriodEnd:end+'T00:00:00Z',stage:'Upcoming',forecast:'not-judged',riskReasons:[],outcome:null}
  const key=[bill.sourceKind,bill.sourceCustomerId,bill.sourceSubscriptionId,bill.sourcePeriodStart,bill.sourcePeriodEnd,bill.currency]
  await db.prepare("INSERT INTO buoy_renewals(id,account_id,period_key,document,revision,created_at) VALUES('bill','wait',?,?,'first',?)")
   .bind(JSON.stringify(key),JSON.stringify(bill),new Date(now).toISOString()).run()
  const {revision}=(await api('/state')).accounts.find(a=>a.id==='wait')
  await api('/accounts/wait/agreements','POST',{revision,subscriptionId:'second',answer:'two',evidence:'Two orders'})
  const active=(await list()).find(r=>r.accountId==='wait'&&!r.outcome&&!r.sourceKind)
  await api('/renewals/'+active.id+'/paperwork','PUT',{revision:active.revision,item:'noticeDays',value:9,reference:'Corrected notice clause'})
  const records=await list(),open=id=>records.find(r=>r.accountId===id&&!r.outcome&&!r.sourceKind)
  const target=open('wait'),shadow=open('done'),answered=records.filter(r=>r.outcome)
  assert.deepEqual([records.length,answered.length,records.filter(r=>r.counted).length],[7,4,3])
  const payload={renewalId:target.id,outcome:'renewed-with-expansion',resultArrMinor:420000,reason:'accepted',evidence:'Signed expansion'}
  const proposal=(accountId,payload)=>({accountId,kind:'renewal',payload})
  const duplicate={...payload,renewalId:shadow.id}
  assert.equal((await post('/proposals',proposal('done',duplicate))).status,409)
  // A still revision-matching proposal prepared by an older Worker must
  // also be refused at approval, even though this particular ID is open.
  await db.prepare(`INSERT INTO buoy_proposals(id,account_id,kind,account_revision,snapshot,payload,prepared_by,prepared_at)
   SELECT 'older',id,'renewal',revision,document,?,'person:lab:Reader',? FROM buoy_accounts WHERE id='done'`)
   .bind(JSON.stringify({...duplicate,renewalRevision:shadow.revision,currency:'USD',resultArrMinor:'420000'}),new Date(now).toISOString()).run()
  assert.equal((await post('/proposals/older/approve',{})).status,409)
  const {id}=await api('/proposals','POST',proposal('wait',payload))
  const pending=await read(call)
  assert.deepEqual(pending.work.rows.map(r=>[r.renewalId,r.arrMinor,r.decisionDraft]),[[target.id,360000,'waiting-for-approval'],['bill',45000,null]])
  assert.ok(pending.work.rows[0].signals.some(s=>s.kind==='deferred'))
  assert.deepEqual(pending.notice.rows.map(r=>[r.renewalId,r.day,r.yearlyMinor]).sort(),[[target.id,'2054-02-10',360000],['bill','2054-02-12',45000]].sort())
  assert.deepEqual((await api('/notice-days')).days.map(d=>d.left),[9,11])
  const approve=()=>api('/proposals/'+id+'/approve','POST',{})
  assert.deepEqual(await approve(),await approve())
  const state=await api('/state')
  assert.deepEqual([state.proposals.filter(p=>p.status==='approved').length,state.decisions.length],[5,5])
  assert.deepEqual(state.decisions.filter(d=>d.proposalId===id).map(d=>[d.renewalId,d.renewalDate,d.outcome]),[[target.id,end,payload.outcome]])
  assert.deepEqual((await list()).filter(r=>r.outcome&&r.id!==target.id),answered)
  const after=await read(call)
  assert.deepEqual(after.work.rows.map(r=>r.renewalId),['bill'])
  assert.deepEqual(after.notice.rows.map(r=>r.renewalId),['bill'])
  assert.deepEqual((await api('/notice-days')).days.map(d=>d.left),[11])
  assert.deepEqual([after.febCounts.numerator,after.febCounts.denominator,after.febCounts.unknown],[1,2,1])
  const final=after.february.rows.find(r=>r.renewalId===target.id)
  assert.deepEqual([final.dueOn,final.source.id,final.bucket,final.dueArrMinor,final.resultArrMinor],[end,target.sourceVersionId,'expanded',360000,420000])
  assert.deepEqual(after.january.rows.map(r=>[r.accountId,r.bucket]),[['done','lost']])
  assert.ok(after.february.rows.find(r=>r.accountId==='split').gaps.includes('conflicting_decisions'))
  const [money]=after.february.native
  assert.deepEqual([money.comparable,money.retainedArrMinor,money.expansionArrMinor,money.resultArrMinor],[1,360000,60000,420000])
  assert.deepEqual([after.decisions.native[0].deferred.arrMinor,after.decisions.native[0].grown.arrMinor],[300000,60000])
  const page=await api(forecast)
  assert.deepEqual(page.baseline,baseline)
  assert.deepEqual([page.summary.count,page.summary.actualCount],[3,2])
  assert.ok(page.gaps.some(g=>g.includes('Conflicting decisions')))
  // Returning to the original dates must not join away the open copy.
  await record('done',start,jan,60000,february.from)
  assert.deepEqual((await list()).filter(r=>r.accountId==='done'),records.filter(r=>r.accountId==='done'))
  assert.deepEqual((await api(forecast)).baseline,baseline)
  await record('wait','2054-03-01','2054-03-31',480000)
  const successor=(await list()).find(r=>r.renewalDate==='2054-03-31')
  assert.notEqual(successor.id,target.id)
  assert.deepEqual(app.outbound,[])
  await app.close()
  app=null
  await restartedWorker(directory,origin,trust,async mf=>{
   const call=restartCall(mf,{origin,signed})
   assert.deepEqual((await read(call)).february,{...after.february,asOf:new Date(now).toISOString()})
   const {cohort}=await call('renewals.list',{cohort:{metric:'worklist',from:january.from,to:'2054-04-01'}})
   assert.deepEqual(cohort.rows.map(r=>[r.renewalId,r.arrMinor]).sort(),[['bill',45000],[successor.id,480000]].sort())
  },now)
  now=Date.parse('2054-04-01T12:00:00Z')
  await restartedWorker(directory,origin,trust,async mf=>{
   await refresh(undefined,{},mf)
   const result=await restartCall(mf,{origin,signed})('renewals.forecast',{period:'quarter',start:january.from})
   assert.deepEqual(result.retained,{on:jan,count:3,expectedUsdMinor:420000,gaps:[]})
   assert.deepEqual([result.comparison,result.accuracy],['cohort_changed',null])
  },now)
 }finally{await app?.close();await rm(directory,{recursive:true,force:true})}
}
