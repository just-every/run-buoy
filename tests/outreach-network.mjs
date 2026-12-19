// Isolated conformance edge. Only synthetic renewal handoffs are accepted.
export default {async fetch(request){
 const body=await request.json()
 const valid=request.method==='POST'&&request.url==='https://outreach.example.test/renewal'
  &&body.accountId.startsWith('door-')&&body.template==='check-in'&&body.contactId&&body.renewalId
  &&body.deliveryId===request.headers.get('idempotency-key')&&request.headers.has('buoy-reply-key')
 return new Response(null,{status:valid?202:400})
}}
