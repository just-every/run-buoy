import assert from 'node:assert/strict'
import {rm} from 'node:fs/promises'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {playConfig} from './play-fixture.mjs'
import {restartedWorker} from './restarted-worker.mjs'
import {beforeStep,afterStep} from './agent-door-journey.mjs'

const approvalPolicy={...autonomousPolicy(),rules:[{id:'hold',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]}
const name='buoy.task.create',key=()=>crypto.randomUUID()
const code=r=>r.error?.data?.code??r.result?._meta?.['com.runeditrun/error']?.code
function content(r,policy='autonomous'){
 assert.equal(code(r),undefined)
 assert.equal(r.result._meta['com.runeditrun/decision'].disposition,policy)
 return r.result.structuredContent
}

export async function privateTaskJourney(){
 let app=await pairedWorker({keepPersistence:true,clock:Date.now})
 const {api,call,refresh,origin,trust,directory,signed,consent,cookie}=app
 const owner=async(path,options={})=>(await app.request('/agents/api/'+path,{cookie,...options})).json()
 const state=()=>api('/state'),runs=async()=> (await api('/playbooks')).runs
 const inspect=async accountId=>content(await call('buoy.account.inspect',{accountId},'account.inspect task.create'))
 const accountId='dock-1',other='dock-10',dueDate=new Date().toISOString().slice(0,10),title='Review incident notes privately'
 const add=async id=>(await api('/accounts','POST',{id,name:id,renewalDate:dueDate,noticeDays:7,renewalEvidence:'Synthetic order',billing:null,
  support:{observedAt:dueDate,reference:'Synthetic incident',openTickets:2,urgentTickets:1}})).revision
 try{
  const accountRevision=await add(accountId),otherRevision=await add(other)
  const ownerId=(await state()).operator.id
  const base={accountId,accountRevision,title,dueDate,idempotency_key:key()}
  await refresh({...autonomousPolicy(),rules:[{id:'external',class:'external',do:'blocked'}]})
  assert.equal(code(await call(name,base)),'policy_unset')
  await refresh()
  const local=await api('/agent-tokens','POST',{label:'Original local defaults'})
  const attempt=token=>app.request('/mcp',{method:'POST',token,headers:{'MCP-Protocol-Version':'2025-11-25','Mcp-Method':'tools/call','Mcp-Name':name},
   body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:base}}})
  const denied=await attempt(local.token)
  assert.equal(denied.status,403)
  assert.equal((await denied.json()).error.data.code,'insufficient_scope')
  assert.ok((await app.request('/api/buoy/agent-tokens/'+local.id,{method:'DELETE',cookie})).ok)
  const unbound=await attempt(await signed('task.create','different-sponsor'))
  assert.equal(unbound.status,401,'The owner email alone cannot sponsor this task')
  const draft=content(await call('buoy.playbook.prepare',{accountId,payload:{title,dueDate},expected_revision:accountRevision,idempotency_key:key()}))
  assert.equal(draft.status,'prepared')
  assert.equal(code(await call(name,base,'playbook.prepare')),'insufficient_scope')
  const book=async steps=>api('/playbooks','POST',{config:playConfig(ownerId,{steps})})
  const enroll=async b=>api('/playbooks/'+b.id+'/enroll','POST',{accountId,operationKey:'enter'})
  const task={id:'follow',kind:'task',title,dueDays:0}
  const old=await enroll(await book([task]))
  const held=(await runs()).find(r=>r.id===old.id)
  assert.equal(held.status,'approval')
  assert.equal(code(await call(name,{...base,run:{id:held.id,revision:held.revision}})),'native_conflict')
  const prior=(await state()).proposals
  const published=await book([{id:'gate',kind:'approval',title:'Check evidence'},{...task,delegated:true}])
  const {id}=await enroll(published),run=async()=> (await runs()).find(r=>r.id===id)
  const gate=await run()
  assert.equal(gate.status,'approval')
  assert.deepEqual((await inspect(accountId)).delegatedTasks,[])
  assert.equal(code(await call(name,{...base,idempotency_key:key(),run:{id,revision:gate.revision}})),'native_conflict')
  await api('/playbook-runs/'+id+'/action','POST',{action:'approve',revision:gate.revision,reference:'Synthetic staff review'})
  const ready=await run(),view=await inspect(accountId)
  assert.deepEqual(view.delegatedTasks,[{title,dueDate,run:{id,revision:ready.revision}}])
  assert.equal(content(await call('buoy.account.inspect',{accountId})).delegatedTasks,undefined)
  const args={...base,...view.delegatedTasks[0],idempotency_key:key()}
  for(const change of [{title:'Different'},{dueDate:new Date(Date.parse(dueDate)+86400000).toISOString().slice(0,10)},{accountId:other,accountRevision:otherRevision},{run:{id,revision:'stale'}}]){
   assert.equal(code(await call(name,{...args,...change,idempotency_key:key()})),'native_conflict')
  }
  assert.equal(code(await call(name,{...args,accountRevision:'stale',idempotency_key:key()})),'revision_conflict')
  assert.equal((await state()).tasks.length,0)
  // A disabled version cannot be consumed despite a previously visible run.
  const disabled=await api('/playbooks','POST',{...published,config:{...published.config,enabled:false}})
  assert.equal(code(await call(name,{...args,idempotency_key:key()})),'native_conflict')
  await api('/playbooks','POST',{id:published.id,revision:disabled.revision,config:published.config})
  assert.equal((await state()).tasks.length,0)
  const receipt=content(await call(name,args))
  assert.deepEqual(receipt,{id:receipt.id,accountId,title,dueDate,ownerId,status:'open'})
  assert.deepEqual(content(await call(name,args)),receipt)
  assert.equal(code(await call(name,{...args,title:'Different'})),'idempotency_conflict')
  assert.equal((await enroll(published)).replayed,true)
  assert.equal((await run()).status,'completed')
  assert.equal((await run()).events.filter(e=>e.result.taskId===receipt.id).length,1)
  const result=await state()
  assert.deepEqual(result.proposals.filter(p=>!p.payload.delegatedTask),prior)
  assert.equal((await runs()).find(r=>r.id===old.id).proposalId,held.proposalId)
  assert.equal(result.tasks.length,1)
  assert.equal(result.tasks[0].id,receipt.id)
  const page=await app.request('/app/accounts/'+accountId,{cookie})
  assert.equal(page.status,200)
  const html=await page.text()
  assert.equal(html.split('id="task-'+receipt.id+'"').length-1,1)
  const source=result.proposals.find(p=>p.id===receipt.id)
  assert.ok(html.includes(source.preparedBy.split(':').slice(2).join(':')))
  assert.equal((await api('/accounts/'+accountId+'/plans')).tasks.find(t=>t.id===receipt.id).shareable,0)
  assert.equal((await app.request('/api/buoy/proposals/'+receipt.id+'/approve',{method:'POST',cookie,body:{}})).status,409)
  assert.ok(!content(await call('buoy.workspace.snapshot',{})).proposals.some(p=>p.id===receipt.id))
  assert.equal((await inspect(other)).tasks.length,0)
  assert.equal(code(await call(name,{...args,accountRevision:(await inspect(accountId)).revision,idempotency_key:key()})),'native_conflict',
   'A new call cannot repeat the consumed run step')
  assert.deepEqual(result.decisions,[])
  assert.ok(!(await api('/notifications')).items.some(n=>n.title===title))
  // The separate creation scope obeys a voluntary review rule.
  await refresh(heldPolicy())
  const direct={...base,accountId:other,accountRevision:otherRevision,idempotency_key:key()}
  const context={origin,cookie,phase:'held',step:{id:'private-task',tool:name},args:direct,
   request:(url,options)=>app.request(new URL(url).pathname+new URL(url).search,{cookie,method:options.method})}
  await beforeStep(context)
  await afterStep({...context,result:content(await call(name,direct),'review')})
  assert.equal((await owner('reviews')).reviews.filter(r=>r.tool===name&&r.state==='open').length,1)
  const pendingArgs={...base,accountId:'pending',accountRevision:await add('pending'),idempotency_key:key()}
  await refresh(approvalPolicy)
  const pending=await call(name,pendingArgs)
  assert.equal(code(pending),'approval_required')
  assert.equal((await state()).tasks.length,2)
  const [approval]=(await owner('approvals')).approvals
  const path='approvals/'+approval.id+'/approve',approve={method:'POST',body:{revision:approval.revision,summary_sha256:approval.summary_sha256}}
  assert.ok([401,403].includes((await app.request('/agents/api/'+path,{...approve,token:await signed('task.create'),cookie})).status))
  assert.equal((await owner(path,approve)).approval.state,'executed')
  assert.equal(content(await call(name,pendingArgs),'approval').accountId,'pending')
  assert.equal((await state()).tasks.length,3)
  const later={...base,accountId:'later',accountRevision:await add('later'),idempotency_key:key()}
  const waiting=await call(name,later)
  assert.equal(code(waiting),'approval_required')
  const saved=(await owner('approvals')).approvals.find(a=>a.id===waiting.result._meta['com.runeditrun/error'].approval.id)
  await refresh({...autonomousPolicy(),rules:[{id:'deny',class:'*',do:'blocked'}]})
  assert.equal(code(await call(name,args)),'policy_blocked')
  assert.equal(code(await call(name,{...later,idempotency_key:key()})),'policy_blocked')
  const refused=await owner('approvals/'+saved.id+'/approve',{method:'POST',body:{revision:saved.revision,summary_sha256:saved.summary_sha256}})
  assert.equal(refused.approval.state,'refused')
  assert.equal((await state()).tasks.length,3)
  await refresh(autonomousPolicy(),{paused:true})
  assert.equal(code(await call(name,args)),'agents_paused')
  await refresh()
  await api('/agents/settings','PUT',{disabled:true})
  assert.equal(code(await call(name,args)),'agents_paused')
  await api('/agents/settings','PUT',{disabled:false})
  assert.deepEqual(app.outbound,[])
  await app.close();app=null
  await restartedWorker(directory,origin,trust,async mf=>{
   const rpc=async(tool,input)=>(await mf.dispatchFetch(origin+'/mcp',{method:'POST',headers:{origin,
    authorization:'Bearer '+await signed(tool.slice(5)),'content-type':'application/json',
    'MCP-Protocol-Version':'2025-11-25','Mcp-Method':'tools/call','Mcp-Name':tool},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:tool,arguments:input}})})).json()
   assert.deepEqual(content(await rpc(name,args)),receipt)
   assert.deepEqual(content(await rpc('buoy.account.inspect',{accountId})).tasks,[result.tasks[0]])
   await refresh(autonomousPolicy(),{revoked:{agents:[],consents:[consent]}},mf)
   assert.equal(code(await rpc(name,args)),'unauthenticated')
  })
 }finally{await app?.close();await rm(directory,{recursive:true,force:true})}
 const stopped=await pairedWorker({clock:Date.now,initialPolicy:approvalPolicy})
 try{
  const {revision}=await stopped.api('/accounts','POST',{id:accountId,name:accountId,renewalDate:dueDate,noticeDays:7,renewalEvidence:'Synthetic order',billing:null,
   support:{observedAt:dueDate,reference:'Synthetic incident',openTickets:2,urgentTickets:1}})
  const args={accountId,accountRevision:revision,title,dueDate,idempotency_key:key()}
  assert.equal(code(await stopped.call(name,args)),'approval_required')
  const owner=async(path,options={})=>(await stopped.request('/agents/api/'+path,{cookie:stopped.cookie,...options})).json()
  const [pending]=(await owner('approvals')).approvals
  await stopped.stopBusiness()
  assert.equal(code(await stopped.call(name,args)),'unauthenticated')
  const decision=await owner('approvals/'+pending.id+'/approve',{method:'POST',body:{revision:pending.revision,summary_sha256:pending.summary_sha256}})
  assert.equal(decision.approval.state,'refused')
  assert.deepEqual((await stopped.api('/state')).tasks,[])
  assert.deepEqual(stopped.outbound,[])
 }finally{await stopped.close()}
}
