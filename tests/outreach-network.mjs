import {stripeEdge} from './stripe-edge.mjs'

// A customer of the conformance lab names the day its one yearly subscription ends: door-2054-01-10-…
function labSubscription(url){
 const customer=url.searchParams.get('customer')??url.searchParams.get('subscription')?.slice(4)
 if(!customer)return {}
 const end=customer.slice(5,15),start=new Date(Date.parse(end)-365*86400000).toISOString().slice(0,10)
 return {[customer]:[{id:'sub-'+customer,start,end,amount:65000}]}
}
// Isolated conformance edge. Only Stripe reads, synthetic renewal and approved play handoffs are accepted.
export default {async fetch(request){
 const url=new URL(request.url)
 if(url.origin==='https://api.stripe.com')return stripeEdge(labSubscription(url))(request)
 const body=await request.json()
 if(request.url==='https://outreach.example.test/play'){
  const play=request.method==='POST'&&body.accountId.startsWith('door-play-')&&body.contactId&&body.runId&&body.versionId
   &&body.stepId==='adoption'&&body.subject==='Adoption at Play lab'&&body.body==='Hello Lab lead, which part of onboarding needs help?'
   &&body.deliveryId===request.headers.get('idempotency-key')&&request.headers.has('buoy-reply-key')
  return new Response(null,{status:play?202:400})
 }
 const valid=request.method==='POST'&&request.url==='https://outreach.example.test/renewal'
  &&body.accountId.startsWith('door-')&&body.template==='check-in'&&body.contactId&&body.renewalId
  &&body.deliveryId===request.headers.get('idempotency-key')&&request.headers.has('buoy-reply-key')
 return new Response(null,{status:valid?202:400})
}}
