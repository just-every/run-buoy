import test from 'node:test'
import assert from 'node:assert/strict'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {code,fixture} from './retention-fixture.mjs'
import {permit} from './outreach-fixture.mjs'
import {mailAllowed} from './outreach-mail-fixture.mjs'
import {condition} from './play-fixture.mjs'
import {draft,lab,key,task,branch} from './signed-play-fixture.mjs'

test('PLAY-001 native usage evidence invalidates the old branch and skips a message after adoption',async()=>{
 const l=await lab(),{api,app,ok,call}=l
 try{
  const accountId='feature-recovery'
  const steps=[{...branch,rules:condition('adoption.current.eventCount','gte',1),next:2,otherwise:1},draft,task]
  const p=await l.setup(accountId,steps)
  await api('/accounts/'+accountId+'/classification','PUT',{tier:'scaled',stage:'adoption'})
  const source=await api('/usage/sources','POST',{name:'Lab product',kind:'native',reference:'Synthetic source'})
  const credential=await api('/usage/sources/'+source.id+'/credentials','POST',{label:'Synthetic intake',scope:['event']})
  const person=await api('/customer-people','POST',{kind:'user',name:'Lab user',accountIds:[accountId],source:'Synthetic roster'})
  const mapping={sourceId:source.id,userId:'lab-person',groupId:'lab-group',accountId,personId:person.id}
  const preview=await api('/usage/mappings/preview','POST',mapping)
  await api('/usage/mappings','POST',{...mapping,fingerprint:preview.fingerprint})
  const list=await p.list()
  assert.equal(list.context.tier,'scaled')
  assert.equal(list.stage,'adoption')
  const r=await p.enroll()
  const prior=await r.next()
  assert.equal((await r.progress()).next.matched,false)
  const observed=await app.dispatch(new Request(app.origin+'/api/buoy/usage/intake/'+source.id,{method:'POST',
   headers:{authorization:'Bearer '+credential.secret,'content-type':'application/json'},
   body:JSON.stringify({type:'event',event:'Lab report used',messageId:key(),userId:mapping.userId,groupId:mapping.groupId})}))
  assert.equal(observed.status,202)
  const changed=await r.progress()
  assert.equal(changed.context.events,1)
  assert.equal(changed.context.weeklyActive,1)
  assert.equal(changed.next.matched,true)
  assert.ok(['native_conflict','revision_conflict'].includes(code(await call('advance',prior))))
  await ok('advance',await r.next())
  assert.equal((await r.progress()).next.kind,'task')
  await ok('advance',await r.next())
  const native=await r.native()
  assert.equal(native.status,'completed')
  assert.equal(native.events[1].inputs['adoption.current.eventCount'],1)
  assert.equal(native.events[1].result.next,2)
  assert.deepEqual((await api('/state')).tasks.map(t=>t.title),[task.title])
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})

test('PLAY-003 exact audience, staff enrollment race, disabled version, refusal and receiver errors',async()=>{
 const l=await lab(),{api,app,ok,call,requests}=l
 try{
  const accountId='competing'
  const p=await l.setup(accountId,[task])
  const version=p.book
  const original=await p.list(),selection=original.plays[0].enroll
  const invalid=[{...version.config,trigger:{kind:'rule',rules:condition('id','eq',accountId)}},
   {...version.config,steps:[{...task,delegated:false}]},
   {...version.config,steps:[{id:'automatic',kind:'webhook',title:'Invalid',url:l.url}]},
   {...version.config,steps:[{id:'child',kind:'playbook',title:'Invalid',playbookId:version.id}]}]
  for(const config of invalid)assert.equal((await app.request('/api/buoy/playbooks',{method:'POST',cookie:app.cookie,body:{config}})).status,400)
  const [human,signed]=await Promise.all([
   app.request('/api/buoy/playbooks/'+version.id+'/enroll',{method:'POST',cookie:app.cookie,body:{accountId,operationKey:key()}}),
   call('enroll',{...selection,idempotency_key:key()})])
  assert.equal(Number(human.status===201)+Number(!code(signed)),1)
  const runs=(await api('/playbooks?accountId='+accountId)).runs
  assert.equal(runs.length,1)
  if(human.status===201)assert.equal(code(await call('progress',{accountId,runId:runs[0].id})),'resource_unavailable')
  else assert.equal(human.status,409)
  const segment=await l.setup('segment',[draft])
  const run=await segment.enroll(),send=await run.next()
  const audience=segment.book.config.agentAudience
  await api('/segments','POST',{id:audience.segmentId,revision:audience.segmentRevision,name:'Removed',
   mode:'static',accountIds:[],rules:{match:'all',conditions:[]},tier:null,stage:null,playbook:null})
  assert.equal((await run.progress()).next,null)
  assert.ok(['revision_conflict','native_conflict'].includes(code(await call('send',send))))
  const disabled=await l.setup('disabled',[draft]),frozen=await disabled.enroll()
  const input=await frozen.next()
  await api('/playbooks','POST',{id:disabled.book.id,revision:disabled.book.revision,config:{...disabled.book.config,enabled:false}})
  assert.equal(code(await call('send',input)),'native_conflict')
  assert.equal((await frozen.stop()).status,'exited')
  assert.deepEqual(requests,[])
  const failed=await l.setup('receiver',[draft])
  const day=new Date(l.tick(0)+30*86400000).toISOString().slice(0,10)
  await fixture(api).term('receiver',day,12000,{start:'2025-01-01'})
  const before=(await api('/renewals')).records
  const trial=await failed.enroll(),args=await trial.next()
  l.respond((_body,res)=>res.writeHead(307,{location:'https://unapproved.example.test'}).end())
  const result=await ok('send',args)
  assert.equal(result.status,'http-error')
  assert.equal((await trial.progress()).status,'exited')
  assert.equal((await l.reply(0,'cancelled')).status,204)
  assert.equal((await trial.progress()).handoff.response,'cancelled')
  assert.deepEqual((await api('/renewals')).records,before)
  assert.deepEqual((await api('/state')).decisions,[])
  // Advance beyond the native cooldown while still inside the entry rule.
  l.tick(30*86400000+1)
  await app.refresh(autonomousPolicy())
  const after=await failed.list()
  assert.equal(after.daysToRenewal,0)
  assert.deepEqual(after.plays,[])
  assert.deepEqual(app.outbound,[l.url])
 }finally{await l.close()}
})

test('EMAIL-002 old receiver bindings cannot deliver plays and receiver Stop suppresses both paths',async()=>{
 for(const legacyOnly of [true,false]){
  const l=await lab({legacyOnly,initialPolicy:mailAllowed()}),{api,app,requests}=l
  try{
   const id='suppression',p=await l.setup(id,[draft])
   await fixture(api).term(id,new Date(l.tick(0)+30*86400000).toISOString().slice(0,10),12000,{start:'2025-01-01'})
   const permission=await permit(api,id)
   const renew=()=>app.call('buoy.outreach.send',{...permission,idempotency_key:key()})
   const r=await p.enroll()
   if(legacyOnly){
    const progress=await r.progress()
    assert.equal(progress.reason,'receiver-unavailable')
    assert.equal(progress.next,null)
    assert.equal(requests.length,0)
    const accepted=await renew()
    assert.equal(code(accepted),undefined)
    assert.equal(accepted.result.isError,false)
    assert.equal(accepted.result._meta['com.runeditrun/untrusted'],undefined)
    assert.deepEqual(JSON.parse(accepted.result.content[0].text),accepted.result.structuredContent)
    assert.equal(accepted.result.structuredContent.status,'accepted')
    assert.equal(accepted.result._meta['com.runeditrun/decision'].disposition,'autonomous')
    assert.equal(accepted.result.structuredContent.deliveryId,requests[0].body.deliveryId)
    assert.equal(requests[0].body.renewalId,permission.renewalId)
    assert.equal((await l.reply(0,'stop')).status,204)
    assert.equal((await r.progress()).reason,'ineligible')
   }else{
    assert.equal((await l.ok('send',await r.next())).status,'accepted')
    assert.equal(requests[0].body.runId,r.runId)
    assert.equal((await l.reply(0,'stop')).status,204)
    assert.equal(code(await renew()),'native_conflict')
   }
   assert.deepEqual(app.outbound,[l.url])
  }finally{await l.close()}
 }
})
