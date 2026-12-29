import assert from 'node:assert/strict'
import {rm} from 'node:fs/promises'
import {pairedWorker} from './cohort-journey.mjs'
import {restartedWorker} from './restarted-worker.mjs'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {code,content,fixture,rpc as request} from './retention-fixture.mjs'
import {compare,scope as forecastScope,staff} from './forecast-lab.mjs'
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
 return async(name,args,disposition)=>{
  const {method,headers,token,body}=rpc('buoy.'+name,args,await signed(name))
  return content(await (await mf.dispatchFetch(origin+'/mcp',{method,headers:{origin,...headers,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)})).json(),disposition)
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
  assert.deepEqual([decisions.native[0].lost,decisions.native[0].renewed],[{terms:2,arrMinor:150000},{terms:1,arrMinor:150000}])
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
  // Only the already-open corrected copy can take a final answer here.
  const original=answered.find(r=>r.accountId==='wait')
  assert.equal((await post('/proposals',proposal('wait',{...payload,renewalId:original.id}))).status,409)
  assert.equal((await post('/proposals',proposal('wait',{...payload,outcome:'deferred',resultArrMinor:360000}))).status,409)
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

// A normal correction after a deferral leaves just one opportunity. The
// customer answers after a separate successor is already in the pipeline.
export async function correctedDeferralJourney(){
 let now=Date.parse('2054-02-12T12:00:00Z')
 let app=await pairedWorker({clock:()=>now,keepPersistence:true})
 const {api,directory,origin,trust,signed}=app,{account,close}=fixture(api),record=recorder(app,()=>now+=1000)
 const accountId='cedar',first='2053-02-01',march='2054-03-31',window={from:january.from,to:'2054-04-01'}
 const call=async(name,args)=>content(await app.call('buoy.'+name,args))
 const list=async(call,metric)=>(await call('renewals.list',{cohort:{metric,...window}})).cohort.rows
 try{
  await account(accountId,jan)
  const original=await record(accountId,first,jan,300000)
  const {id}=await close(accountId,jan,'deferred',300000)
  const inspect=call=>call('account.inspect',{accountId})
  const [prior]=(await inspect(call)).decisions
  const month={period:'month',start:february.from}
  const offer={decision:'offer',amountMinor:330000,frequency:'annual',months:12}
  const reviewOffer=async extra=>(await api('/renewals/together?offers='+encodeURIComponent(JSON.stringify([
   {renewalId:id,reference:'Cedar proposal',offer,...extra}])))).rows[0]
  const save=async item=>(await api('/renewals/together','POST',{items:[item]})).results[0].status
  const old=await reviewOffer()
  assert.equal(old.firstDay,february.from)
  const fixed=await record(accountId,first,feb,360000,first,true)
  assert.equal(fixed.renewalId,id)
  const [row]=await list(call,'worklist')
  assert.deepEqual([row.renewalId,row.dueOn,row.arrMinor],[id,feb,360000])
  assert.ok(row.signals.some(s=>s.kind==='deferred'))
  const forecast=async start=>compare(app,await signed(forecastScope),{...month,start})
  assert.equal((await forecast(january.from)).comparison,'empty')
  const open=await forecast(february.from)
  assert.deepEqual([open.comparison,open.summary.count,open.summary.expectedUsdMinor,open.summary.signedTermUsdMinor,
   open.summary.actualCount,open.summary.actualUsdMinor,open.summary.gaps],['open',1,360000,390000,0,null,['deferred']])
  assert.equal(open.summary.currencies[0].expectedMinor,360000)
  const [current]=(await staff(app,month)).records
  assert.deepEqual([current.id,current.renewalDate,current.nativeArrMinor,current.termMonths,current.sourceVersionId],
   [id,feb,360000,13,(await call('renewals.retention',february)).rows[0].source.id])
  const page=await (await app.request('/app/renewals?renewal='+id,{cookie:app.cookie})).text()
  assert.ok(page.includes('$3,600 expected ARR')&&page.includes('$3,900 for 13 months'))
  assert.ok(page.includes('name="resultArrMinor" type="number" value="360000"'))
  assert.ok(!page.includes('/app/renewals/letter?renewal='+id))
  assert.equal(await save(old),'changed')
  assert.equal((await inspect(call)).renewals[0].offer,null)
  const revised=await reviewOffer()
  assert.deepEqual([revised.before,revised.runningTo,revised.runningNoticeDay,revised.firstDay,revised.lastDay],
   [{currency:'USD',arrMinor:360000,termMinor:390000,months:13},feb,null,'2054-03-01','2055-02-28'])
  const letter=await reviewOffer({name:'Lab',email:'lab@example.test',source:'Order',template:'check-in'})
  assert.equal(letter.seal,null)
  assert.match(letter.problem,/closed|no more messages/)
  assert.deepEqual([await save(revised),await save(revised)],['done','already'])
  const [saved]=(await inspect(call)).renewals
  assert.deepEqual([saved.renewalDate,saved.arrMinor,saved.outcome,saved.offer.firstDay,saved.offer.sent],[jan,300000,'deferred','2054-03-01',null])
  assert.deepEqual([saved.currentTerms.renewalDate,saved.currentTerms.expectedArrMinor,saved.currentTerms.termMinor],[feb,360000,390000])
  const {result}=await request(app,await signed('renewals.list'),'resources/read',{uri:row.uri})
  const evidence=JSON.parse(result.contents[0].text)
  assert.deepEqual([evidence.confirmedContract.id,evidence.currentTerms],[original.versionId,saved.currentTerms])
  assert.deepEqual(await forecast(february.from),open)
  await api('/renewals/forecast/snapshots','POST',{})
  const {baseline}=await staff(app,month)
  assert.deepEqual(baseline.map(r=>[r.id,r.sourceVersionId,r.forecastUsdMinor,r.actualUsdMinor]),[[id,current.sourceVersionId,360000,null]])
  const payload={renewalId:row.renewalId,outcome:'renewed-with-contraction',resultArrMinor:330000,reason:'Fewer seats',evidence:'Signed order Cedar'}
  const prepare=payload=>app.call('buoy.renewal.prepare',{accountId,payload,idempotency_key:crypto.randomUUID()})
  assert.equal(code(await prepare({...payload,outcome:'renewed',resultArrMinor:300000})),'invalid_arguments')
  assert.equal(code(await prepare({...payload,outcome:'deferred',resultArrMinor:360000})),'native_conflict')
  const approve=proposal=>app.request('/api/buoy/proposals/'+proposal.id+'/approve',{method:'POST',cookie:app.cookie,body:{}})
  const signedNext=content(await prepare({...payload,nextContract:{contractStart:'2054-03-01',contractEnd:'2055-02-28',currency:'USD',
   source:{reference:payload.evidence,confirmedOn:'2054-02-12'},lines:[{product:'Seats',quantity:1,amountMinor:330000,frequency:'annual',entitlements:'Team'}]}}))
  assert.match(signedNext.approval.join(' '),/Exactly the offer .*from 2054-03-01/)
  // A new source must invalidate reviews even at exactly the same price.
  const alternative=await reviewOffer({offer:{...offer,amountMinor:340000}})
  await record(accountId,first,feb,360000,first,true)
  assert.equal(await save(alternative),'changed')
  assert.equal((await approve(signedNext)).status,409)
  const stale=content(await prepare(payload))
  const successor=await record(accountId,'2054-03-01',march,450000,undefined,true)
  assert.ok(successor.renewalId&&successor.renewalId!==id)
  assert.deepEqual(await forecast(february.from),open)
  assert.equal((await forecast('2054-03-01')).summary.expectedUsdMinor,450000)
  assert.equal((await approve(stale)).status,409)
  const proposal=content(await prepare(payload))
  assert.match(proposal.approval.join(' '),/2053-02-01 through 2054-02-28.*3,600 USD.*3,300 USD/)
  const pending=await list(call,'worklist')
  assert.deepEqual(pending.map(r=>[r.renewalId,r.dueOn,r.arrMinor,r.decisionDraft]),[
   [id,feb,360000,'waiting-for-approval'],[successor.renewalId,march,450000,null]])
  const [review]=(await api('/renewals/together')).rows
  assert.deepEqual([review.proposalId,review.runningTo,review.before.arrMinor],[proposal.id,feb,360000])
  const [due]=(await call('renewals.retention',february)).rows
  assert.deepEqual([due.renewalId,due.dueArrMinor,due.resultArrMinor,due.bucket,due.gaps],[id,360000,null,'unresolved',['deferred']])
  const counts=async window=>(await call('renewals.list',{cohort:{metric:'renewals',...window}})).cohort
  assert.deepEqual([(await counts(january)).denominator,(await counts(february)).unknown],[0,1])
  // The corrected commitment exceeds the limit. Neither the deferred
  // amount nor the smaller result alone would require a person's approval.
  await app.refresh({...autonomousPolicy(),rules:[
   {id:'small',class:'commitment',do:'autonomous',max:{amount:340000,currency:'USD'}},
   {id:'ask',class:'commitment',do:'approval',approver:['sponsor'],wait:'PT1H'},
   {id:'rest',class:'*',do:'autonomous'}]})
  const input={accountId,proposalId:proposal.id,idempotency_key:crypto.randomUUID()}
  const answer=await app.call('buoy.renewal.record',input)
  assert.equal(code(answer),'approval_required')
  assert.deepEqual((await inspect(call)).decisions,[prior])
  const path='/agents/api/approvals/'+answer.result._meta['com.runeditrun/error'].approval.id
  const {approval}=await (await app.request(path,{cookie:app.cookie})).json()
  assert.deepEqual(approval.summary.items,proposal.approval)
  const {revision,summary_sha256}=approval
  const yes=await app.request(path+'/approve',{method:'POST',cookie:app.cookie,body:{revision,summary_sha256}})
  assert.equal((await yes.json()).approval.state,'executed')
  const receipt=content(await app.call('buoy.renewal.record',input),'approval')
  assert.deepEqual([receipt.renewalId,receipt.resultArrMinor],[id,330000])
  assert.match(receipt.effect.join(' '),/2053-02-01 through 2054-02-28/)
  assert.equal(code(await app.call('buoy.renewal.record',{...input,idempotency_key:crypto.randomUUID()})),'native_conflict')
  const history=(await api('/renewals')).fields.history.filter(h=>h.recordId===id&&h.key==='outcome')
  assert.equal(history.length,2)
  const final=history.find(h=>h.newValue.outcome===payload.outcome)
  assert.deepEqual([final.oldValue.sourceVersionId,final.oldValue.expectedArrMinor,final.oldValue.evidence],[original.versionId,300000,prior.evidence])
  assert.deepEqual([final.newValue.sourceVersionId,final.newValue.expectedArrMinor,final.newValue.evidence],[due.source.id,360000,payload.evidence])
  assert.equal(code(await prepare(payload)),'native_conflict')
  const check=async call=>{
   const {decisions,renewals}=await inspect(call)
   assert.equal(renewals.length,2)
   assert.deepEqual(decisions.slice(1),[prior])
   assert.deepEqual([decisions[0].renewalId,decisions[0].renewalDate,decisions[0].outcome],[id,feb,payload.outcome])
   assert.deepEqual((await list(call,'worklist')).map(r=>r.renewalId),[successor.renewalId])
   assert.deepEqual((await list(call,'decisions')).map(r=>[r.renewalId,r.dueOn,r.beforeArrMinor,r.afterArrMinor,r.outcome]),[
    [id,jan,300000,300000,'deferred'],[id,feb,360000,330000,payload.outcome]])
   assert.deepEqual((await call('renewals.retention',january)).rows,[])
   const report=await call('renewals.retention',february),[final]=report.rows,[money]=report.native
   assert.deepEqual([report.rows.length,final.renewalId,final.source.id,final.bucket,final.gaps],[1,id,due.source.id,'contracted',[]])
   assert.deepEqual([money.comparable,money.dueArrMinor,money.contractionArrMinor,money.resultArrMinor],[1,360000,30000,330000])
   const {summary}=await call('renewals.forecast',month)
   assert.deepEqual([summary.count,summary.expectedUsdMinor,summary.actualCount,summary.actualUsdMinor,summary.gaps],[1,330000,1,330000,[]])
   return report
  }
  const after=await check(call)
  assert.deepEqual((await staff(app,month)).baseline,baseline)
  assert.deepEqual((await staff(app,{...month,on:february.to})).accuracy,
   {forecastUsdMinor:360000,actualUsdMinor:330000,errorUsdMinor:-30000,absoluteErrorUsdMinor:30000})
  assert.deepEqual(app.outbound,[])
  await app.close()
  app=null
  await restartedWorker(directory,origin,trust,async mf=>{
   const call=restartCall(mf,{origin,signed})
   assert.deepEqual(await call('renewal.record',input,'approval'),receipt)
   assert.deepEqual(await check(call),after)
  },now)
 }finally{await app?.close();await rm(directory,{recursive:true,force:true})}
}
