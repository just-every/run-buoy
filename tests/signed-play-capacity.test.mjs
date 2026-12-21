import assert from 'node:assert/strict'
import test from 'node:test'
import {code,content} from './retention-fixture.mjs'
import {playConfig} from './play-fixture.mjs'
import {lab,task} from './signed-play-fixture.mjs'
import {privatePlay,publish,write} from './private-play-lab.mjs'

test('PLAY-001 50 enabled books across staff and signed writes, history, reactivation and races',async()=>{
 const l=await lab(),{api,app}=l
 try{
  const p=await privatePlay(l,'capacity')
  const config=enabled=>playConfig(l.owner,{enabled,steps:[task]})
  const save=(enabled,book)=>({id:book?.id,revision:book?.revision,config:config(enabled)})
  const post=body=>app.request('/api/buoy/playbooks',{method:'POST',cookie:app.cookie,body})
  const staff=async(enabled,book)=>api('/playbooks','POST',save(enabled,book))
  const books=async()=>(await api('/playbooks')).definitions
  const counts=async()=>app.db.prepare(`SELECT count(*) AS total,sum(enabled) AS active,
    (SELECT count(*) FROM buoy_playbook_versions) AS versions,
    (SELECT count(*) FROM buoy_audit WHERE action='playbook.published') AS publications FROM buoy_playbooks`).first()
  const history=[]
  for(let i=0;i<55;i++)history.push(await staff(false))
  const disabled=await p.ok(publish,await p.input({enabled:false}))
  const live=await p.ok(publish,await p.input())
  assert.deepEqual(await counts(),{total:57,active:1,versions:57,publications:57})
  const r=await p.enroll(live)
  await p.ok('advance',await r.next())
  const active=[]
  for(let i=0;i<48;i++)active.push(await staff(true))
  const race=await Promise.all([post(save(true,history[0])),post(save(true,history[1])),post(save(true))])
  assert.deepEqual(race.map(r=>r.status).sort(),[201,409,409])
  const total=race[2].status===201?106:105
  assert.deepEqual(await counts(),{total,active:50,versions:106,publications:106})
  assert.equal((await post(save(true,history[2]))).status,409)
  assert.equal((await post(save(true))).status,409)
  const activate=await p.input({},disabled)
  assert.equal(code(await p.call(publish,activate)),'native_conflict')
  assert.equal(code(await p.call(publish,await p.input())),'native_conflict')
  assert.deepEqual(await counts(),{total,active:50,versions:106,publications:106})
  const revised=await staff(true,active[0])
  assert.notEqual(revised.revision,active[0].revision)
  await staff(false)
  const updated=await p.ok(publish,await p.input({name:'Replacement'},live))
  assert.equal(updated.playbookId,live.playbookId)
  assert.equal((await r.progress()).next,null)
  assert.deepEqual(await counts(),{total:total+1,active:50,versions:109,publications:109})
  const freed=await staff(false,revised)
  const [signed,human]=await Promise.all([p.call(publish,write(activate)),post(save(true,freed))])
  assert.equal(Number(!code(signed))+Number(human.status===201),1)
  if(human.status===201)assert.equal(code(signed),'native_conflict')
  else{
   assert.equal(human.status,409)
   assert.equal(content(signed).playbookId,disabled.playbookId)
  }
  assert.deepEqual(await counts(),{total:total+1,active:50,versions:111,publications:111})
  const retained=await books()
  for(const old of history.slice(2))assert.deepEqual(retained.find(b=>b.id===old.id),old)
  const [run]=(await api('/playbooks')).runs
  assert.equal(run.version_id,live.versionId)
  assert.equal(run.events[1].result.taskId,(await api('/state')).tasks[0].id)
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})
