import test from 'node:test'
import assert from 'node:assert/strict'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {code,content,managerBook,rpc} from './retention-fixture.mjs'
import {privacyCommand} from './erase-journey.mjs'
import {lab,grants,key,task,wait,draft} from './signed-play-fixture.mjs'

const policy=(category,action)=>({...autonomousPolicy(),rules:[{id:'all',class:'*',do:'autonomous'},
 {id:'control',class:category,do:action,...(action==='approval'?{approver:['sponsor'],wait:'PT1H'}:{})}]})
const hold=policy('external','approval')

test('PLAY-001 separate effect gates, held execution, human approval and exact delegation',async()=>{
 const l=await lab(),{app,api,call,ok,requests,approval}=l
 try{
  const accountId='held'
  const p=await l.setup(accountId,[{id:'review',kind:'approval',title:'Review evidence'},draft,task])
  const input={...(await p.list()).plays[0].enroll,idempotency_key:key()}
  await app.refresh(policy('live','blocked'))
  assert.equal(code(await call('enroll',input)),'policy_blocked')
  assert.equal((await api('/playbooks')).runs.length,0)
  await app.refresh()
  const r=await p.enroll()
  for(const claims of [{act:{sub:'separate',name:'Agent door conformance'}},{client_id:'other'},{consent:key()}]){
   assert.equal(code(await call('progress',{accountId,runId:r.runId},grants,claims)),'resource_unavailable')
  }
  assert.equal(code(await call('enroll',r.input,grants,{consent:key()})),'native_authority_refused')
  const tick=await r.next()
  await app.refresh(policy('standard','blocked'))
  assert.equal(code(await call('advance',tick)),'policy_blocked')
  await app.refresh()
  await ok('advance',tick)
  const gate=await r.progress()
  assert.equal(gate.reason,'person-approval')
  assert.equal(gate.next,null)
  assert.equal(code(await call('advance',{...tick,runRevision:gate.runRevision,idempotency_key:key()})),'native_conflict')
  assert.equal(code(await call('advance',{...tick,runRevision:gate.runRevision,idempotency_key:key(),approve:true})),'undeclared_arguments')
  await api('/playbook-runs/'+r.runId+'/action','POST',{action:'approve',revision:gate.runRevision,reference:'Staff reviewed'})
  const args=await r.next()
  for(const cls of ['external','live']){
   await app.refresh(policy(cls,'blocked'))
   assert.equal(code(await call('send',args)),'policy_blocked')
  }
  assert.deepEqual(requests,[])
  await app.refresh(hold)
  const pending=await approval(await call('send',args))
  assert.match(pending.approval.summary.text,/^Subject: Adoption at Lab held\n\nHello /)
  assert.equal(requests.length,0)
  assert.equal(await pending.approve(),'executed')
  assert.equal(content(await call('send',args),'approval').status,'accepted')
  assert.equal(requests.length,1)
  assert.equal((await r.progress()).next.kind,'task')
  assert.deepEqual((await api('/state')).tasks,[])
  await app.refresh()
  const delayed=await r.next()
  await app.refresh(autonomousPolicy(),{paused:true})
  assert.equal(code(await call('advance',delayed)),'agents_paused')
  await app.refresh()
  await api('/agents/settings','PUT',{disabled:true})
  assert.equal(code(await call('advance',delayed)),'agents_paused')
  await api('/agents/settings','PUT',{disabled:false})
  await app.refresh(autonomousPolicy(),{revoked:{agents:[],consents:[app.consent]}})
  assert.equal(code(await call('advance',delayed)),'unauthenticated')
  await app.scheduled('0 * * * *',l.tick(120000))
  assert.deepEqual((await api('/state')).tasks,[])
  assert.equal((await r.native()).revision,delayed.runRevision)
  assert.equal((await r.stop()).status,'exited')
  assert.deepEqual(app.outbound,[l.url])
 }finally{await l.close()}
})

test('PLAY-003 a wait cannot release work after withdrawal, republishing, reassignment or Business Stop',async()=>{
 const l=await lab({mailSink:true}),{app,api,call,ok,requests}=l
 try{
  const member=await managerBook(app)
  const initial=[...app.outbound]
  assert.ok(initial.every(url=>url==='https://api.resend.com/emails'))
  const p=await l.setup('waiting',[wait,draft])
  const r=await p.enroll()
  await ok('advance',await r.next())
  const waiting=await r.progress()
  assert.equal(waiting.reason,'waiting-or-ineligible')
  assert.equal(waiting.next,null)
  await app.scheduled('0 * * * *',l.tick(61000))
  assert.equal((await r.native()).revision,waiting.runRevision)
  await ok('advance',await r.next())
  const due=await r.next()
  await p.permission(null)
  assert.equal((await r.progress()).next,null)
  assert.ok(['revision_conflict','native_conflict'].includes(code(await call('send',due))))
  await p.permission()
  assert.equal((await r.progress()).next,null,'Regranting cannot retarget an enrolled contact revision')
  const changed=await l.setup('replacement',[draft]),other=await changed.enroll()
  const input=await other.next()
  await app.refresh(hold)
  const held=await l.approval(await call('send',input))
  const {book}=changed
  await api('/playbooks','POST',{id:book.id,revision:book.revision,config:{...book.config,
   steps:[{...draft,template:{subject:'Changed',body:'Replacement content'}}]}})
  assert.equal(await held.approve(),'refused')
  await app.refresh()
  assert.equal(code(await call('send',input)),'native_conflict')
  await other.stop()
  const lost=await (await l.setup('transfer',[draft])).enroll(),fresh=await lost.next()
  await api('/accounts/transfer/owner','PUT',{ownerId:member.manager})
  const restricted=await member.signed(grants)
  assert.deepEqual((await rpc(app,restricted,'tools/list',{})).result.tools,[])
  assert.equal(code(await rpc(app,restricted,'tools/call',{name:'buoy.playbook.list',arguments:{accountId:'transfer'}})),'insufficient_scope')
  assert.equal(code(await call('send',fresh)),'resource_unavailable')
  await api('/accounts/transfer/owner','PUT',{ownerId:l.owner})
  assert.equal((await lost.progress()).next,null)
  const active=await (await l.setup('withdraw',[wait,task,draft])).enroll()
  await ok('advance',await active.next())
  const prior=await active.native()
  await app.stopBusiness()
  await app.scheduled('0 * * * *',l.tick(90000))
  assert.equal((await active.native()).revision,prior.revision)
  assert.equal(code(await call('progress',{accountId:'withdraw',runId:active.runId})),'unauthenticated')
  assert.deepEqual((await api('/state')).tasks,[])
  assert.deepEqual(requests,[])
  assert.deepEqual(app.outbound,initial)
 }finally{await l.close()}
})

test('PLAY-003 competing Stop, held permission withdrawal and person and account erasure',async()=>{
 const l=await lab(),{app,api,call,approval,requests}=l
 try{
  const p=await l.setup('privacy',[draft]),r=await p.enroll()
  const input=await r.next()
  await app.refresh(hold)
  const held=await approval(await call('send',input))
  await privacyCommand(api,await p.contact(),'erase')
  assert.equal(await held.approve(),'approval_expired')
  const queue=await (await app.request('/agents/api/approvals/'+held.approval.id,{cookie:app.cookie})).json()
  assert.doesNotMatch(JSON.stringify(queue),/Lab lead/)
  assert.equal((await r.progress()).next,null)
  await api('/accounts/privacy','DELETE',{confirmation:'Lab privacy'})
  assert.equal(code(await call('enroll',r.input)),'resource_unavailable')
  assert.equal(code(await call('progress',{accountId:'privacy',runId:r.runId})),'resource_unavailable')
  await app.refresh()
  const q=await l.setup('withdrawal',[draft]),active=await q.enroll(),args=await active.next()
  await app.refresh(hold)
  const paused=await approval(await call('send',args))
  await q.permission(null)
  assert.equal(await paused.approve(),'refused')
  await app.refresh()
  const manual=await (await l.setup('manual',[draft])).enroll()
  const step=await manual.next()
  await app.refresh(hold)
  const pending=await approval(await call('send',step))
  await manual.stop()
  assert.equal(await pending.approve(),'refused')
  assert.deepEqual(requests,[])
  await app.refresh()
  const live=await (await l.setup('race',[draft,task])).enroll(),send=await live.next()
  const {promise,resolve}=Promise.withResolvers()
  l.respond((_body,res)=>resolve(()=>res.writeHead(202).end()))
  const first=call('send',send)
  const release=await Promise.race([promise,first.then(()=>assert.fail('The step finished without a request to the receiver'))])
  try{
   const second=await call('send',{...send,idempotency_key:key()})
   assert.equal(code(second),'native_conflict')
   assert.equal((await live.progress()).reason,'reconcile')
   await live.stop()
  }finally{release()}
  assert.equal(content(await first).status,'accepted')
  const progress=await live.progress()
  assert.equal(progress.status,'exited')
  assert.equal(progress.handoff.status,'accepted')
  assert.equal(progress.next,null)
  assert.equal(requests.length,1)
  assert.deepEqual((await api('/state')).tasks,[])
 }finally{await l.close()}
})

test('AGENT-005 assigned administrator can run only an owner-published version while the role lasts',async()=>{
 const l=await lab({mailSink:true}),{api,app}=l
 try{
  const admin={id:'lab-admin',email:'plays@example.test',role:'admin',name:'Play lead',invite:1}
  await app.setTeam([admin])
  const cookie=await app.signIn(admin.email)
  const operator=(await (await app.request('/api/buoy/state',{cookie})).json()).operator
  const mails=[...app.outbound]
  assert.ok(mails.every(url=>url==='https://api.resend.com/emails'))
  const token=await app.signed(grants,admin.id,{email:admin.email,act:{sub:'lab-helper',name:'Lab helper'}})
  const invoke=(verb,args)=>rpc(app,token,'tools/call',{name:'buoy.playbook.'+verb,arguments:args})
  const accountId='admin-play'
  const {book}=await l.setup(accountId,[task,wait])
  const body={id:book.id,revision:book.revision,config:{...book.config,ownerId:operator.id}}
  assert.equal((await app.request('/api/buoy/playbooks',{method:'POST',cookie,body})).status,403)
  assert.equal(code(await invoke('list',{accountId})),'resource_unavailable')
  await api('/accounts/'+accountId+'/owner','PUT',{ownerId:operator.id})
  assert.deepEqual(content(await invoke('list',{accountId})).plays,[])
  const published=await api('/playbooks','POST',body)
  const [{enroll}]=content(await invoke('list',{accountId})).plays
  assert.equal(enroll.versionId,published.revision)
  const input={...enroll,idempotency_key:key()}
  const {runId}=content(await invoke('enroll',input))
  const next=async()=>({...content(await invoke('progress',{accountId,runId})).next.args,idempotency_key:key()})
  const created=content(await invoke('advance',await next()))
  assert.deepEqual((await api('/state')).tasks.map(t=>[t.id,t.ownerId]),[[created.taskId,operator.id]])
  const delayed=await next()
  await app.setTeam([{...admin,role:'member'}])
  assert.equal(code(await invoke('advance',delayed)),'insufficient_scope')
  assert.equal(code(await invoke('enroll',input)),'insufficient_scope')
  const [current]=(await api('/playbooks?accountId='+accountId)).runs
  assert.equal(current.revision,delayed.runRevision)
  assert.equal((await api('/playbook-runs/'+runId+'/action','POST',{action:'stop',revision:current.revision})).status,'exited')
  assert.deepEqual(app.outbound,mails)
 }finally{await l.close()}
})

test('PLAY-003 contact erasure during handoff cannot restore a later review preview',async()=>{
 const l=await lab(),{app,api,call}=l
 try{
  const p=await l.setup('review-privacy',[draft]),run=await p.enroll()
  const args=await run.next(),contact=await p.contact()
  await app.refresh({...policy('external','review'),reviewers:['sponsor']})
  const {promise,resolve}=Promise.withResolvers()
  l.respond((_body,res)=>resolve(()=>res.writeHead(202).end()))
  const send=call('send',args)
  const release=await Promise.race([promise,send.then(()=>assert.fail('Expected an intercepted receiver request'))])
  try{
   await privacyCommand(api,contact,'erase')
  }finally{release()}
  assert.equal(content(await send,'review').status,'accepted')
  assert.equal((await l.reply(0,'replied')).status,404)
  const {reviews}=await (await app.request('/agents/api/reviews',{cookie:app.cookie})).json()
  const review=reviews.find(row=>row.tool==='buoy.playbook.send')
  assert.equal(review.state,'open')
  assert.equal(review.summary.items,undefined)
  assert.ok(!JSON.stringify(review).includes(contact.name))
  assert.equal((await run.progress()).handoff.response,null)
  assert.deepEqual(app.outbound,[l.url])
 }finally{await l.close()}
})
