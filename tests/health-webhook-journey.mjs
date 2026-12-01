import assert from 'node:assert/strict'
import {createHmac,randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {startWorker} from './worker.mjs'

export async function healthWebhookJourney() {
 const received = [], signingSecret = randomBytes(32).toString('hex')
 let receiverStatus
 const receiver = createServer(async (request,response)=>{
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  received.push({method:request.method,path:request.url,body:Buffer.concat(chunks),headers:request.headers})
  const status = receiverStatus ?? (received.length===1 ? 503 : 204)
  response.writeHead(status,status===307?{Location:'/redirected'}:{}).end()
 })
 receiver.listen(0,'127.0.0.1')
 await once(receiver,'listening')
 const origin = 'http://127.0.0.1:'+receiver.address().port
 const receiverPath = '/private-receiver', webhookPath = '/api/buoy/v1/health-webhooks'
 const selected = 'webhook-selected', outside = 'webhook-outside'
 const hour = 3600000
 let instant = Date.parse('2026-11-20T10:00:00Z'), worker
 try {
  const receiverUrl = origin+receiverPath
  worker = await startWorker({secure:false,webhookReceiver:{url:receiverUrl,localUrl:receiverUrl},clock:()=>instant})
  const {cookie,request} = worker
  const call = (path,method='GET',body,options={})=>request(path,{cookie,method,body,...options})
  const json = async (response,expected=200)=>{
   // Use static context in assertions around credentials so they cannot enter failures.
   assert.equal(response.status,expected)
   return response.json()
  }
  const inventory = async ()=>json(await call(webhookPath))
  const cron = async (advance=0)=>{
   instant += advance
   await inventory() // Advance the fixture clock before calling the actual Cron door.
   await worker.scheduled('0 * * * *',instant)
  }
  const support = (openTickets,reference='Synthetic health evidence')=>({
   observedAt:'2026-11-20',reference,openTickets,urgentTickets:0
  })
  const input = (id,tickets,reference)=>({
   id,name:id,renewalDate:'2027-03-31',noticeDays:30,renewalEvidence:'Synthetic order',
   billing:null,support:support(tickets,reference)
  })
  for (const id of [selected,outside]) {
   await json(await call('/api/buoy/accounts','POST',input(id,75)),201)
  }
  const write = async (id,tickets,reference)=>{
   const {accounts} = await json(await call('/api/buoy/state'))
   const {revision} = accounts.find(account=>account.id===id)
   await json(await call('/api/buoy/accounts/'+id,'PUT',{...input(id,tickets,reference),revision}))
  }
  const subscription = {label:'Health receiver',endpoint:origin+receiverPath,signingSecret,accountIds:[selected]}
  for (const method of ['GET','POST','DELETE']) {
   const path = method==='DELETE'?webhookPath+'/unknown':webhookPath
   assert.equal((await call(path,method,method==='POST'?subscription:undefined,{cookie:undefined})).status,401)
  }
  assert.equal((await call(webhookPath,'POST',subscription,{headers:{origin:'https://elsewhere.invalid'}})).status,403)
  assert.equal((await call(webhookPath,'POST',{...subscription,endpoint:worker.origin+'/health'})).status,400)
  assert.equal((await call(webhookPath,'POST',{...subscription,endpoint:'https://192.168.1.10/webhook'})).status,400)
  assert.equal((await call(webhookPath,'POST',{...subscription,endpoint:'https://receiver.example.com/webhook'})).status,400)
  assert.equal((await call(webhookPath,'POST',{...subscription,endpoint:subscription.endpoint+'?'})).status,400)
  assert.equal((await call(webhookPath,'POST',{...subscription,accountIds:[]})).status,400)
  assert.equal((await call(webhookPath,'POST',{...subscription,accountIds:['missing-account']})).status,409)
  assert.deepEqual((await inventory()).subscriptions,[])

  const audit = async ()=>call('/app/audit').then(response=>response.text())
  const initial = await audit()
  assert.match(initial,/Add health webhook/)
  assert.match(initial,/webhookAccount:webhook-selected/)
  assert.match(initial,/No delivery attempts yet/)
  const form = (values)=>worker.dispatch(new Request(worker.origin+'/app/audit',{
   method:'POST',headers:{origin:worker.origin,cookie},body:new URLSearchParams(values)
  }))
  const subscribed = await form({
   action:'health-webhook-subscribe',label:subscription.label,endpoint:subscription.endpoint,
   signingSecret,['webhookAccount:'+selected]:'on'
  })
  assert.equal(subscribed.status,303)
  assert.match(subscribed.headers.get('location'),/#health-webhooks$/)
  const {subscriptions:[saved]} = await inventory()
  assert.equal(saved.endpointOrigin,origin)
  assert.deepEqual(saved.accountIds,[selected])
  assert.equal(saved.state,'active')
  for (const content of [await audit(),JSON.stringify(await inventory())]) {
   assert.ok(!content.includes(signingSecret)&&!content.includes(receiverPath),'Owner inventory omits endpoint paths and signing secrets')
  }

  const config = {name:'Webhook score',measures:[{
   key:'support',name:'Support measure',field:'support.openTickets',min:0,max:100,weight:1,direction:'higher',missing:'unknown'
  }],bands:{riskBelow:40,healthyAt:70},segments:[]}
  const publish = async (settings)=>{
   const {revision} = await json(await call('/api/buoy/scorecards'))
   await json(await call('/api/buoy/scorecards/publish','POST',{revision,config:settings}),201)
  }
  await publish(config)
  await cron()
  assert.equal(received.length,0,'Publishing a first result establishes a baseline')
  await write(outside,20)
  await write(selected,75,'Updated evidence with unchanged score')
  await cron(hour)
  assert.equal(received.length,0,'Other accounts and unchanged scores/bands enqueue no delivery')
  assert.deepEqual((await inventory()).attempts,[])

  await write(selected,85)
  assert.equal(received.length,0,'Account writes enqueue without waiting on HTTP')
  await cron()
  const {attempts} = await inventory()
  assert.equal(received.length,1,JSON.stringify({attempts,requests:worker.outbound.map(url=>new URL(url).origin)}))
  const [failure] = attempts
  assert.equal(failure.outcome,'http_error')
  assert.equal(failure.httpStatus,503)
  assert.equal(failure.nextAttemptAt,instant+hour)
  assert.match(await audit(),/Retry due/)
  await cron(1000)
  assert.equal(received.length,1,'A due time in the future prevents premature delivery')
  await cron(hour-1000)
  assert.equal(received.length,2)

  const verify = delivery=>{
   const {body,headers} = delivery
   const eventId = headers['buoy-event-id'], stamp = headers['buoy-timestamp']
   assert.match(stamp,/^\d+$/)
   assert.equal(delivery.method,'POST')
   assert.equal(delivery.path,receiverPath)
   assert.equal(headers['content-type'],'application/json')
   const expected = 'v1='+createHmac('sha256',signingSecret).update(stamp+'.'+eventId+'.').update(body).digest('hex')
   assert.ok(headers['buoy-signature']===expected,'The timestamp, event ID and exact HTTP body have a valid signature')
   const event = JSON.parse(body)
   assert.equal(event.id,eventId)
   assert.equal(event.type,'health.changed')
   assert.equal(event.accountId,selected)
   assert.ok(Date.parse(event.occurredAt))
   return event
  }
  const event = verify(received[0]), retried = verify(received[1])
  assert.equal(event.id,failure.eventId)
  assert.equal(retried.id,event.id)
  assert.deepEqual(received[1].body,received[0].body,'Stable ID and exact body survive retry')
  assert.deepEqual(event.previous,{score:75,band:'healthy'})
  assert.deepEqual(event.current,{score:85,band:'healthy'})
  const log = (await inventory()).attempts
  assert.deepEqual(log.map(({eventId,number,outcome,httpStatus,nextAttemptAt})=>[eventId,number,outcome,httpStatus,nextAttemptAt]),[
   [event.id,2,'delivered',204,null],[event.id,1,'http_error',503,null]
  ])
  assert.match(await audit(),/Delivered \(HTTP 204\)/)

  await publish({...config,bands:{riskBelow:40,healthyAt:95}})
  assert.match(await audit(),/Process due deliveries/)
  const dispatches = await Promise.all(Array.from({length:2},()=>form({action:'health-webhook-dispatch'})))
  assert.deepEqual(dispatches.map(response=>response.status),[303,303])
  assert.equal(received.length,3,'Concurrent dispatches deliver a newly claimed event once')
  const bandChange = verify(received[2])
  assert.notEqual(bandChange.id,event.id)
  assert.deepEqual(bandChange.previous,{score:85,band:'healthy'})
  assert.deepEqual(bandChange.current,{score:85,band:'watch'})

  await write(selected,55)
  receiverStatus=307
  await cron()
  assert.equal(received.length,4,'A redirect is recorded without contacting the new URL')
  const exhaustedId = verify(received[3]).id
  const lastAttempt = async () => (await inventory()).attempts.find(attempt=>attempt.eventId===exhaustedId)
  for (const delay of [hour,2*hour,4*hour]) {
   const retry = await lastAttempt()
   assert.equal(retry.httpStatus,307)
   assert.equal(retry.nextAttemptAt,instant+delay)
   const count=received.length
   await cron(delay-1)
   assert.equal(received.length,count,'Retry backoff applies even near the due time')
   await cron(1)
   assert.equal(received.length,count+1)
  }
  const exhausted = received.slice(3)
  for (const delivery of exhausted) {
   assert.deepEqual(delivery.body,exhausted[0].body)
   verify(delivery)
  }
  const last = await lastAttempt()
  assert.equal(last.number,4)
  assert.equal(last.nextAttemptAt,null)
  await cron(8*hour)
  assert.equal(received.length,7,'An exhausted delivery is no longer retried')

  await write(selected,56)
  const stopped = await form({action:'health-webhook-stop',id:saved.id})
  assert.equal(stopped.status,303)
  await cron(hour)
  assert.equal(received.length,7,'Stopping a subscription cancels queued delivery')
  assert.equal((await inventory()).subscriptions[0].state,'stopped')
  const auditEntries = await json(await call('/api/buoy/audit?subject=health-webhook:'+saved.id))
  assert.deepEqual(auditEntries.entries.map(entry=>entry.action).sort(),[
   'integration.health-webhook-stopped','integration.health-webhook-subscribed'
  ])
  const shared = await json(await call(webhookPath,'POST',{...subscription,accountIds:[selected,outside]}),201)
  const receipt = await json(await call('/api/buoy/accounts/'+selected,'DELETE',{confirmation:selected}))
  assert.deepEqual(receipt.possibleWebhookCopies,[origin])
  assert.deepEqual((await inventory()).subscriptions.map(({id,accountIds})=>({id,accountIds})),[
   {id:shared.id,accountIds:[outside]}
  ],'Erasure removes subscriptions used only by this account and preserves other accounts on shared subscriptions')
  assert.deepEqual((await inventory()).attempts,[],'Account erasure also erases its webhook attempts')
 } finally {
  try { await worker?.close() }
  finally { await new Promise(resolve=>receiver.close(resolve)) }
 }
}
