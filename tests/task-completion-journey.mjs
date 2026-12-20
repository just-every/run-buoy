import assert from 'node:assert/strict'
import {rm} from 'node:fs/promises'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {beforeStep,afterStep} from './agent-door-journey.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {restartedWorker} from './restarted-worker.mjs'
import {account,code,complete,content,create,dueDate,finish,inspect,key,open,rpc,title} from './task-fixture.mjs'

export async function taskCompletionJourney(){
 let app=await pairedWorker({clock:Date.now,keepPersistence:true})
 const {api,call,refresh,cookie,origin,directory,trust,signed,consent}=app
 const accountId='dock-1',other='dock-10'
 const state=()=>api('/state')
 try{
  const first=await api('/accounts','POST',account(accountId))
  const day=offset=>new Date(Date.parse(dueDate)+offset*86400000).toISOString().slice(0,10)
  await api('/accounts/'+accountId+'/contract','POST',{revision:first.revision,contract:{
   currency:'USD',contractStart:day(-30),contractEnd:day(7),lines:[{product:'Seats',quantity:1,amountMinor:120000,frequency:'annual',entitlements:'One'}],
   source:{reference:'Synthetic term',confirmedOn:dueDate}}})
  const neighbour=await open(app,await api('/accounts','POST',account(other)))
  const proposal=await api('/proposals','POST',{accountId,kind:'playbook',payload:{title,dueDate}})
  await api('/proposals/'+proposal.id+'/approve','POST',{})
  const [human]=(await state()).tasks.filter(t=>t.accountId===accountId)
  const own=await open(app,await inspect(app,accountId))
  const view=await inspect(app,accountId),args=finish(view,own.id)
  assert.equal(view.arrMinor,120000)
  assert.deepEqual(view.renewals.map(r=>r.outcome),[null])
  assert.deepEqual(view.completableTaskIds,[own.id])
  assert.equal(view.delegatedTasks,undefined)
  assert.equal(content(await call('buoy.account.inspect',{accountId},'account.inspect task.create')).completableTaskIds,undefined)
  const before=await state()
  const attempt=async token=>(await app.request('/mcp',rpc(complete,args,token))).json()
  for(const scope of ['account.inspect','task.create','account.inspect task.create','onboarding.complete']){
   assert.equal(code(await call(complete,args,scope)),'insufficient_scope')
  }
  assert.equal(code(await call(create,{accountId,accountRevision:view.revision,title,dueDate,idempotency_key:key()},'task.complete')),'insufficient_scope')
  const local=await api('/agent-tokens','POST',{label:'Local preparation only'})
  assert.equal(code(await attempt(local.token)),'insufficient_scope')
  await api('/agent-tokens/'+local.id,'DELETE')
  // Same display name, distinct signed actor. Neither labels nor a known ID grant completion.
  for(const claims of [{act:{sub:'fixture-reader:other',name:'Agent door conformance'}},{client_id:'other-client'}]){
   assert.equal(code(await attempt(await signed('task.complete',undefined,claims))),'native_conflict')
  }
  for(const taskId of [human.id,human.proposalId,neighbour.id,own.id+'0',' '+own.id]){
   assert.equal(code(await call(complete,{...args,taskId,idempotency_key:key()})),'native_conflict')
  }
  assert.equal(code(await call(complete,finish(await inspect(app,other),own.id))),'native_conflict')
  assert.equal(code(await call(complete,{...args,accountRevision:first.revision})),'revision_conflict')
  assert.equal(code(await call(complete,{...args,idempotency_key:undefined})),'idempotency_key_required')
  for(const invalid of [{outcome:' '},{evidence:''},{evidence:'  '},{outcome:'x'.repeat(501)},{evidence:undefined}]){
   assert.equal(code(await call(complete,{...args,...invalid,idempotency_key:key()})),'invalid_arguments')
  }
  const refused=await state()
  for(const field of ['tasks','proposals','decisions','accounts'])assert.deepEqual(refused[field],before[field])
  const context={origin,cookie,phase:'autonomous',step:{id:'private-task-completion',tool:complete},
   request:(url,options)=>app.request(new URL(url).pathname+new URL(url).search,{cookie,method:options.method})}
  await beforeStep(context)
  const attempts=[args,{...args,outcome:'Independent check',evidence:'Internal note E-13',idempotency_key:key()}]
  const replies=await Promise.all(attempts.map(input=>call(complete,input)))
  assert.equal(replies.filter(r=>!code(r)).length,1)
  const winner=replies.findIndex(r=>!code(r)),input=attempts[winner],receipt=content(replies[winner])
  assert.ok(['native_conflict','revision_conflict'].includes(code(replies[1-winner])),code(replies[1-winner]))
  await afterStep({...context,args:input,result:receipt})
  const after=await inspect(app,accountId)
  assert.deepEqual(after.completableTaskIds,[])
  assert.deepEqual([after.arrMinor,after.renewals,after.decisions,after.health],[view.arrMinor,view.renewals,view.decisions,view.health])
  assert.equal(code(await call(complete,finish(after,own.id))),'native_conflict')
  assert.equal(code(await call(complete,input,'task.create')),'insufficient_scope')
  assert.deepEqual(content(await call(complete,input)),receipt)
  for(const change of [{evidence:'Overwrite'},{taskId:neighbour.id},{accountRevision:after.revision}]){
   assert.equal(code(await call(complete,{...input,...change})),'idempotency_conflict')
  }
  assert.equal((await api('/audit?action=playbook.completed')).entries.length,1)
  const audit=await (await app.request('/agents/api/audit',{cookie})).json()
  assert.equal(audit.differs_from_policy,0)
  const executions=audit.rows.filter(row=>row.tool===complete&&row.outcome==='done')
  assert.equal(executions.length,1)
  assert.deepEqual(executions[0].resource,{kind:'task',id:own.id})
  assert.ok(audit.rows.some(row=>row.tool===complete&&row.outcome==='replayed'&&row.replay_of===executions[0].id))
  assert.equal((await app.request('/api/buoy/tasks/'+own.id+'/complete',{cookie,method:'POST',body:args})).status,409)
  assert.deepEqual(await inspect(app,accountId),after)
  await refresh(heldPolicy())
  assert.equal(code(await call(complete,input)),'review_required')
  await refresh()
  await api('/agents/settings','PUT',{disabled:true})
  assert.equal(code(await call(complete,input)),'agents_paused')
  await api('/agents/settings','PUT',{disabled:false})
  // Destroy access to the first source. No saved result may resurrect it.
  await api('/accounts/'+accountId,'DELETE',{confirmation:accountId})
  assert.equal(code(await call(complete,input)),'resource_unavailable')
  assert.ok(!(await state()).tasks.some(t=>t.accountId===accountId))

  // Discard the HTTP response unread, then recover from an independent Worker.
  const lost=finish(await inspect(app,other),neighbour.id)
  const response=await app.request('/mcp',rpc(complete,lost,await signed('task.complete')))
  await response.body.cancel()
  const retained=await inspect(app,other),[task]=retained.tasks
  assert.ok(task.completedAt)
  assert.deepEqual(app.outbound,[])
  await app.close();app=null
  await restartedWorker(directory,origin,trust,async mf=>{
   const retry=async(name,args)=>{
    const {token,method,headers,body}=rpc(name,args,await signed(name.slice(5)))
    return (await mf.dispatchFetch(origin+'/mcp',{method,headers:{origin,...headers,authorization:'Bearer '+token,
     'content-type':'application/json'},body:JSON.stringify(body)})).json()
   }
   assert.deepEqual(content(await retry(complete,lost)),{id:task.id,accountId:other,status:'completed',completedAt:task.completedAt})
   assert.equal(code(await retry(complete,{...lost,outcome:'Changed'})),'idempotency_conflict')
   const read=content(await retry('buoy.account.inspect',{accountId:other}))
   assert.equal(read.revision,retained.revision)
   assert.deepEqual(read.tasks,[task])
   await refresh(autonomousPolicy(),{revoked:{agents:[],consents:[consent]}},mf)
   assert.equal(code(await retry(complete,lost)),'unauthenticated')
  })
 }finally{await app?.close();await rm(directory,{recursive:true,force:true})}
}
