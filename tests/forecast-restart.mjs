import assert from 'node:assert/strict'
import {rm} from 'node:fs/promises'
import {pairedWorker} from './cohort-journey.mjs'
import {restartedWorker} from './restarted-worker.mjs'
import {content,fixture} from './retention-fixture.mjs'
import {hold} from './pipeline-lab.mjs'
import {holdForecast,name,scope,staff} from './forecast-lab.mjs'
import {rpc} from './task-fixture.mjs'

// Retain the previous month's real weekly image across a fresh workerd
// process. After closing the lab clock returns to the host's UTC day.
export async function forecastRestartJourney(){
 const today=new Date()
 let time=Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),0,12)
 const due=new Date(time).toISOString().slice(0,10)
 const args={period:'month',start:due.slice(0,7)+'-01'}
 let app=await pairedWorker({mailSink:true,clock:()=>time,keepPersistence:true,initialPolicy:null})
 const {origin,api,directory,trust,signed}=app
 try{
  const {account,term,close}=fixture(api)
  await account('restart',due)
  await term('restart',due,700,{start:new Date(time-365*86400000).toISOString().slice(0,10)})
  await api('/renewals/forecast/snapshots','POST',{})
  await close('restart',due,'renewed-with-contraction',600)
  time=Date.now()
  await app.refresh(hold)
  const cookie=await app.signIn('owner@example.test')
  const native=await staff(app,args,cookie)
  assert.equal(native.snapshot.evaluationDay,due)
  assert.equal(native.accuracy.errorUsdMinor,-100)
  const token=await signed(scope)
  const {requestState,approve,retry}=await holdForecast(app,token,args,cookie)
  assert.equal((await approve()).approval.state,'executed')
  const answer=await retry()
  const result=content(answer,'approval')
  assert.deepEqual(result.retained,{on:due,count:1,expectedUsdMinor:700,gaps:[]})
  assert.deepEqual(result.accuracy,{errorUsdMinor:-100,absoluteErrorUsdMinor:100})
  await app.close()
  app=null
  await restartedWorker(directory,origin,trust,async mf=>{
   const {method,headers,body,token}=rpc(name,args,await signed(scope))
   body.params.requestState=requestState
   const replay=await mf.dispatchFetch(origin+'/mcp',{method,headers:{
    origin,...headers,authorization:'Bearer '+token,'content-type':'application/json',
   },body:JSON.stringify(body)})
   const response=await replay.json()
   assert.deepEqual(content(response,'approval'),result)
   const receipt='com.runeditrun/receipt'
   assert.ok(answer.result._meta[receipt].id)
   assert.equal(response.result._meta[receipt].id,answer.result._meta[receipt].id)
  })
 }finally{await app?.close();await rm(directory,{recursive:true,force:true})}
}
