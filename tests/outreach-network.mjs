// Isolated conformance edge. Only synthetic renewal and approved play handoffs are accepted.
export default {async fetch(request){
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
