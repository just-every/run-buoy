import assert from 'node:assert/strict'
import {pairedWorker} from './cohort-journey.mjs'
import {billingSource,billingFixtureKey} from './billing-journey.mjs'
import {content,fixture,report,rpc,scope} from './retention-fixture.mjs'

// Existing network-only Stripe fixture. The annual period ends December 31.
// Three monthly seats at 2,500 give ARR 90,000, independently of its invoices.
export async function retentionBilling(){
 let time=Date.parse('2053-11-30T23:59:58Z')
 const source=billingSource({now:Date.parse('2052-12-31T01:00:00Z')})
 let moved=false
 const app=await pairedWorker({providerFetch:async request=>{
  const response=await source.fetch(request)
  if(!moved||new URL(request.url).pathname!=='/v1/subscriptions')return response
  const page=await response.json()
  page.data[0].current_period_end=Date.parse('2054-01-15')/1000
  return Response.json(page)
 },clock:()=>time})
 const {api}=app
 try{
  const {account,term,close}=fixture(api),id='billed',end='2053-12-31'
  await account(id,end)
  const connection=await api('/connections','POST',{name:'Lab subscription',key:billingFixtureKey})
  const base='/billing/'+connection.id
  const preview=await api(base+'/bindings/preview','POST',{customerId:'synthetic-buoy-101',accountId:id})
  await api(base+'/bindings','POST',{token:preview.token})
  const sync=async()=>assert.equal((await api(base+'/sync','POST',{})).status,'succeeded')
  const token=await app.signed(scope+' renewals.list')
  const read=async()=>{
   const before=source.calls.length,answer=await report(app,token)
   assert.equal(source.calls.length,before)
   assert.doesNotMatch(JSON.stringify(answer),/payment|invoice|synthetic-buoy-|customerId|subscriptionId|bindingId/)
   assert.deepEqual(content(answer).accountEvidence,[])
   return {...content(answer),links:answer.result.content.filter(item=>item.type==='resource_link').map(item=>item.uri)}
  }
  await sync()
  const [original]=(await read()).rows
  assert.equal(original.source.arrMinor,90000)
  time+=4000
  source.amount=3000
  await sync()
  await close(id,end,'renewed-with-expansion',126000)
  const pending=await read()
  assert.equal(pending.unfinished,true)
  assert.equal(pending.counts.decidedByEnd,1)
  assert.deepEqual(pending.rows[0].gaps,['no_later_observation'])
  assert.equal(pending.rows[0].billing,null)
  assert.equal(pending.rows[0].opening.id,original.source.id)
  assert.equal(pending.rows[0].opening.arrMinor,90000)
  assert.equal(pending.rows[0].dueArrMinor,108000)
  time+=2000
  source.amount=3200
  await sync()
  const mismatch=await read(),[row]=mismatch.rows
  assert.deepEqual([row.billing.arrMinor,row.differenceMinor,row.gaps],[115200,-10800,['billing_variance']])
  assert.equal(mismatch.native[0].expansionArrMinor,18000)
  assert.equal(mismatch.native[0].resultArrMinor,126000)
  const uri='buoy://observations/'+row.billing.id
  assert.equal(new Set(mismatch.links).size,4)
  assert.ok(mismatch.links.includes(uri))
  time+=2000
  source.amount=3500
  await sync()
  const matched=await read()
  assert.deepEqual([matched.rows[0].billing.arrMinor,matched.rows[0].differenceMinor,matched.rows[0].gaps],[126000,0,[]])
  assert.deepEqual(matched.native,mismatch.native)
  assert.ok(!matched.links.includes(uri))
  const historical=await rpc(app,token,'resources/read',{uri})
  assert.equal(JSON.parse(historical.result.contents[0].text).observedAt,row.billing.on)
  await term(id,end,125000)
  const parallel=await read()
  assert.equal(parallel.counts.due.commitments,1)
  assert.equal(parallel.native[0].dueArrMinor,125000)
  assert.equal(parallel.native[0].resultArrMinor,null)
  assert.equal(parallel.excluded[0].reason,'parallel_billing')
  assert.equal(parallel.excluded[0].renewalId,row.renewalId)
  assert.equal(parallel.rows[0].sourceKind,'person-confirmed')
  moved=true
  time+=2000
  await sync()
  const updated=await read()
  assert.equal(updated.excluded[0].reason,'superseded_date')
  assert.equal(updated.excluded[0].renewalId,row.renewalId)
  assert.equal(updated.native[0].dueArrMinor,125000)
  assert.deepEqual(app.mails,[])
 }finally{await app.close()}
}
