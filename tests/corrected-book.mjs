import assert from 'node:assert/strict'
import {rm} from 'node:fs/promises'
import {pairedWorker} from './cohort-journey.mjs'
import {restartedWorker} from './restarted-worker.mjs'
import {content,fixture} from './retention-fixture.mjs'
import {rpc} from './task-fixture.mjs'

const january={from:'2054-01-01',to:'2054-02-01'},february={from:january.to,to:'2054-03-01'}
const start='2053-03-01',jan='2054-01-31',feb='2054-02-28'
const forecast='/renewals/forecast?period=quarter&start='+january.from

async function enter(app,tick){
 const {api}=app,{account,close}=fixture(api)
 const record=async(accountId,contractStart,contractEnd,amountMinor,corrects,agent=false)=>{
  tick()
  const {revision}=(await api('/state')).accounts.find(a=>a.id===accountId)
  const contract={currency:'USD',contractStart,contractEnd,corrects,
   source:{confirmedOn:'2053-12-20',reference:'Order '+accountId+' '+contractStart+' '+contractEnd},
   lines:[{product:'Seats',quantity:1,amountMinor,frequency:'annual',entitlements:'Team'}]}
  if(agent)return content(await app.call('buoy.account.contract',{accountId,accountRevision:revision,contract,idempotency_key:crypto.randomUUID()}))
  return api('/accounts/'+accountId+'/contract','POST',{revision,contract})
 }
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
