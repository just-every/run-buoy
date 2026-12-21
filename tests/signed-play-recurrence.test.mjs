import assert from 'node:assert/strict'
import test from 'node:test'
import {heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {code,content,rpc} from './retention-fixture.mjs'
import {lab,task} from './signed-play-fixture.mjs'
import {privatePlay,publish,scopes,write} from './private-play-lab.mjs'

const day=86400000
async function elapse(l,ms){
 l.tick(ms)
 await l.app.refresh()
}

async function blocked(p,enroll){
 const view=await p.list()
 assert.deepEqual(view.plays,[])
 assert.equal(code(await p.call('enroll',write({...enroll,accountRevision:view.accountRevision}))),'native_conflict')
}

async function oneTask(p,runId,exit){
 const progress=()=>p.ok('progress',{accountId:p.accountId,runId})
 const {next}=await progress()
 assert.equal(next.kind,'task')
 const args=write(next.args)
 const receipt=await p.ok('advance',args)
 assert.deepEqual(await p.ok('advance',args),receipt)
 assert.ok(receipt.taskId)
 if(exit)await p.ok('stop',write((await progress()).stop))
 const final=await progress()
 assert.equal(final.status,exit?'exited':'completed')
 assert.deepEqual(final.journal.flatMap(e=>e.taskId?[e.taskId]:[]),[receipt.taskId])
 return receipt.taskId
}

test('PLAY-001 completed and stopped private runs reopen exactly a week from start, once per account',async()=>{
 const l=await lab(),{app,api}=l
 try{
  const finished=await privatePlay(l,'finished'),stopped=await privatePlay(l,'stopped')
  const {id}=await api('/segments','POST',{name:'Shared weekly review',mode:'static',
   accountIds:[finished.accountId,stopped.accountId],rules:{match:'all',conditions:[]},tier:null,stage:null,playbook:null})
  const segment=(await api('/segments')).segments.find(row=>row.id===id)
  const agentAudience={segmentId:id,segmentRevision:segment.revision}
  const ids=[],runs=[]
  for(const p of [finished,stopped]){
   const exit=p===stopped
   // Leave a second step to stop after the first real task.
   const book=await p.ok(publish,await p.input({agentAudience,reentryDays:7,steps:exit?p.config.steps:[task]}))
   assert.equal(book.reentryDays,7)
   const [choice]=(await p.list()).plays
   assert.equal(choice.reentryDays,7)
   assert.equal(choice.enroll.versionId,book.versionId)
   const first=await p.enroll(book)
   runs.push({p,exit,first})
  }
  assert.deepEqual((await api('/state')).tasks,[])
  await elapse(l,day)
  for(const {p,exit,first} of runs)ids.push(await oneTask(p,first.result.runId,exit))
  await elapse(l,6*day-1)
  for(const {p,first} of runs)await blocked(p,first.args)
  await elapse(l,1)
  await app.scheduled('0 * * * *',l.tick(0))
  for(const {p,exit,first} of runs){
   const view=await p.list()
   assert.equal(view.runs.length,1)
   assert.equal(view.plays.length,1)
   const [choice]=view.plays
   assert.equal(choice.enroll.versionId,first.result.versionId)
   const other=exit?finished:stopped
   const foreign=write({...choice.enroll,accountId:other.accountId,accountRevision:(await other.list()).accountRevision})
   assert.equal(code(await other.call('enroll',foreign)),'native_conflict')
   const race=await Promise.all([p.call('enroll',write(choice.enroll)),p.call('enroll',write(choice.enroll))])
   assert.deepEqual(race.map(code).filter(Boolean),['native_conflict'])
   const second=content(race.find(r=>!code(r)))
   assert.notEqual(second.runId,first.result.runId)
   ids.push(await oneTask(p,second.runId,exit))
   await blocked(p,choice.enroll)
   assert.equal((await p.list()).runs.length,2)
  }
  assert.equal(new Set(ids).size,4)
  // The bootstrap session has expired. Check durable effects without extending it.
  const tasks=await app.db.prepare('SELECT id FROM buoy_tasks').all()
  assert.deepEqual(tasks.results.map(t=>t.id).sort(),ids.sort())
  for(const table of ['buoy_notifications','buoy_inbox'])
   assert.equal(await app.db.prepare('SELECT count(*) AS n FROM '+table).first('n'),0)
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})

test('PLAY-001 interval is reviewed, revision-bound and limited to native whole days',async()=>{
 const l=await lab(),{app,api}=l
 try{
  const p=await privatePlay(l,'reviewed'),input=await p.input({steps:[task],reentryDays:7})
  const {tools}=(await rpc(app,await app.signed(scopes),'tools/list',{})).result
  const schema=tools.find(t=>t.name==='buoy.playbook.publish_private').inputSchema.properties.config
  assert.ok(!schema.required.includes('reentryDays'))
  assert.deepEqual(schema.properties.reentryDays,{type:'integer',minimum:1,maximum:365})
  for(const reentryDays of [0,-1,366,1.5,'7',true,null]){
   assert.equal(code(await p.call(publish,write({...input,config:{...input.config,reentryDays}}))),'invalid_arguments')
  }
  assert.deepEqual((await api('/playbooks')).definitions,[])
  await app.refresh(heldPolicy())
  const held=await l.approval(await p.call(publish,input))
  assert.match(held.approval.summary.items.join(' '),/7 days from run start/)
  assert.equal(await held.approve(),'executed')
  const book=content(await p.call(publish,input),'approval')
  assert.equal(code(await p.call(publish,{...input,config:{...input.config,reentryDays:1}})),'idempotency_conflict')
  await app.refresh()
  const [choice]=(await p.list()).plays
  const replace=await p.input({steps:[task],reentryDays:1},book)
  await app.refresh(heldPolicy())
  const enrollment=await l.approval(await p.call('enroll',write(choice.enroll)))
  assert.match(enrollment.approval.summary.items.join(' '),/7 days from run start/)
  const old=await l.approval(await p.call(publish,replace))
  const current=await l.approval(await p.call(publish,write({...replace,config:{...replace.config,reentryDays:365}})))
  assert.match(current.approval.summary.items.join(' '),/365 days from run start/)
  assert.equal(await current.approve(),'executed')
  assert.equal(await old.approve(),'refused')
  assert.equal(await enrollment.approve(),'refused')
  await app.refresh()
  assert.equal(code(await p.call('enroll',write(choice.enroll))),'native_conflict')
  const native=await api('/playbooks')
  assert.equal(native.definitions[0].config.reentryDays,365)
  assert.deepEqual(native.runs,[])
  assert.deepEqual((await api('/state')).tasks,[])
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})

test('PLAY-001 a replacement respects old active runs and applies its own interval to retained history',async()=>{
 const l=await lab(),{app}=l
 try{
  const p=await privatePlay(l,'retained')
  const original=await p.ok(publish,await p.input())
  assert.equal(original.reentryDays,30)
  const active=await p.enroll(original)
  const {taskId}=await p.ok('advance',await active.next())
  const stale=await active.next()
  await elapse(l,31*day)
  await blocked(p,active.args)
  const weekly=await p.ok(publish,await p.input({steps:[task],reentryDays:7},original))
  assert.equal(weekly.playbookId,original.playbookId)
  assert.notEqual(weekly.versionId,original.versionId)
  await blocked(p,{...active.args,versionId:weekly.versionId})
  const old=await active.progress()
  assert.equal(old.next,null)
  assert.equal(code(await p.call('advance',stale)),'native_conflict')
  assert.equal((await p.ok('stop',write(old.stop))).status,'exited')
  assert.deepEqual((await active.progress()).journal.filter(e=>e.taskId).map(e=>e.taskId),[taskId])
  const second=await p.enroll(weekly)
  await oneTask(p,second.result.runId,false)
  const restored=await p.ok(publish,await p.input({steps:[task]},weekly))
  assert.equal(restored.reentryDays,30)
  await elapse(l,30*day-1)
  await blocked(p,{...second.args,versionId:restored.versionId})
  await elapse(l,1)
  const [choice]=(await p.list()).plays
  assert.equal(choice.reentryDays,30)
  const third=await p.enroll(restored)
  await oneTask(p,third.result.runId,false)
  assert.equal((await p.list()).runs.length,3)
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})

test('PLAY-001 shortening the default uses the original start and leaves prior tasks intact',async()=>{
 const l=await lab(),{app}=l
 try{
  const p=await privatePlay(l,'shorten')
  const original=await p.ok(publish,await p.input({steps:[task]}))
  const first=await p.enroll(original)
  const before=await oneTask(p,first.result.runId,false)
  await elapse(l,7*day)
  await blocked(p,first.args)
  const weekly=await p.ok(publish,await p.input({steps:[task],reentryDays:7},original))
  const second=await p.enroll(weekly)
  const after=await oneTask(p,second.result.runId,false)
  assert.notEqual(before,after)
  assert.deepEqual((await app.db.prepare('SELECT id FROM buoy_tasks').all()).results.map(t=>t.id).sort(),[before,after].sort())
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})
