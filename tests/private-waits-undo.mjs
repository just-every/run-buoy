// Supply the separate, unmodified v0.1.22 build root. Run in its own process
// because restartedWorker resolves the emitted modules from the working directory.
import assert from 'node:assert/strict'
import {readFile,rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import {unstable_splitSqlQuery as splitSql} from 'wrangler'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {restartedWorker} from './restarted-worker.mjs'
import {code,content,rpc} from './retention-fixture.mjs'
import {lab,task,wait} from './signed-play-fixture.mjs'
import {privatePlay,publish,replace,scopes,write} from './private-play-lab.mjs'

assert.ok(process.argv[2],'Pass the built v0.1.22 root')
const candidate=process.cwd(),base=resolve(process.argv[2])
assert.notEqual(base,candidate)
const migration=await readFile('migrations/core/0098_buoy_private_wait_erasure.sql','utf8')
const l=await lab({root:base,keepPersistence:true,clock:Date.now})
const {directory,origin,trust,signed,refresh}=l.app
async function reopen(root,check){
 process.chdir(root)
 try{
  await restartedWorker(directory,origin,trust,async mf=>{
   const current={request:(path,{body,token,headers})=>mf.dispatchFetch(origin+path,{method:'POST',body:JSON.stringify(body),
    headers:{...headers,origin,authorization:'Bearer '+token,'content-type':'application/json'}})}
   const call=async(verb,args)=>rpc(current,await signed(grants),'tools/call',{name:'buoy.playbook.'+verb,arguments:args})
   const ok=async(verb,args)=>content(await call(verb,args))
   await check({mf,db:await mf.getD1Database('DB'),call,ok})
  })
 }finally{process.chdir(candidate)}
}

const timed='publish_private_waits',grants=scopes.replace('playbook.publish_private','playbook.'+timed)
const accountId='undo',steps=[task,{...wait,seconds:1},{...task,id:'later',title:'Review sales notes'}]
try{
 let input,prior
 try{
  const p=await privatePlay(l,accountId)
  prior=await p.ok(publish,await p.input({enabled:false}))
  input=await p.input({steps})
  assert.equal(code(await l.call(timed,input,grants)),'tool_not_found')
  assert.deepEqual(l.app.outbound,[])
 }finally{await l.close()}

 let book,enroll,run,first,created,start,waiting,second,finished,disabled
 const progress=ok=>ok('progress',{accountId,runId:run.runId})
 await reopen(candidate,async({db,ok})=>{
  await db.batch(splitSql(migration).map(sql=>db.prepare(sql)))
  book=await ok(timed,input)
  enroll=write((await ok('list',{accountId})).plays[0].enroll)
  run=await ok('enroll',enroll)
  first=write((await progress(ok)).next.args)
  created=await ok('advance',first)
  start=write((await progress(ok)).next.args)
  await ok('advance',start)
  waiting=await progress(ok)
  assert.equal(waiting.status,'waiting')
  assert.ok(waiting.dueAt)
 })
 await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(waiting.dueAt)-Date.now())))
 await reopen(candidate,async({ok,mf})=>{
  assert.deepEqual(await ok(timed,input),book)
  assert.deepEqual(await ok('enroll',enroll),run)
  assert.deepEqual(await ok('advance',first),created)
  assert.deepEqual(await ok('advance',start),{runId:run.runId})
  const recovered=await ok('list',{accountId})
  assert.deepEqual(recovered.runs.map(r=>r.runId),[run.runId])
  const due=await progress(ok)
  assert.equal(due.runRevision,waiting.runRevision)
  assert.equal(due.dueAt,waiting.dueAt)
  assert.equal(due.versionId,book.versionId)
  assert.equal(due.next.step,wait.id)
  await ok('advance',write(due.next.args))
  second=write((await progress(ok)).next.args)
  finished=await ok('advance',second)
  const done=await progress(ok)
  assert.equal(done.status,'completed')
  assert.deepEqual(done.journal.filter(e=>e.taskId).map(e=>e.taskId),[created.taskId,finished.taskId])
  disabled=await ok(timed,write({accountId,accountRevision:done.accountRevision,
   config:{...input.config,enabled:false},replace:replace(book)}))
  await refresh(autonomousPolicy(),{paused:true},mf)
 })
 const retained=async db=>{
  const versions=await db.prepare('SELECT version_id FROM buoy_private_publications').all()
  assert.deepEqual(versions.results.map(v=>v.version_id).sort(),[prior.versionId,book.versionId,disabled.versionId].sort())
  assert.equal(await db.prepare('SELECT count(*) AS n FROM buoy_playbooks WHERE enabled=1').first('n'),0)
  assert.deepEqual((await db.prepare('SELECT id FROM buoy_tasks ORDER BY id').all()).results.map(t=>t.id),
   [created.taskId,finished.taskId].sort())
  assert.deepEqual((await db.prepare('SELECT id,status,version_id FROM buoy_playbook_runs').all()).results,
   [{id:run.runId,status:'completed',version_id:book.versionId}])
  assert.equal(await db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='buoy_private_wait_erasure'").first('n'),1)
 }
 await reopen(base,async({db,call})=>{
  assert.equal(code(await call(timed,input)),'tool_not_found')
  assert.equal(code(await call('advance',second)),'agents_paused')
  await retained(db)
 })
 await reopen(candidate,async({db,mf,ok,call})=>{
  assert.equal(code(await call(timed,input)),'agents_paused')
  await retained(db)
  await refresh(autonomousPolicy(),{},mf)
  assert.equal((await progress(ok)).status,'completed')
  assert.deepEqual(await ok('advance',second),finished)
  assert.deepEqual((await ok('list',{accountId})).plays,[])
  await retained(db)
 })
 console.log('Populated .22 → timed publication → restart → paused .22 → candidate passed')
}finally{await rm(directory,{recursive:true,force:true})}
