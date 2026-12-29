import assert from 'node:assert/strict'
import {pairedWorker} from './cohort-journey.mjs'
import {billingSource,billingFixtureKey} from './billing-journey.mjs'
import {fixture} from './retention-fixture.mjs'
import {hold} from './pipeline-lab.mjs'
import {compare,holdForecast,refused,scope,staff,unconfirmed} from './forecast-lab.mjs'
import {correctedWeekJourney} from './contract-comparisons.mjs'

const month=start=>({period:'month',start})
const rate=(currency,usdPerUnit)=>({currency,usdPerUnit,from:'2053-01-01',to:'2053-12-31',source:'Private budget'})
export async function forecastEvidenceJourney(){
 let time=Date.parse('2053-10-31T23:59:58Z')
 const app=await pairedWorker({mailSink:true,clock:()=>time}),{api}=app
 try{
  const {account,term,close}=fixture(api)
  const add=async(id,day,amount,currency='USD')=>{
   await account(id,day)
   await term(id,day,amount,{currency})
  }
  const settings=(await api('/renewals')).settings
  await api('/renewals/settings','PUT',{...settings,leadDays:730})
  await add('september','2053-09-30',100)
  await add('october','2053-10-31',1004,'EUR')
  await add('november','2053-11-30',500,'CAD')
  await add('december','2053-12-01',900)
  await add('january','2054-01-01',150)
  const rates=async(...rates)=>api('/revenue/rates','POST',{revision:(await api('/revenue/rates')).table.revision,
   table:{name:'Private budget',mode:'corporate',rates}})
  await rates(rate('EUR','1.125'))
  const token=await app.signed(scope),oct=month('2053-10-01'),nov=month('2053-11-01')
  assert.equal((await compare(app,token,oct)).summary.expectedUsdMinor,1130)
  const missing=await compare(app,token,nov)
  assert.equal(missing.summary.expectedUsdMinor,null)
  assert.deepEqual(missing.summary.gaps,['missing_fx'])
  // Nobody needs an exchange rate to read what is due in the currency it is paid in.
  assert.deepEqual(missing.summary.currencies,[{currency:'CAD',count:1,confirmed:unconfirmed,expectedMinor:500,worstMinor:0,atRiskMinor:0,
   actualCount:0,actualMinor:null,signedTermCount:1,signedTermMinor:458,inQuestionCount:0,inQuestionMinor:0,notOfferedMinor:0,endedMinor:0}])
  await api('/renewals/forecast/snapshots','POST',{})
  const baseline=(await staff(app,oct)).baseline
  await add('late','2053-12-31',1200)
  await close('september','2053-09-30','renewed',100)
  await close('october','2053-10-31','renewed-with-expansion',1250)
  await close('november','2053-11-30','renewed',500)
  await close('december','2053-12-01','renewed',900)
  await close('late','2053-12-31','renewed',1200)
  await close('january','2054-01-01','deferred',150)
  const previous=await compare(app,token,month('2053-09-01'))
  assert.equal(previous.comparison,'no_snapshot')
  assert.equal(previous.retained,null)
  assert.equal(previous.summary.actualUsdMinor,100)
  time+=4000
  await rates()
  const noRate=await compare(app,token,oct)
  assert.deepEqual(noRate.summary.gaps,['missing_fx'])
  assert.equal(noRate.summary.actualUsdMinor,null)
  assert.equal(noRate.summary.worstUsdMinor,null)
  assert.deepEqual(noRate.summary.currencies[0].confirmed,{contracts:1,unresolvedSources:0,renewed:1,churned:0,comparable:1,
   resolvedDueArrMinor:1004,resultArrMinor:1250,retainedArrMinor:1004,expansionArrMinor:246,contractionArrMinor:0,lostArrMinor:0})
  assert.equal(noRate.retained.expectedUsdMinor,1130)
  assert.equal(noRate.accuracy,null)
  // Changing just the reporting rates leaves the renewal IDs, revisions
  // and measure fixed. The reviewed figures still changed.
  await app.refresh(hold)
  const held=await holdForecast(app,token,oct)
  const revisions=async()=>(await staff(app,oct)).records.map(r=>[r.id,r.revision])
  const prior=await revisions()
  await rates(rate('EUR','1.2'),rate('CAD','0.8'))
  assert.deepEqual(await revisions(),prior)
  assert.equal((await held.approve()).approval.code,'approval_evidence_changed')
  refused(await held.retry(),'approval_evidence_changed')
  await app.refresh()
  const restated=await compare(app,token,oct)
  assert.equal(restated.summary.actualUsdMinor,1500)
  assert.deepEqual(restated.accuracy,{errorUsdMinor:370,absoluteErrorUsdMinor:370})
  assert.deepEqual((await staff(app,oct)).baseline,baseline)
  time=Date.parse('2054-02-01T00:00:00Z')
  await app.refresh()
  const cookie=await app.signIn('owner@example.test'),fresh=await app.signed(scope)
  const checked=start=>compare(app,fresh,month(start),cookie)
  const historical=await checked(nov.start)
  assert.equal(historical.comparison,'forecast_unavailable')
  assert.equal(historical.summary.actualUsdMinor,400)
  assert.deepEqual(historical.retained,{on:'2053-10-31',count:1,expectedUsdMinor:null,gaps:['missing_fx']})
  assert.equal(historical.accuracy,null)
  const changed=await checked('2053-12-01')
  assert.equal(changed.comparison,'cohort_changed')
  assert.deepEqual([changed.retained.count,changed.summary.actualCount,changed.summary.actualUsdMinor],[1,2,2100])
  assert.equal(changed.accuracy,null)
  const deferred=await checked('2054-01-01')
  assert.deepEqual(deferred.summary.gaps,['deferred'])
  assert.equal(deferred.summary.expectedUsdMinor,null)
  assert.equal(deferred.comparison,'incomplete_actuals')
  assert.equal(deferred.accuracy,null)
  const later=await app.request('/api/buoy/renewals/forecast/snapshots',{method:'POST',body:{},cookie})
  assert.equal(later.status,201)
  assert.equal((await later.json()).created,true)
  const again=await checked(oct.start)
  assert.deepEqual(again.retained,restated.retained)
  assert.deepEqual(again.accuracy,restated.accuracy)
 }finally{await app.close()}
 await correctedWeekJourney()
}

export async function forecastBillingJourney(){
 let time=Date.parse('2053-12-29T23:59:50Z')
 const source=billingSource({now:Date.parse('2052-12-31T01:00:00Z')})
 const app=await pairedWorker({providerFetch:source.fetch,clock:()=>time}),{api}=app
 try{
  const {account,close}=fixture(api),end='2053-12-31'
  await account('billed',end)
  const connection=await api('/connections','POST',{name:'Private subscription',key:billingFixtureKey})
  const path='/billing/'+connection.id
  const preview=await api(path+'/bindings/preview','POST',{customerId:'synthetic-buoy-101',accountId:'billed'})
  await api(path+'/bindings','POST',{token:preview.token})
  await api(path+'/settings','PUT',{staleDays:1})
  const sync=async()=>assert.equal((await api(path+'/sync','POST',{})).status,'succeeded')
  const checked=async()=>{
   const calls=source.calls.length
   const result=await compare(app,await app.signed(scope),month('2053-12-01'))
   assert.equal(source.calls.length,calls)
   assert.doesNotMatch(JSON.stringify(result),/payment|invoice|stripe|subscription|synthetic-buoy-/i)
   return result
  }
  await sync()
  assert.equal((await checked()).summary.expectedUsdMinor,90000)
  time+=2*86400000
  await app.refresh()
  const stale=await checked()
  assert.deepEqual(stale.summary.gaps,['stale_billing'])
  assert.equal(stale.summary.expectedUsdMinor,null)
  await sync()
  await api('/renewals/forecast/snapshots','POST',{})
  await close('billed',end,'renewed-with-expansion',126000)
  time+=12000
  const missing=await checked()
  assert.deepEqual(missing.summary.gaps,['missing_actual'])
  assert.equal(missing.summary.expectedUsdMinor,null)
  assert.equal(missing.summary.actualUsdMinor,null)
  assert.equal(missing.comparison,'incomplete_actuals')
  assert.equal(missing.accuracy,null)
  source.amount=3200
  await sync()
  const actual=await checked()
  assert.deepEqual(actual.summary.gaps,[])
  assert.equal(actual.summary.actualUsdMinor,115200)
  assert.deepEqual(actual.summary.currencies[0].confirmed,{...unconfirmed,contracts:0},'Billing evidence is separate from a recorded renewal pair')
  assert.equal(actual.retained.expectedUsdMinor,90000)
  assert.deepEqual(actual.accuracy,{errorUsdMinor:25200,absoluteErrorUsdMinor:25200})
  await api('/connections/'+connection.id,'DELETE',{})
  const unavailable=await checked()
  assert.deepEqual(unavailable.summary.gaps,['billing_unavailable'])
  assert.equal(unavailable.summary.actualUsdMinor,115200)
  assert.deepEqual(app.mails,[])
 }finally{await app.close()}
}
