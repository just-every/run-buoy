// Standalone rehearsal. Pass the unmodified v0.1.20 dist directory.
import assert from 'node:assert/strict'
import {mkdtemp,rm,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {lab,task} from './signed-play-fixture.mjs'
import {privatePlay,publish,scopes} from './private-play-lab.mjs'
import {content,rpc} from './retention-fixture.mjs'
import {restartedWorker} from './restarted-worker.mjs'

const root=process.cwd(),base=resolve(process.argv[2])
const l=await lab({clock:Date.now,keepPersistence:true})
const {origin,directory,trust,signed}=l.app
const accountId='undo'
try{
 let receipt,runId,taskId
 try{
  const p=await privatePlay(l,accountId)
  const weekly=await p.ok(publish,await p.input({reentryDays:7,steps:[task]}))
  const run=await p.enroll(weekly)
  runId=run.result.runId
  taskId=(await p.ok('advance',await run.next())).taskId
  assert.ok(taskId)
  assert.equal((await run.progress()).status,'completed')
  receipt=await p.ok(publish,await p.input({steps:[task],enabled:false,reentryDays:30},weekly))
  assert.deepEqual(l.app.outbound,[])
 }finally{await l.close()}

 // restartedWorker reads dist and dependencies from its working directory.
 const prior=await mkdtemp(join(tmpdir(),'buoy-prior-'))
 try{
  await symlink(base,join(prior,'dist'))
  await symlink(join(root,'node_modules'),join(prior,'node_modules'))
  for(const cwd of [prior,root]){
   process.chdir(cwd)
   await restartedWorker(directory,origin,trust,async mf=>{
    const client={request:(path,{body,token,headers})=>mf.dispatchFetch(origin+path,{method:'POST',
     headers:{...headers,origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)})}
    const call=async(verb,args)=>content(await rpc(client,await signed(scopes),'tools/call',
     {name:'buoy.playbook.'+verb,arguments:args}))
    const view=await call('list',{accountId})
    assert.deepEqual(view.plays,[])
    assert.deepEqual(view.runs.map(r=>r.runId),[runId])
    const run=await call('progress',{accountId,runId})
    assert.equal(run.status,'completed')
    assert.deepEqual(run.journal.filter(e=>e.taskId).map(e=>e.taskId),[taskId])
    const db=await mf.getD1Database('DB')
    const versions=await db.prepare(`SELECT id,json_extract(document,'$.reentryDays') AS days
     FROM buoy_playbook_versions WHERE playbook_id=? ORDER BY days`).bind(receipt.playbookId).all()
    assert.deepEqual(versions.results,[{id:run.versionId,days:7},{id:receipt.versionId,days:30}])
    assert.equal(await db.prepare('SELECT id FROM buoy_tasks').first('id'),taskId)
    assert.equal(await db.prepare('SELECT count(*) AS n FROM buoy_tasks').first('n'),1)
   })
  }
 }finally{process.chdir(root);await rm(prior,{recursive:true,force:true})}
}finally{await rm(directory,{recursive:true,force:true})}
