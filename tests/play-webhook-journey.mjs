import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {playConfig,playFixture} from './play-fixture.mjs'

export async function playWebhookJourney(){
 const received=[]
 let receiverStatus=503
 const receiver=createServer(async(req,res)=>{
  const chunks=[]
  for await(const chunk of req)chunks.push(chunk)
  received.push({method:req.method,path:req.url,headers:req.headers,body:JSON.parse(Buffer.concat(chunks).toString())})
  res.writeHead(receiverStatus,receiverStatus===307?{location:'/unexpected'}:{})
  res.end(receiverStatus===204?undefined:'Private receiver response')
 })
 receiver.listen(0,'127.0.0.1')
 await once(receiver,'listening')
 const url='https://webhook.example.test/playbook'
 const localUrl=`http://127.0.0.1:${receiver.address().port}/playbook`
 try{
  const {app,api,ownerId,create,run,action,approveTask}=await playFixture({
   webhookReceiver:{url,localUrl},bindings:()=>({BUOY_PLAYBOOK_WEBHOOK_URL:url}),
  })
  try{
   const request=(path,body,cookie=app.cookie)=>app.request('/api/buoy'+path,{method:'POST',cookie,body})
   const invite=await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email:'webhook-admin@example.test',displayName:'Webhook admin',role:'admin'}})
   assert.equal(invite.status,202)
   const admin=await app.signIn('webhook-admin@example.test')
   const config=playConfig(ownerId,{
    name:'Owner-approved account webhook',
    steps:[{id:'task',kind:'task',title:'Review renewal risk',dueDays:1},{id:'notify',kind:'webhook',title:'Notify the receiver',url}],
   })
   assert.equal((await request('/playbooks',{config},admin)).status,403,'An admin cannot approve a webhook endpoint')
   const otherUrl={...config,steps:[{...config.steps[1],url:url+'/other'}]}
   assert.equal((await request('/playbooks',{config:otherUrl})).status,400,'An unconfigured endpoint cannot be published')
   const book=await api('/playbooks','POST',{config})
   const alerts=async cookie=>(await api('/notifications','GET',undefined,{cookie})).items.filter(n=>n.title==='Playbook failure threshold crossed')
   const failed=[]
   for(let i=0;i<10;i++){
    const accountId=await create('webhook-customer-'+i)
    const enrolled=await api('/playbooks/'+book.id+'/enroll','POST',{accountId,operationKey:'enrollment'})
    assert.equal(received.length,i,'Enrollment waits for task approval')
    const failure=await approveTask(enrolled.id)
    assert.equal(failure.status,'failed')
    assert.equal(failure.cursor,1)
    const event=failure.events.at(-1)
    const deliveryId=event.result.deliveryId
    assert.equal(event.attempt,1)
    assert.equal(event.result.webhookOutcome,'http-error')
    assert.equal(event.result.httpStatus,503)
    assert.ok(!JSON.stringify(failure.events).includes('Private receiver response'))
    const delivery=received[i]
    assert.equal(delivery.method,'POST')
    assert.equal(delivery.path,'/playbook')
    assert.equal(delivery.headers['idempotency-key'],deliveryId)
    assert.equal(delivery.headers.authorization,undefined)
    assert.equal(delivery.headers.cookie,undefined)
    assert.deepEqual(delivery.body,{deliveryId,playbookId:book.id,versionId:book.revision,runId:enrolled.id,stepId:'notify',accountId})
    failed.push({accountId,id:enrolled.id,deliveryId,revision:failure.revision})
    assert.equal((await alerts(app.cookie)).length,i<2?0:1)
   }
   assert.equal(new Set(failed.map(r=>r.deliveryId)).size,10)
   assert.equal((await alerts(admin)).length,1)
   const first=failed[0],page=()=>app.request('/app/accounts/'+first.accountId,{cookie:app.cookie})
   const failedPage=await (await page()).text()
   assert.match(failedPage,/attempt 1 · Webhook failed · HTTP 503/)
   assert.ok(failedPage.includes(first.deliveryId))
   assert.match(failedPage,/Receiver evidence confirming it is safe to retry/)
   const retryPath='/playbook-runs/'+first.id+'/action'
   assert.equal((await request(retryPath,{revision:first.revision,action:'retry'})).status,400)
   await app.scheduled()
   assert.equal(received.length,10,'Cron does not resend failed webhook deliveries')
   receiverStatus=204
   const retry={revision:first.revision,action:'retry',reference:'Receiver confirmed the failed ID did not apply'}
   const responses=await Promise.all([request(retryPath,retry),request(retryPath,retry)])
   assert.deepEqual(responses.map(r=>r.status).sort(),[200,409])
   const second=failed[1]
   const formResponse=await app.dispatch(new Request(app.origin+'/app/accounts/'+second.accountId,{
    method:'POST',
    headers:{origin:app.origin,cookie:app.cookie,'content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({action:'play-action',runAction:'retry',runId:second.id,revision:second.revision,ownerId,reference:retry.reference}),
   }))
   assert.equal(formResponse.status,303)
   for(const f of failed.slice(2))await action(f.id,{action:'retry',reference:retry.reference})
   assert.equal(received.length,20)
   for(const [i,f]of failed.entries()){
    const finished=await run(f.id)
    assert.equal(finished.status,'completed')
    assert.deepEqual(received[i+10].body,received[i].body)
    assert.equal(received[i+10].headers['idempotency-key'],f.deliveryId)
    assert.equal(finished.events.filter(e=>e.result.taskCreated).length,1)
    assert.deepEqual(finished.events.filter(e=>e.status==='webhook-result').map(e=>[e.attempt,e.result.deliveryId,e.result.httpStatus]),[[1,f.deliveryId,503],[2,f.deliveryId,204]])
   }
   const tasks=(await api('/state')).tasks
   assert.equal(tasks.length,10)
   assert.equal(new Set(tasks.map(t=>t.accountId)).size,10)
   assert.equal((await alerts(app.cookie)).length,1)
   assert.equal((await alerts(admin)).length,1)
   const completedPage=await (await page()).text()
   assert.match(completedPage,/attempt 1 · Webhook failed · HTTP 503/)
   assert.match(completedPage,/attempt 2 · Webhook accepted · HTTP 204/)
   // A receiver cannot redirect dispatch to a URL outside the approved endpoint.
   receiverStatus=307
   const accountId=await create('webhook-redirect-customer')
   const redirected=await api('/playbooks/'+book.id+'/enroll','POST',{accountId,operationKey:'redirected'})
   const refused=await approveTask(redirected.id)
   assert.equal(refused.events.at(-1).result.httpStatus,307)
   assert.equal(received.length,21)
   assert.ok(!app.outbound.some(target=>target.endsWith('/unexpected')))
  }finally{await app.close()}
 }finally{await new Promise((resolve,reject)=>receiver.close(error=>error?reject(error):resolve()))}
}
