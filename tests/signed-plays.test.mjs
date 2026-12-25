import test from 'node:test'
import assert from 'node:assert/strict'
import {rm} from 'node:fs/promises'
import {code,content,rpc} from './retention-fixture.mjs'
import {restartedWorker} from './restarted-worker.mjs'
import {lab,grants,key,verbs,task,branch,wait,draft,publishPlay} from './signed-play-fixture.mjs'

test('PLAY-001 signed selection, internal task, branch, accepted message, independent receipts and Stop',async()=>{
 const l=await lab(),{app,api,owner,call,ok,requests,reply}=l
 try{
  const accountId='adoption'
  const play=await l.setup(accountId,[task,{...branch,otherwise:3},draft,wait])
  const tools=async scope=>(await rpc(app,await app.signed(scope),'tools/list',{})).result.tools.map(t=>t.name).sort()
  assert.deepEqual(await tools(grants),verbs.map(v=>'buoy.playbook.'+v).sort())
  const old='playbook.prepare task.create account.inspect outreach.send'
  assert.deepEqual(await tools(old),old.split(' ').map(v=>'buoy.'+v).sort())
  assert.equal(code(await call('list',{accountId},old)),'insufficient_scope')
  const token=(await api('/agent-tokens','POST',{label:'Local preparation'})).token
  assert.equal(code(await rpc(app,token,'tools/call',{name:'buoy.playbook.list',arguments:{accountId}})),'insufficient_scope')
  const second=await publishPlay(api,owner,accountId,[task],'Private follow-up')
  const view=await play.list()
  assert.notEqual(view.health,'at-risk')
  assert.deepEqual(view.plays.map(p=>p.name).sort(),['Adoption recovery','Private follow-up'])
  assert.equal(view.daysToRenewal,30)
  const first=view.plays.find(p=>p.enroll.playbookId===play.book.id).enroll
  assert.equal(code(await call('enroll',{...first,versionId:second.book.revision,idempotency_key:key()})),'native_conflict')
  const r=await play.enroll()
  assert.deepEqual(await ok('enroll',r.input),r.result)
  assert.deepEqual((await play.list()).plays.map(p=>p.name),['Private follow-up'])
  assert.equal(code(await call('enroll',{...r.input,idempotency_key:key()})),'native_conflict')
  assert.equal((await r.native()).events.length,1)
  const step=await r.next()
  const denied=await app.call('buoy.task.create',{accountId,accountRevision:step.accountRevision,run:{id:r.runId,revision:step.runRevision},
   title:task.title,dueDate:(await r.progress()).next.dueDate,idempotency_key:key()})
  assert.equal(code(denied),'native_conflict')
  const created=await ok('advance',step)
  assert.deepEqual(await ok('advance',step),created)
  const state=await api('/state')
  assert.deepEqual(state.tasks.map(t=>t.id),[created.taskId])
  assert.equal(state.tasks[0].title,task.title)
  assert.match(state.tasks[0].createdBy,/^agent:fixture-reader:/)
  assert.equal((await r.progress()).next.matched,true)
  await ok('advance',await r.next())
  const send=await r.next()
  assert.equal(code(await call('advance',send)),'native_conflict')
  assert.equal(code(await call('send',send,old)),'insufficient_scope')
  assert.deepEqual(app.outbound,[])
  assert.equal(code(await call('send',{...send,recipient:'forged',body:'invented',approved:true})),'undeclared_arguments')
  assert.deepEqual(app.outbound,[])
  assert.equal(requests.length,0)
  const answer=await call('send',send)
  const receipt=content(answer)
  assert.deepEqual(answer.result._meta['com.runeditrun/decision'].classes.map(c=>c.class).sort(),['external','live'])
  assert.equal(receipt.status,'accepted')
  assert.deepEqual(requests[0].body,{deliveryId:receipt.deliveryId,accountId,contactId:(await play.contact()).id,
   playbookId:play.book.id,versionId:play.book.revision,runId:r.runId,stepId:draft.id,
   subject:'Adoption at Lab adoption',body:'Hello Lab lead, which part of onboarding needs help?'})
  assert.deepEqual(await ok('send',send),receipt)
  assert.equal(code(await call('send',{...send,proof:key()})),'idempotency_conflict')
  assert.equal(code(await call('send',{...send,idempotency_key:key()})),'native_conflict')
  const before=await r.progress()
  assert.equal(before.handoff.response,null)
  assert.equal(before.handoff.receiverReportedDeliveryAt,null)
  assert.equal((await reply(0,'replied','play-'+key())).status,404)
  assert.equal((await reply(0,'delivered')).status,204)
  assert.ok((await r.progress()).handoff.receiverReportedDeliveryAt)
  assert.equal((await r.progress()).handoff.response,null)
  for(let i=0;i<2;i++)assert.equal((await reply(0,'replied')).status,204)
  assert.equal((await reply(0,'cancelled')).status,409)
  assert.equal((await r.progress()).handoff.response,'replied')
  assert.equal((await r.native()).delegation.response,'replied')
  const page=await app.request('/app/accounts/'+accountId,{cookie:app.cookie})
  assert.equal(page.status,200)
  const html=await page.text()
  const native=await r.native()
  const runHtml=html.split('id="play-run-'+r.runId+'"')[1].split('</article>')[0]
  const stopForm=runHtml.split('</form>').find(form=>form.includes('name="runAction" value="stop"'))
  assert.ok(stopForm?.includes('name="runId" value="'+r.runId+'"'))
  assert.ok(stopForm.includes('name="revision" value="'+native.revision+'"'))
  assert.ok(stopForm.includes('<button type="submit"'))
  for(const value of [receipt.deliveryId,receipt.status,native.delegation.delivered_at,native.delegation.response])
   assert.ok(value&&runHtml.includes(value))
  assert.deepEqual((await api('/state')).decisions,[])
  assert.deepEqual((await api('/renewals')).records,[])
  await ok('advance',await r.next())
  const waiting=await r.progress()
  assert.equal(waiting.status,'waiting')
  const stop={...waiting.stop,idempotency_key:key()}
  const stopped=await ok('stop',stop)
  assert.deepEqual(await ok('stop',stop),stopped)
  assert.equal((await r.native()).status,'exited')
  assert.equal((await r.progress()).next,null)
  assert.deepEqual((await api('/audit?action=playbook.stopped')).entries.map(x=>x.actor),['agent:fixture-reader for person:'+owner])
  assert.equal((await reply(0,'stop')).status,204)
  assert.deepEqual((await play.list()).plays,[])
  assert.deepEqual(app.outbound,[l.url])
 }finally{await l.close()}
})

test('PLAY-003 lost reply, uncertain receiver, restart and durable single dispatch',async()=>{
 const l=await lab({keepPersistence:true,clock:Date.now}),{app,ok,requests}=l
 const {origin,directory,trust,signed}=app
 let closed=false
 try{
  const p=await l.setup('interrupted',[draft]),r=await p.enroll()
  const args=await r.next()
  // The receiver consumes the request and loses its HTTP response.
  l.respond((_body,res)=>setTimeout(()=>res.writeHead(202).end(),6000))
  await l.call('send',args)
  const saved=await ok('send',args)
  assert.equal(saved.status,'unconfirmed')
  assert.equal(requests.length,1)
  assert.equal((await r.progress()).handoff.status,'unconfirmed')
  assert.equal((await r.progress()).next,null)
  assert.equal((await l.reply(0,'replied')).status,204)
  assert.equal((await r.progress()).handoff.response,'replied')
  assert.equal((await r.progress()).handoff.receiverReportedDeliveryAt,null)
  // The receiver takes one and saving that fails. It is no refusal, and no key hands it over again.
  l.respond((_body,res)=>res.writeHead(202).end())
  const unsaved=await (await l.setup('unsaved',[draft])).enroll(),handed=await unsaved.next()
  await app.db.prepare("CREATE TRIGGER unsaved BEFORE UPDATE OF status ON buoy_delegated_plays WHEN NEW.status<>'unconfirmed' BEGIN SELECT RAISE(ABORT,'not saved'); END").run()
  assert.equal(code(await l.call('send',handed)),'execution_failed')
  await app.db.prepare('DROP TRIGGER unsaved').run()
  assert.equal(code(await l.call('send',handed)),'execution_failed')
  assert.equal(code(await l.call('send',{...handed,idempotency_key:key()})),'native_conflict')
  assert.deepEqual([(await unsaved.progress()).handoff.status,requests.length],['unconfirmed',2])
  await l.close()
  closed=true
  await restartedWorker(directory,origin,{...trust,...l.bindings},async mf=>{
   const current={request:(path,{body,token,headers})=>mf.dispatchFetch(origin+path,{method:'POST',body:JSON.stringify(body),
    headers:{...headers,origin,authorization:'Bearer '+token,'content-type':'application/json'}})}
   const retry=async(verb,input)=>rpc(current,await signed(grants),'tools/call',{name:'buoy.playbook.'+verb,arguments:input})
   assert.deepEqual(content(await retry('enroll',r.input)),r.result)
   assert.deepEqual(content(await retry('send',args)),saved)
   assert.equal(code(await retry('send',{...args,idempotency_key:key()})),'native_conflict')
   const view=content(await retry('progress',{accountId:'interrupted',runId:r.runId}))
   assert.equal(view.handoff.response,'replied')
   assert.equal(view.journal.filter(e=>e.status==='dispatching').length,1)
  })
 }finally{if(!closed)await l.close();await rm(directory,{recursive:true,force:true})}
})
