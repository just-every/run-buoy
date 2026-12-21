// Pass the retained, unmodified v0.1.21 build directory.
import assert from 'node:assert/strict'
import {mkdtemp,rm,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {grants,lab} from './signed-play-fixture.mjs'
import {history} from './play-history.mjs'
import {content,rpc} from './retention-fixture.mjs'
import {restartedWorker} from './restarted-worker.mjs'

const root=process.cwd(),base=resolve(process.argv[2]),accountId='undo-history'
const prior=await mkdtemp(join(tmpdir(),'play-prior-'))
const l=await lab({clock:Date.now,keepPersistence:true})
const {origin,directory,trust,signed}=l.app
try{
 let active,first,journal
 try{
  const fixture=await history(l,accountId)
  active=fixture.active
  await fixture.add(100)
  first=await fixture.p.list()
  assert.ok(first.nextRunCursor)
  journal=(await active.progress()).journal
  assert.deepEqual(l.app.outbound,[])
 }finally{await l.close()}
 await symlink(base,join(prior,'dist'))
 await symlink(join(root,'node_modules'),join(prior,'node_modules'))
 for(const cwd of [prior,root]){
  process.chdir(cwd)
  await restartedWorker(directory,origin,trust,async mf=>{
   const client={request:(path,{body,token,headers})=>mf.dispatchFetch(origin+path,{method:'POST',
    headers:{...headers,origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)})}
   const call=async(verb,args)=>content(await rpc(client,await signed(grants),'tools/call',
    {name:'buoy.playbook.'+verb,arguments:args}))
   const view=await call('list',{accountId})
   assert.deepEqual(view.runs,first.runs)
   assert.deepEqual(view.plays,[])
   if(cwd===prior)assert.equal(view.nextRunCursor,undefined)
   else{
    const last=await call('list',{accountId,runCursor:view.nextRunCursor})
    assert.deepEqual(last.runs.map(r=>r.runId),[active.runId])
    assert.equal(last.nextRunCursor,null)
   }
   const run=await call('progress',{accountId,runId:active.runId})
   assert.equal(run.status,'waiting')
   assert.deepEqual(run.journal,journal)
   assert.deepEqual(await call('enroll',active.input),active.result)
   const db=await mf.getD1Database('DB')
   assert.equal(await db.prepare('SELECT count(*) AS n FROM buoy_delegated_plays').first('n'),101)
   assert.equal(await db.prepare('SELECT count(*) AS n FROM buoy_tasks').first('n'),0)
  })
 }
}finally{
 process.chdir(root)
 await rm(prior,{recursive:true,force:true})
 await rm(directory,{recursive:true,force:true})
}
