// Supply the separate, unmodified v0.1.19 build root. Run in its own process
// because restartedWorker resolves the emitted modules from the working directory.
import assert from 'node:assert/strict'
import {readFile,rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import {unstable_splitSqlQuery as splitSql} from 'wrangler'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {restartedWorker} from './restarted-worker.mjs'
import {code,content,rpc} from './retention-fixture.mjs'
import {lab,task} from './signed-play-fixture.mjs'
import {privatePlay,publish,replace,scopes,write} from './private-play-lab.mjs'

assert.ok(process.argv[2],'Pass the built v0.1.19 root')
const candidate=process.cwd(),base=resolve(process.argv[2])
assert.notEqual(base,candidate)
const migration=await readFile('migrations/core/0097_buoy_private_publications.sql','utf8')
const l=await lab({root:base,keepPersistence:true,clock:Date.now})
const {directory,origin,trust,signed,refresh}=l.app
async function reopen(root,check){
 process.chdir(root)
 try{
  await restartedWorker(directory,origin,trust,async mf=>{
   const current={request:(path,{body,token,headers})=>mf.dispatchFetch(origin+path,{method:'POST',body:JSON.stringify(body),
    headers:{...headers,origin,authorization:'Bearer '+token,'content-type':'application/json'}})}
   const call=async(verb,args)=>rpc(current,await signed(scopes),'tools/call',{name:'buoy.playbook.'+verb,arguments:args})
   const ok=async(verb,args)=>content(await call(verb,args))
   await check({mf,db:await mf.getD1Database('DB'),call,ok})
  })
 }finally{process.chdir(candidate)}
}

try{
 const accountId='return'
 let input,legacy
 try{
  const previous=await l.setup('legacy',[task])
  const run=await previous.enroll()
  legacy=await l.ok('advance',await run.next())
  input=await (await privatePlay(l,accountId)).input()
  assert.equal(code(await l.call(publish,input,scopes)),'tool_not_found')
  assert.deepEqual(l.app.outbound,[])
 }finally{await l.close()}

 let book,enroll,run,step,first,next,stop,disabled
 const progress=ok=>ok('progress',{accountId,runId:run.runId})
 const retained=async db=>{
  const versions=await db.prepare('SELECT id FROM buoy_playbook_versions WHERE playbook_id=? ORDER BY id').bind(book.playbookId).all()
  assert.deepEqual(versions.results.map(v=>v.id),[book.versionId,disabled.versionId].sort())
  const tasks=await db.prepare('SELECT id FROM buoy_tasks ORDER BY id').all()
  assert.deepEqual(tasks.results.map(t=>t.id),[legacy.taskId,first.taskId].sort())
  assert.equal(await db.prepare('SELECT count(*) AS n FROM buoy_private_publications').first('n'),2)
  assert.equal(await db.prepare("SELECT count(*) AS n FROM buoy_audit WHERE action='playbook.published'").first('n'),3)
 }
 await reopen(candidate,async({db,ok})=>{
  await db.batch(splitSql(migration).map(sql=>db.prepare(sql)))
  assert.equal(await db.prepare('SELECT count(*) AS n FROM buoy_private_publications').first('n'),0)
  assert.equal((await ok('progress',{accountId:'legacy',runId:legacy.runId})).status,'completed')
  book=await ok(publish,input)
  enroll=write((await ok('list',{accountId})).plays[0].enroll)
  run=await ok('enroll',enroll)
  step=write((await progress(ok)).next.args)
  first=await ok('advance',step)
  next=write((await progress(ok)).next.args)
 })
 await reopen(candidate,async({db,mf,ok})=>{
  assert.deepEqual(await ok(publish,input),book)
  assert.deepEqual(await ok('enroll',enroll),run)
  assert.deepEqual(await ok('advance',step),first)
  const view=await progress(ok)
  assert.equal(view.next.args.proof,next.proof)
  stop=await ok('stop',write(view.stop))
  disabled=await ok(publish,write({accountId,accountRevision:view.accountRevision,
   config:{...input.config,enabled:false},replace:replace(book)}))
  await retained(db)
  await refresh(autonomousPolicy(),{paused:true},mf)
 })
 await reopen(base,async({db,call})=>{
  assert.equal(code(await call(publish,input)),'tool_not_found')
  assert.equal(code(await call('advance',next)),'agents_paused')
  await retained(db)
 })
 await reopen(candidate,async({db,mf,ok,call})=>{
  await retained(db)
  assert.equal(code(await call(publish,input)),'agents_paused')
  await refresh(autonomousPolicy(),{},mf)
  assert.deepEqual(await ok(publish,input),book)
  assert.deepEqual(await ok('advance',step),first)
  assert.equal(code(await call('advance',next)),'native_conflict')
  assert.equal((await progress(ok)).runRevision,stop.revision)
  assert.equal((await progress(ok)).status,'exited')
  assert.deepEqual((await ok('list',{accountId})).plays,[])
  await retained(db)
 })
 console.log('Populated v0.1.19 → migrated Worker → restart and undo → paused v0.1.19 → migrated Worker passed')
}finally{await rm(directory,{recursive:true,force:true})}
