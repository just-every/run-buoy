import assert from 'node:assert/strict'
import test from 'node:test'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {code,content,rpc} from './retention-fixture.mjs'
import {draft,grants,key,lab,task,wait} from './signed-play-fixture.mjs'
import {privatePlay,publish,scopes,write} from './private-play-lab.mjs'

const staffPost=(app,path,body)=>app.request('/api/buoy'+path,{method:'POST',cookie:app.cookie,body})

test('PLAY-001 explicit private publication, revision, enrollment and private task receipts',async()=>{
 const l=await lab(),{app,api}=l
 try{
  const p=await privatePlay(l,'private'),{accountId}=p
  const input=await p.input()
  assert.equal(code(await l.call(publish,input,grants)),'insufficient_scope')
  const token=(await api('/agent-tokens','POST',{label:'Local preparation'})).token
  assert.equal(code(await rpc(app,token,'tools/call',{name:'buoy.playbook.'+publish,arguments:input})),'insufficient_scope')
  const before=await api('/state'),renewals=await api('/renewals')
  const only='playbook.publish_private'
  const first=content(await l.call(publish,input,only))
  assert.equal(code(await l.call('list',{accountId},only)),'insufficient_scope')
  assert.deepEqual(await p.ok(publish,input),first)
  assert.equal(code(await p.call(publish,{...input,config:{...p.config,enabled:false}})),'idempotency_conflict')
  assert.equal(code(await l.call(publish,input,scopes,{consent:key()})),'native_authority_refused')
  assert.deepEqual((await l.ok('list',{accountId})).plays,[])
  const stale=(await p.list()).plays[0].enroll
  assert.equal(code(await l.call('enroll',write(stale))),'native_conflict')
  assert.equal(code(await l.call('enroll',write(stale),only)),'insufficient_scope')
  const second=await p.ok(publish,await p.input({name:'Second version'},first))
  assert.equal(second.playbookId,first.playbookId)
  assert.notEqual(second.versionId,first.versionId)
  assert.equal(code(await p.call('enroll',write(stale))),'native_conflict')
  assert.equal(code(await p.call(publish,await p.input({},first))),'native_conflict')
  assert.equal((await staffPost(app,'/playbooks/'+first.playbookId+'/enroll',{accountId,operationKey:key()})).status,409)
  const page=await app.request('/app/accounts/'+accountId,{cookie:app.cookie})
  assert.equal(page.status,200)
  const html=await page.text()
  assert.ok(html.includes('playbook-definition-'+first.playbookId))
  assert.ok(html.includes('playbook-edit-'+first.playbookId))
  assert.ok(!html.includes('playbook-enroll-'+first.playbookId))
  await app.scheduled()
  assert.deepEqual((await api('/playbooks')).runs,[])
  const r=await p.enroll(second)
  assert.deepEqual(await p.ok('enroll',r.args),r.result)
  const args=await r.next()
  assert.deepEqual((await l.ok('list',{accountId})).runs,[])
  assert.equal(code(await l.call('progress',{accountId,runId:r.result.runId})),'resource_unavailable')
  assert.equal(code(await l.call('enroll',r.args)),'resource_unavailable')
  assert.equal(code(await l.call('advance',args)),'resource_unavailable')
  const ordinary=await app.call('buoy.task.create',write({accountId,accountRevision:args.accountRevision,
   run:{id:args.runId,revision:args.runRevision},title:task.title,dueDate:(await r.progress()).next.dueDate}))
  assert.equal(code(ordinary),'native_conflict')
  assert.equal(code(await l.call('send',args,grants+' playbook.publish_private')),'native_conflict')
  await app.scheduled()
  assert.deepEqual((await api('/state')).tasks,before.tasks)
  const created=await p.ok('advance',args)
  assert.deepEqual(await p.ok('advance',args),created)
  assert.equal(code(await l.call('advance',args)),'resource_unavailable')
  assert.equal(code(await p.call('advance',write(args))),'revision_conflict')
  const final=await p.ok('advance',await r.next())
  assert.equal((await r.progress()).status,'completed')
  assert.deepEqual((await p.list()).plays,[],'Re-entry remains blocked')
  const state=await api('/state')
  assert.deepEqual(state.tasks.map(t=>t.id).sort(),[created.taskId,final.taskId].sort())
  assert.ok(state.tasks.every(t=>t.ownerId===l.owner&&t.createdBy.includes('fixture-reader')))
  assert.ok(state.proposals.every(t=>t.payload.delegatedTask&&t.payload.playRun===r.result.runId))
  assert.deepEqual(state.notifications,[])
  assert.deepEqual((await api('/notifications')).items,[])
  assert.deepEqual(state.decisions,before.decisions)
  assert.deepEqual((await api('/renewals')).records,renewals.records)
  const audit=(await api('/audit?action=playbook.published')).entries
  assert.equal(audit.length,2)
  assert.ok(audit.every(a=>a.subject===first.playbookId&&a.actor==='agent:fixture-reader for person:'+l.owner))
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})

test('PLAY-001 mixed, automatic, commercial and foreign publications cannot borrow a private grant',async()=>{
 const l=await lab(),{app,api}=l
 try{
  const p=await privatePlay(l,'narrow')
  const {book}=await l.setup('ordinary',[task,wait])
  const input=await p.input()
  const effects=[draft,wait,{...task,id:'ordinary',delegated:false},
   ...['branch','approval','external','fields','playbook','webhook'].map(kind=>({kind,id:kind,title:'Outside scope'}))]
  for(const extra of [...effects.map(step=>({steps:[task,step]})),{steps:[]},{steps:[{...task,values:{amount:1}}]},
   {trigger:{kind:'segment',segmentId:p.agentAudience.segmentId}},{ownerId:l.owner},{discount:1},
   {agentAudience:{...p.agentAudience,sendStepId:task.id}}]){
   assert.equal(code(await p.call(publish,write({...input,config:{...p.config,...extra}}))),'invalid_arguments')
  }
  assert.equal(code(await p.call(publish,write({...input,accountRevision:key()}))),'revision_conflict')
  assert.equal(code(await p.call(publish,await p.input({agentAudience:book.config.agentAudience}))),'native_conflict')
  assert.equal(code(await p.call(publish,write({...input,replace:{playbookId:book.id,versionId:book.revision}}))),'native_conflict')
  const first=await p.ok(publish,input)
  for(const claims of [{act:{sub:'other',name:'Other'}},{consent:key()},{client_id:'other'}]){
   assert.deepEqual(content(await l.call('list',{accountId:p.accountId},scopes,claims)).plays,[])
   assert.equal(code(await l.call(publish,await p.input({},first),scopes,claims)),'native_conflict')
  }
  const r=await p.enroll(first),old=await r.next()
  const disabled=await p.ok(publish,await p.input({enabled:false},first))
  assert.equal((await r.progress()).next,null)
  const enabled=await p.ok(publish,await p.input({},disabled))
  assert.equal(code(await p.call('advance',old)),'native_conflict','Reactivation never repins the run')
  assert.equal(content(await l.call('stop',write((await r.progress()).stop),'playbook.stop')).status,'exited')
  assert.equal((await r.progress()).status,'exited')
  const person=await api('/playbooks','POST',{id:enabled.playbookId,revision:enabled.versionId,config:{...book.config,enabled:false}})
  assert.equal(code(await p.call(publish,write({...input,replace:{playbookId:person.id,versionId:person.revision}}))),'native_conflict')
  assert.equal((await api('/playbooks')).definitions.length,2)
  assert.deepEqual((await api('/state')).tasks,[])
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})

test('PLAY-003 publication honors review, approval, withdrawal and erasure',async()=>{
 const l=await lab(),{api,app}=l
 try{
  const p=await privatePlay(l,'approve'),input=await p.input()
  const policy=action=>({...autonomousPolicy(),rules:[{id:'all',class:'*',do:action}],reviewers:['sponsor']})
  await app.refresh(policy('blocked'))
  assert.equal(code(await p.call(publish,input)),'policy_blocked')
  await app.refresh(heldPolicy())
  const held=await l.approval(await p.call(publish,input))
  assert.deepEqual((await api('/playbooks')).definitions,[])
  for(const step of p.config.steps)assert.ok(held.approval.summary.items.some(s=>s.includes(step.title)))
  const {id:approvalId,revision:heldRevision,summary_sha256}=held.approval
  for(const stale of [{revision:heldRevision+1,summary_sha256},{revision:heldRevision,summary_sha256:'0'.repeat(64)}]){
   const response=await app.request('/agents/api/approvals/'+approvalId+'/approve',{cookie:app.cookie,method:'POST',body:stale})
   assert.equal(response.status,409)
   assert.equal((await response.json()).code,stale.revision===heldRevision?'approval_summary_mismatch':'revision_conflict')
   assert.deepEqual((await api('/playbooks')).definitions,[])
  }
  assert.equal(await held.approve(),'executed')
  const book=content(await p.call(publish,input),'approval')
  await app.refresh()
  const r=await p.enroll(book),next=await r.next(),update=await p.input({},book)
  await app.refresh(heldPolicy())
  const pending=await l.approval(await p.call(publish,update))
  const step=await l.approval(await p.call('advance',next))
  const {segmentId:id,segmentRevision:revision}=p.agentAudience
  await api('/segments','POST',{id,revision,name:'Withdrawn',mode:'static',accountIds:[],
   rules:{match:'all',conditions:[]},tier:null,stage:null,playbook:null})
  assert.equal(await pending.approve(),'refused')
  assert.equal(await step.approve(),'refused')
  await app.refresh()
  assert.equal((await r.progress()).next,null)
  assert.equal(code(await p.call('advance',write(next))),'native_conflict')
  const q=await privatePlay(l,'erase'),request=await q.input()
  await app.refresh(policy('review'))
  const reviewed=content(await q.call(publish,request),'review')
  const reviews=async()=>(await (await app.request('/agents/api/reviews',{cookie:app.cookie})).json()).reviews
  const review=(await reviews()).find(row=>row.tool==='buoy.playbook.publish_private')
  assert.equal(review.state,'open')
  assert.ok(review.summary.items.some(s=>s.includes(task.title)))
  await app.refresh()
  const change=await q.input({},reviewed)
  await app.refresh(heldPolicy())
  const erase=await l.approval(await q.call(publish,change))
  await api('/accounts/erase','DELETE',{confirmation:'Lab erase'})
  assert.equal(await erase.approve(),'approval_expired')
  assert.equal((await reviews()).find(row=>row.id===review.id).summary.items,undefined)
  assert.equal((await api('/playbooks')).definitions.find(d=>d.id===reviewed.playbookId).config.enabled,false)
  assert.equal(code(await q.call(publish,request)),'resource_unavailable')
  assert.deepEqual((await api('/state')).tasks,[])
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})

test('PLAY-001 assigned administrator loses private publication and execution on handover or demotion',async()=>{
 const l=await lab({mailSink:true}),{api,app}=l
 try{
  const admin={id:'private-admin',email:'lead@example.test',role:'admin',name:'Play lead',invite:1}
  await app.setTeam([admin])
  const cookie=await app.signIn(admin.email)
  const operator=(await (await app.request('/api/buoy/state',{cookie})).json()).operator
  const initial=[...app.outbound]
  const token=await app.signed(scopes,admin.id,{email:admin.email,act:{sub:'private-helper',name:'Lab helper'}})
  const invoke=(verb,args)=>rpc(app,token,'tools/call',{name:'buoy.playbook.'+verb,arguments:args})
  const p=await privatePlay(l,'handover',operator.id,invoke),input=await p.input()
  const book=await p.ok(publish,input),r=await p.enroll(book),next=await r.next()
  await api('/accounts/handover/owner','PUT',{ownerId:l.owner})
  assert.equal(code(await invoke(publish,input)),'resource_unavailable')
  assert.equal(code(await invoke('advance',next)),'resource_unavailable')
  await api('/accounts/handover/owner','PUT',{ownerId:operator.id})
  assert.equal((await r.progress()).next,null)
  assert.equal(code(await invoke(publish,await p.input({},book))),'native_conflict')
  const q=await privatePlay(l,'demote',operator.id,invoke),fresh=await q.input()
  const other=await q.enroll(await q.ok(publish,fresh)),current=await other.next()
  await app.setTeam([{...admin,role:'member'}])
  assert.equal(code(await invoke(publish,fresh)),'insufficient_scope')
  assert.equal(code(await invoke('advance',current)),'insufficient_scope')
  for(const run of (await api('/playbooks')).runs)
   assert.equal((await api('/playbook-runs/'+run.id+'/action','POST',{action:'stop',revision:run.revision})).status,'exited')
  assert.deepEqual((await api('/state')).tasks,[])
  assert.deepEqual(app.outbound,initial)
 }finally{await l.close()}
})

test('PLAY-003 revocation, Pause and Business Stop halt execution while staff can stop the run',async()=>{
 const l=await lab(),{app,api}=l
 try{
  const p=await privatePlay(l,'withdraw'),input=await p.input(),book=await p.ok(publish,input)
  const r=await p.enroll(book),step=await r.next(),change=await p.input({},book)
  const refused=async expected=>{
   assert.equal(code(await p.call(publish,input)),expected)
   assert.equal(code(await p.call(publish,change)),expected)
   assert.equal(code(await p.call('advance',step)),expected)
  }
  await api('/agents/settings','PUT',{disabled:true})
  await refused('agents_paused')
  await api('/agents/settings','PUT',{disabled:false})
  await app.refresh(autonomousPolicy(),{paused:true})
  await refused('agents_paused')
  await app.refresh()
  // Keep an independent grant live to distinguish Stop from permanent consent withdrawal.
  const consent=key(),other=await privatePlay(l,'independent',l.owner,(verb,args)=>l.call(verb,args,scopes,{consent}))
  const otherInput=await other.input(),otherBook=await other.ok(publish,otherInput)
  const otherRun=await other.enroll(otherBook),otherStep=await otherRun.next(),otherChange=await other.input({},otherBook)
  await app.refresh(autonomousPolicy(),{revoked:{agents:[],consents:[app.consent]}})
  await refused('unauthenticated')
  assert.equal((await otherRun.progress()).status,'running')
  await app.stopBusiness()
  for(const [verb,args] of [[publish,otherInput],[publish,otherChange],['advance',otherStep]])
   assert.equal(code(await other.call(verb,args)),'unauthenticated')
  await app.scheduled()
  const native=await api('/playbooks')
  for(const [version,run,current] of [[book,r,step],[otherBook,otherRun,otherStep]]){
   assert.equal(native.definitions.find(b=>b.id===version.playbookId).revision,version.versionId)
   assert.equal(native.runs.find(n=>n.id===run.result.runId).revision,current.runRevision)
  }
  assert.equal((await api('/playbook-runs/'+r.result.runId+'/action','POST',{action:'stop',revision:step.runRevision})).status,'exited')
  assert.deepEqual((await api('/state')).tasks,[])
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})

test('PLAY-001 a larger segment never expands a private version to a second assigned account',async()=>{
 const l=await lab(),{api,app}=l
 try{
  const first=await privatePlay(l,'chosen'),other=await privatePlay(l,'same-segment')
  const {id}=await api('/segments','POST',{name:'Both assigned accounts',mode:'static',
   accountIds:[first.accountId,other.accountId],rules:{match:'all',conditions:[]},tier:null,stage:null,playbook:null})
  const segment=(await api('/segments')).segments.find(row=>row.id===id)
  assert.equal(segment.members.length,2)
  const agentAudience={segmentId:id,segmentRevision:segment.revision}
  const input=await first.input({agentAudience})
  const book=await first.ok(publish,input)
  const [choice]=(await first.list()).plays
  assert.equal(choice.enroll.versionId,book.versionId)
  const second=await other.list()
  assert.deepEqual(second.plays,[])
  assert.equal(code(await other.call('enroll',write({...choice.enroll,accountId:other.accountId,
   accountRevision:second.accountRevision}))),'native_conflict')
  assert.equal(code(await other.call(publish,await other.input({agentAudience},book))),'native_conflict')
  await app.scheduled()
  assert.deepEqual((await api('/playbooks')).runs,[])
  assert.deepEqual((await api('/state')).tasks,[])
  assert.deepEqual(app.outbound,[])
 }finally{await l.close()}
})
