import assert from 'node:assert/strict'
import test from 'node:test'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {draft,grants,key,lab,publishPlay,task} from './signed-play-fixture.mjs'
import {history} from './play-history.mjs'
import {code,content,managerBook,rpc} from './retention-fixture.mjs'
import {publish,write} from './private-play-lab.mjs'

test('PLAY-003 recover the waiting run beyond 100 newer completions',async()=>{
 const l=await lab(),accountId='history'
 try{
  const {p,active,add,ids}=await history(l,accountId)
  await add(99)
  const before=await p.list()
  assert.equal(before.runs.length,100)
  assert.equal(before.runs.at(-1).runId,active.runId)
  await add(1)
  const first=await p.list()
  assert.deepEqual(first.runs.map(r=>r.runId),ids)
  assert.deepEqual(first.plays,[])
  assert.equal(code(await l.call('enroll',write(active.input))),'native_conflict')
  assert.equal(before.nextRunCursor,null)
  assert.ok(first.nextRunCursor)
  const page={accountId,runCursor:first.nextRunCursor}
  const last=await l.ok('list',page)
  assert.equal(last.nextRunCursor,null)
  assert.deepEqual(last.runs,[before.runs.at(-1)])
  assert.deepEqual(await l.ok('list',page),last)
  assert.deepEqual(await l.ok('enroll',active.input),active.result)
  const runId=last.runs[0].runId
  const progress=()=>l.ok('progress',{accountId,runId})
  assert.equal((await progress()).next,null)
  l.tick(61000)
  const {next}=await progress()
  assert.equal(next.kind,'wait')
  await l.ok('advance',write(next.args))
  await restart(l.call('list',page))
  const step=write((await progress()).next.args)
  const receipt=await l.ok('advance',step)
  assert.ok(receipt.taskId)
  assert.deepEqual(await l.ok('advance',step),receipt)
  assert.equal((await progress()).status,'completed')
  assert.deepEqual((await l.api('/state')).tasks.map(t=>t.id),[receipt.taskId])
  assert.deepEqual(l.app.outbound,[])
 }finally{await l.close()}
})

async function restart(request){
 const answer=await request
 assert.equal(code(answer),'native_conflict')
 assert.match(JSON.stringify(answer),/Restart buoy\.playbook\.list/)
 assert.equal(answer.result?.structuredContent,undefined)
}

test('PLAY-003 ties, changed eligibility, delegation, assignment and Stop across pages',async()=>{
 const l=await lab({mailSink:true}),{app,call,api}=l,accountId='ties'
 try{
  const member=await managerBook(app)
  const initial=[...app.outbound]
  const other=await l.setup('other',[task]),foreign=await other.enroll()
  const {p,active,add,ids}=await history(l,accountId)
  await add(199)
  const first=await p.list()
  const page={accountId,runCursor:first.nextRunCursor}
  const end=await l.ok('list',page)
  assert.equal(end.runs.length,100)
  assert.equal(end.nextRunCursor,null)
  await add(2)
  await restart(call('list',page))
  const rows=[]
  let view=await p.list()
  const after={accountId,runCursor:view.nextRunCursor}
  for(const size of [100,100,2]){
   assert.equal(view.runs.length,size)
   rows.push(...view.runs.map(r=>r.runId))
   if(view.nextRunCursor===null)break
   view=await l.ok('list',{accountId,runCursor:view.nextRunCursor})
  }
  assert.equal(view.nextRunCursor,null)
  assert.deepEqual(rows,[...ids,active.runId])
  assert.equal(code(await call('progress',{accountId,runId:foreign.runId})),'resource_unavailable')
  await restart(call('list',{...after,accountId:'other'}))
  await restart(call('list',{...after,runCursor:after.runCursor.replace(/^100/,'200')}))
  await restart(call('list',{accountId,runCursor:'bad'}))
  for(const runCursor of [false,'',null,1,{},'x'.repeat(101)])
   assert.equal(code(await call('list',{accountId,runCursor})),'invalid_arguments')
  for(const [claims,reason] of [
   [{act:{sub:'another',name:'Another'}},'native_conflict'],
   [{client_id:'another'},'idempotency_conflict'],
   [{consent:key()},'native_authority_refused'],
  ]){
   await restart(call('list',after,grants,claims))
   const hidden=content(await call('list',{accountId},grants,claims))
   assert.deepEqual(hidden.runs,[])
   assert.equal(hidden.nextRunCursor,null)
   assert.deepEqual(hidden.plays,[])
   assert.equal(code(await call('enroll',active.input,grants,claims)),reason)
   assert.equal(code(await call('progress',{accountId,runId:active.runId},grants,claims)),'resource_unavailable')
  }
  assert.equal(code(await call('list',after,'playbook.progress')),'insufficient_scope')
  await restart(call('list',after,'playbook.list'))
  const contact=await publishPlay(api,l.owner,accountId,[draft],'New option')
  await restart(call('list',after))
  const permitted=await p.list()
  assert.equal(permitted.plays.length,1)
  await contact.permission(null)
  await restart(call('list',{accountId,runCursor:permitted.nextRunCursor}))
  assert.deepEqual((await p.list()).plays,[])
  const held={accountId,runCursor:(await p.list()).nextRunCursor}
  const stop=write((await active.progress()).stop)
  assert.equal((await l.ok('stop',stop)).status,'exited')
  await restart(call('list',held))
  const current={accountId,runCursor:(await p.list()).nextRunCursor}
  await api('/accounts/ties/owner','PUT',{ownerId:member.manager})
  assert.equal(code(await call('list',current)),'resource_unavailable')
  await api('/accounts/ties/owner','PUT',{ownerId:l.owner})
  await restart(call('list',current))
  const latest={accountId,runCursor:(await p.list()).nextRunCursor}
  await app.refresh(autonomousPolicy(),{revoked:{agents:[],consents:[app.consent]}})
  assert.equal(code(await call('list',latest)),'unauthenticated')
  // The withdrawal is permanent. Business Stop alone also ends a delegation that was never withdrawn.
  const fresh={consent:crypto.randomUUID()}
  assert.equal(code(await call('list',{accountId},grants,fresh)),undefined)
  await restart(call('list',latest,grants,fresh))
  await app.stopBusiness()
  assert.equal(code(await call('list',latest,grants,fresh)),'unauthenticated')
  assert.equal(code(await call('list',{accountId},grants,fresh)),'unauthenticated')
  assert.deepEqual(app.outbound,initial)
 }finally{await l.close()}
})

test('PLAY-001 private visibility changes require a fresh traversal and weekly eligibility stays live',async()=>{
 const l=await lab(),{app,call}=l,accountId='weekly'
 try{
  const scopes=grants+' playbook.publish_private'
  const {tools}=(await rpc(app,await app.signed(scopes),'tools/list',{})).result
  const tool=tools.find(t=>t.name==='buoy.playbook.list')
  assert.deepEqual(tool.inputSchema.required,['accountId'])
  assert.equal(tool.inputSchema.properties.runCursor.type,'string')
  assert.ok(tool.outputSchema.required.includes('nextRunCursor'))
  const {p,add,active}=await history(l,accountId)
  const ok=async(verb,args)=>content(await call(verb,args,scopes))
  const list=()=>ok('list',{accountId})
  const config={name:'Weekly task',enabled:true,reentryDays:7,steps:[task],
   agentAudience:{segmentId:p.book.config.agentAudience.segmentId,segmentRevision:p.book.config.agentAudience.segmentRevision}}
  const book=await ok(publish,write({accountId,accountRevision:(await list()).accountRevision,config}))
  const offer=view=>view.plays.find(c=>c.enroll.playbookId===book.playbookId)
  const input=write(offer(await list()).enroll)
  const receipt=await ok('enroll',input)
  const progress=()=>ok('progress',{accountId,runId:receipt.runId})
  const taskReceipt=await ok('advance',write((await progress()).next.args))
  assert.ok(taskReceipt.taskId)
  await add(100)
  const wide={accountId,runCursor:(await list()).nextRunCursor}
  const narrow={accountId,runCursor:(await p.list()).nextRunCursor}
  await restart(call('list',wide))
  await restart(call('list',narrow,scopes))
  assert.deepEqual((await l.ok('list',narrow)).runs.map(r=>r.runId),[active.runId])
  assert.equal(code(await call('progress',{accountId,runId:receipt.runId})),'resource_unavailable')
  assert.equal(code(await call('enroll',input)),'resource_unavailable')
  const tail=await ok('list',wide)
  assert.deepEqual(tail.runs.map(r=>r.runId).sort(),[active.runId,receipt.runId].sort())
  assert.equal(offer(tail),undefined)
  l.tick(7*86400000-1)
  await app.refresh()
  await restart(call('list',wide,scopes))
  const before=await list()
  assert.equal(offer(before),undefined)
  const page={accountId,runCursor:before.nextRunCursor}
  assert.equal(offer(await ok('list',page)),undefined)
  assert.equal(code(await call('enroll',write({...input,accountRevision:before.accountRevision}),scopes)),'native_conflict')
  l.tick(1)
  await restart(call('list',page,scopes))
  const fresh=await list()
  const choice=offer(fresh)
  assert.equal(choice.reentryDays,7)
  assert.deepEqual(offer(await ok('list',{accountId,runCursor:fresh.nextRunCursor})),choice)
  assert.deepEqual(await ok('enroll',input),receipt)
  const second=await ok('enroll',write(choice.enroll))
  assert.notEqual(second.runId,receipt.runId)
  assert.equal(offer(await list()),undefined)
  l.tick(7*86400000)
  await app.refresh()
  const stillActive=await list()
  assert.equal(offer(stillActive),undefined)
  assert.equal(offer(await ok('list',{accountId,runCursor:stillActive.nextRunCursor})),undefined)
  assert.equal(code(await call('enroll',write(choice.enroll),scopes)),'native_conflict')
  const open=await ok('progress',{accountId,runId:second.runId})
  const stop=content(await call('stop',write(open.stop),'playbook.stop'))
  assert.equal(stop.status,'exited')
  assert.ok(offer(await list()))
  assert.deepEqual((await progress()).journal.filter(e=>e.taskId).map(e=>e.taskId),[taskReceipt.taskId])
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})
