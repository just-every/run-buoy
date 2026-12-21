import assert from 'node:assert/strict'
import test from 'node:test'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {code,content,rpc} from './retention-fixture.mjs'
import {branch,draft,lab,task,wait} from './signed-play-fixture.mjs'
import {privatePlay,publish,scopes,write} from './private-play-lab.mjs'

const timed='publish_private_waits',permission='playbook.'+timed
const grants=scopes.replace('playbook.publish_private',permission)
const follow={...task,id:'follow',title:'Review next steps privately'}
const steps=[task,wait,follow]
const setup=(l,id)=>privatePlay(l,id,l.owner,(verb,args)=>l.call(verb,args,grants))

test('PLAY-001 distinct signed grants isolate publication, replacement, history and manual steps',async()=>{
 const l=await lab(),{app,api}=l
 try{
  const p=await setup(l,'followup'),{accountId}=p
  const input=await p.input({steps,reentryDays:7})
  assert.equal(code(await l.call(timed,input,scopes)),'insufficient_scope')
  assert.equal(code(await l.call(publish,input,scopes)),'invalid_arguments')
  assert.equal(code(await p.call(publish,await p.input())),'insufficient_scope')
  const book=content(await l.call(timed,input,permission))
  assert.deepEqual(await p.ok(timed,input),book)
  assert.equal(code(await l.call('list',{accountId},permission)),'insufficient_scope')
  assert.deepEqual((await api('/playbooks')).runs,[])
  const [choice]=(await p.list()).plays
  assert.equal(choice.reentryDays,7)
  assert.deepEqual(choice.steps[1],wait)
  assert.deepEqual(content(await l.call('list',{accountId},scopes)).plays,[])
  assert.equal(code(await l.call('enroll',write(choice.enroll),permission)),'insufficient_scope')
  assert.equal(code(await l.call('enroll',write(choice.enroll),scopes)),'native_conflict')
  assert.equal(code(await l.call(publish,await p.input({},book),scopes)),'native_conflict')
  const ordinary=content(await l.call(publish,await p.input(),scopes))
  assert.equal(code(await p.call(timed,await p.input({steps},ordinary))),'native_conflict')
  const r=await p.enroll(book),{runId}=r.result
  const firstArgs=await r.next()
  assert.equal(code(await l.call('advance',firstArgs,permission)),'insufficient_scope')
  assert.deepEqual((await api('/state')).tasks,[])
  const first=await p.ok('advance',firstArgs)
  assert.ok(first.taskId)
  assert.deepEqual(content(await l.call('list',{accountId},scopes)).runs,[])
  for(const [verb,args] of [['progress',{accountId,runId}],['enroll',r.args],['advance',firstArgs],['advance',await r.next()]]){
   assert.equal(code(await l.call(verb,args,scopes)),'resource_unavailable')
  }
  const start=await r.next()
  const started=await p.ok('advance',start)
  assert.deepEqual(started,{runId})
  const waiting=await r.progress()
  assert.equal(waiting.status,'waiting')
  assert.equal(Date.parse(waiting.dueAt),l.tick(0)+60000)
  l.tick(59999)
  assert.equal((await r.progress()).next,null)
  assert.equal(code(await p.call('advance',write({...start,runRevision:waiting.runRevision}))),'native_conflict')
  assert.deepEqual(await p.ok('advance',start),started)
  l.tick(1)
  await app.scheduled('0 * * * *',l.tick(0))
  const due=await r.progress()
  assert.equal(due.runRevision,waiting.runRevision)
  assert.equal(due.next.step,wait.id)
  assert.deepEqual(await p.ok('advance',write(due.next.args)),{runId})
  assert.deepEqual((await api('/state')).tasks.map(t=>t.id),[first.taskId])
  const last=await r.next()
  const second=await p.ok('advance',last)
  assert.ok(second.taskId)
  assert.deepEqual(await p.ok('advance',last),second)
  assert.equal(code(await p.call('advance',write(last))),'revision_conflict')
  const final=await r.progress()
  assert.equal(final.status,'completed')
  assert.equal(final.versionId,book.versionId)
  assert.deepEqual(final.journal.filter(e=>e.taskId).map(e=>e.taskId),[first.taskId,second.taskId])
  assert.deepEqual((await api('/state')).tasks.map(t=>t.id).sort(),[first.taskId,second.taskId].sort())
  assert.deepEqual((await p.list()).plays,[])
  assert.deepEqual((await api('/notifications')).items,[])
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})

test('PLAY-001 only positive elapsed durations directly between delegated tasks qualify',async()=>{
 const l=await lab()
 try{
  const p=await setup(l,'narrow'),input=await p.input({steps})
  const bad=[draft,branch,{kind:'approval',id:'gate',title:'Approve'},{...follow,delegated:false},
   ...['external','fields','playbook','webhook'].map(kind=>({kind,id:kind,title:'Other'}))]
  for(const sequence of [[wait,task,follow],[task,follow,wait],[task,wait,{...wait,id:'more'},follow],
   [task,follow,{...task,id:'extra'}],...bad.map(s=>[...steps,{...s,id:'other'}]),
   ...[{rules:branch.rules},{timeoutSeconds:10},{next:3},{channel:'email'},
    ...[0,-1,0.5,31536001,'60',null].map(seconds=>({seconds}))].map(extra=>[task,{...wait,...extra},follow])]){
   assert.equal(code(await p.call(timed,write({...input,config:{...input.config,steps:sequence}}))),'invalid_arguments')
  }
  for(const extra of [{trigger:{kind:'manual'}},{ownerId:l.owner},{agentAudience:{...p.agentAudience,sendStepId:task.id}}])
   assert.equal(code(await p.call(timed,write({...input,config:{...input.config,...extra}}))),'invalid_arguments')
  assert.deepEqual((await l.api('/playbooks')).definitions,[])
  assert.deepEqual(l.app.outbound,[])
 }finally{await l.close()}
})

test('PLAY-003 review binds duration, withdrawal blocks a held step, Stop and revocation survive waiting',async()=>{
 const l=await lab(),{app,api}=l
 try{
  const p=await setup(l,'withdraw'),input=await p.input({steps})
  await app.refresh(heldPolicy())
  const held=await l.approval(await p.call(timed,input))
  assert.match(held.approval.summary.items.join(' '),/60 seconds/)
  assert.deepEqual((await api('/playbooks')).definitions,[])
  assert.equal(await held.approve(),'executed')
  const book=content(await p.call(timed,input),'approval')
  await app.refresh()
  const r=await p.enroll(book)
  await p.ok('advance',await r.next())
  await p.ok('advance',await r.next())
  l.tick(60000)
  const due=await r.next(),stop=write((await r.progress()).stop)
  await app.refresh(heldPolicy())
  const pending=await l.approval(await p.call('advance',due))
  assert.match(pending.approval.summary.items.join(' '),/Finish wait of 60 seconds/)
  const {segmentId:id,segmentRevision:revision}=p.agentAudience
  await api('/segments','POST',{id,revision,name:'Withdrawn',mode:'static',accountIds:[],
   rules:{match:'all',conditions:[]},tier:null,stage:null,playbook:null})
  assert.equal(await pending.approve(),'refused')
  await app.refresh()
  assert.equal((await r.progress()).next,null)
  assert.equal(content(await l.call('stop',stop,'playbook.stop')).status,'exited')
  assert.equal(code(await p.call('advance',write(due))),'native_conflict')
  assert.equal((await api('/state')).tasks.length,1)
  const q=await setup(l,'erase'),request=await q.input({steps})
  await app.refresh({...autonomousPolicy(),rules:[{id:'all',class:'*',do:'review'}],reviewers:['sponsor']})
  const reviewed=content(await q.call(timed,request),'review')
  const reviews=async()=>(await (await app.request('/agents/api/reviews',{cookie:app.cookie})).json()).reviews
  const review=(await reviews()).find(row=>row.tool==='buoy.playbook.'+timed)
  assert.match(review.summary.items.join(' '),/60 seconds/)
  await app.refresh()
  const change=await q.input({steps,enabled:false},reviewed)
  await app.refresh(heldPolicy())
  const erase=await l.approval(await q.call(timed,change))
  await api('/accounts/erase','DELETE',{confirmation:'Lab erase'})
  assert.equal(await erase.approve(),'approval_expired')
  assert.equal((await reviews()).find(row=>row.id===review.id).summary.items,undefined)
  // A signed withdrawal is permanent, so it comes last: the consent can neither publish nor advance.
  await app.refresh(autonomousPolicy(),{revoked:{agents:[],consents:[app.consent]}})
  assert.equal(code(await p.call(timed,input)),'unauthenticated')
  assert.equal(code(await p.call('advance',due)),'unauthenticated')
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})

test('PLAY-003 assigned administrator cannot resume timed work after an account transfer back',async()=>{
 const l=await lab({mailSink:true}),{app,api}=l
 try{
  const admin={id:'wait-admin',email:'manager@example.test',role:'admin',name:'Sales manager',invite:1}
  await app.setTeam([admin])
  const cookie=await app.signIn(admin.email)
  const {operator}=await (await app.request('/api/buoy/state',{cookie})).json()
  const initial=[...app.outbound]
  const invoke=async(verb,args)=>rpc(app,await app.signed(grants,admin.id,{email:admin.email}),
   'tools/call',{name:'buoy.playbook.'+verb,arguments:args})
  const p=await privatePlay(l,'manager',operator.id,invoke)
  const input=await p.input({steps}),book=await p.ok(timed,input),r=await p.enroll(book)
  await p.ok('advance',await r.next())
  await p.ok('advance',await r.next())
  l.tick(60000)
  const next=await r.next()
  await api('/accounts/manager/owner','PUT',{ownerId:l.owner})
  assert.equal(code(await invoke('advance',next)),'resource_unavailable')
  assert.equal(code(await invoke(timed,input)),'resource_unavailable')
  await api('/accounts/manager/owner','PUT',{ownerId:operator.id})
  assert.equal((await r.progress()).next,null)
  assert.equal(code(await invoke(timed,await p.input({steps},book))),'native_conflict')
  assert.equal((await api('/state')).tasks.length,1)
  assert.deepEqual(app.outbound,initial)
 }finally{await l.close()}
})
