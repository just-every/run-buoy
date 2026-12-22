import assert from 'node:assert/strict'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {code,content,key,rpc,inspect,open} from './task-fixture.mjs'
import {agenda,asAgent,complete,day,enroll,enrollment,lab,ownerDecision,prepare} from './experiment-lab.mjs'

const hold={...autonomousPolicy(),rules:[{id:'ask',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]}
const one={...autonomousPolicy(),rules:[{id:'stop',class:'*',do:'blocked'},{id:'one',class:'standard',max:1,do:'autonomous'}]}
const otherAgent={act:{sub:'other-lab',name:'Agent door conformance'}}
const impostors=[otherAgent,{client_id:'other-client'},{consent:key()}]
async function held(app,tool,args){
 const response=await app.call(tool,args)
 assert.equal(code(response),'approval_required')
 return ownerDecision(app,response,tool)
}

async function admission(app,l){
 const {api,call,refresh}=app
 const first=await l.draft(),args=enrollment(first)
 const unchanged=async()=>{
  assert.equal((await api('/experiments/'+first.id)).status,'proposed')
  assert.equal((await api('/state')).tasks.length,0)
  assert.deepEqual((await api('/playbooks')).runs,[])
 }
 for(const scope of ['experiment.prepare experiment.report','task.create task.complete','experiment.complete'])
  assert.equal(code(await call(enroll,args,scope)),'insufficient_scope')
 const local=await api('/agent-tokens','POST',{label:'Lab planner',scopes:['experiment.prepare','experiment.report']})
 const bearer=async(name,args)=>(await app.request('/mcp',rpc(name,args,local.token))).json()
 assert.equal(code(await bearer(enroll,args)),'insufficient_scope')
 const localDraft=content(await bearer(prepare,l.input()))
 assert.equal(code(await call(enroll,enrollment(localDraft))),'native_conflict')
 for(const claims of impostors)assert.equal(code(await asAgent(app,enroll,args,claims)),'native_conflict')
 assert.equal(code(await call(enroll,{...args,revision:key()})),'native_conflict')
 assert.equal(code(await call(enroll,{...args,idempotency_key:undefined})),'idempotency_key_required')
 await refresh(one)
 const capped=await call(enroll,args)
 assert.equal(code(capped),'policy_blocked')
 // A refused agent call sees only class, rule and disposition. The owner audit keeps the counted measure.
 const blocked=capped.result._meta['com.runeditrun/decision']
 assert.deepEqual(blocked.classes[0].facts,{})
 const audit=await (await app.request('/agents/api/audit',{cookie:app.cookie})).json()
 assert.equal(audit.rows.find(r=>r.id===blocked.id).classes[0].facts.measure,2)
 await refresh(autonomousPolicy(),{paused:true})
 assert.equal(code(await call(enroll,args)),'agents_paused')
 await refresh(hold)
 // The yes is decided under the policy in force when it is given: this one now forbids the enrollment.
 const changed=await held(app,enroll,enrollment(first))
 await refresh(one)
 assert.equal(await changed(),'refused')
 await unchanged()
 const comparison=first.assignments.find(a=>a.cohort==='comparison')
 await refresh(hold)
 const stale=await held(app,enroll,enrollment(first))
 // Same currency and minor units, different source on a holdout.
 await l.contract(comparison.accountId,comparison.baseline.revision,'Revised term')
 assert.equal(await stale(),'refused')
 await refresh()
 assert.equal(code(await call(enroll,enrollment(first))),'native_conflict')
 await unchanged()
 const second=await l.draft(),segment=(await api('/segments')).segments.find(s=>s.id===l.segmentId)
 await api('/segments','POST',{...l.segment,id:l.segmentId,revision:segment.revision,name:'Changed cohort'})
 assert.equal(code(await call(enroll,enrollment(second))),'native_conflict')
 await unchanged()
 // A separate private task is never an experiment task, even for its creator.
 const unrelated=await open(app,await inspect(app,l.ids[0]))
 const draft=await l.draft(),start=enrollment(draft)
 await refresh(hold)
 const approve=await held(app,enroll,start)
 assert.equal((await api('/state')).tasks.length,1)
 assert.equal(await approve(),'executed')
 const receipt=content(await call(enroll,start),'approval')
 await refresh()
 const [task,other]=receipt.tasks,work=agenda(draft,task)
 assert.equal(code(await bearer(complete,work)),'insufficient_scope')
 for(const claims of impostors)assert.equal(code(await asAgent(app,complete,work,claims)),'native_conflict')
 const holdout=draft.assignments.find(a=>a.cohort==='comparison')
 for(const changed of [{id:first.id},{revision:key()},{taskId:other.id},{taskId:unrelated.id},{accountRevision:key()},
  {accountId:holdout.accountId,accountRevision:holdout.baseline.revision}]){
  assert.equal(code(await call(complete,{...work,...changed,idempotency_key:key()})),'native_conflict')
 }
 for(const changed of [{evidence:' '},{outcome:''},{outcome:undefined}])
  assert.equal(code(await call(complete,{...work,...changed,idempotency_key:key()})),'invalid_arguments')
 await api('/agents/settings','PUT',{disabled:true})
 assert.equal(code(await call(complete,work)),'agents_paused')
 await api('/agents/settings','PUT',{disabled:false})
 await refresh(hold)
 const staleWork=await held(app,complete,work)
 await api('/tasks/'+task.id+'/complete','POST',{outcome:'Staff agenda prepared',evidence:'Staff note'})
 assert.equal(await staleWork(),'refused')
 await refresh()
 assert.equal((await api('/state')).tasks.find(t=>t.id===task.id).evidence,'Staff note')
 assert.equal(code(await call(complete,agenda(draft,other))),'native_conflict')
 const original=l.input(),fresh=content(await call(prepare,original)),current=enrollment(fresh)
 const active=content(await call(enroll,current)),done=agenda(fresh,active.tasks[0])
 await refresh(one)
 content(await call(complete,done))
 await refresh()
 const pending=await l.draft()
 const erased=fresh.assignments.find(a=>a.cohort==='comparison').accountId
 await api('/accounts/'+erased,'DELETE',{confirmation:erased})
 for(const [name,input] of [[enroll,enrollment(pending)],[enroll,current],[complete,done],[complete,agenda(fresh,active.tasks[1])]]){
  const refused=await call(name,input)
  assert.equal(code(refused),'native_conflict')
  assert.ok(!JSON.stringify(refused).includes(erased))
 }
 const replay=await call(prepare,original)
 assert.equal(code(replay),'resource_unavailable','Preparation replay cannot return erased baselines')
 assert.ok(!JSON.stringify(replay).includes(erased))
 assert.ok(!JSON.stringify(await api('/experiments/'+fresh.id)).includes(erased))
 assert.equal((await api('/state')).tasks.find(t=>t.id===active.tasks[1].id).completedAt,null)
 assert.deepEqual(app.outbound,[])
}

async function assignment(app){
 const {api,call,refresh}=app
 const admin={id:'lab-lead',role:'admin',email:'lead@example.test',name:'Lab lead',invite:1}
 await app.setTeam([admin])
 await app.signIn(admin.email)
 const staff=(await api('/state')).people.find(p=>p.displayName===admin.name)
 const lead=(name,args)=>asAgent(app,name,args,{email:admin.email,act:{sub:'lead-lab',name:'Lab helper'}},admin.id)
 const l=await lab(app,staff.id)
 const before=app.mails.length
 const foreign=await l.draft()
 assert.equal(code(await call(enroll,enrollment(foreign))),'native_conflict','Owner cannot take a different assignment')
 const draft=content(await lead(prepare,l.input()))
 const active=content(await lead(enroll,enrollment(draft)))
 const task=active.tasks[0],work=agenda(draft,task)
 assert.equal(task.ownerId,staff.id)
 const waiting=content(await lead(prepare,l.input()))
 await api('/people/'+staff.id+'/away','POST',{coverId:l.owner,startsOn:day(0),endsOn:day(0)})
 assert.equal(code(await lead(complete,work)),'native_authority_refused')
 assert.equal(code(await lead(enroll,enrollment(waiting))),'native_authority_refused')
 await app.setTeam([{...admin,role:'member'}])
 assert.equal(code(await lead(complete,work)),'insufficient_scope')
 assert.equal(code(await lead(enroll,enrollment(waiting))),'insufficient_scope')
 for(const id of l.ids)await l.assign(id,l.owner)
 const owned=await l.draft(),start=enrollment(owned)
 const receipt=content(await call(enroll,start)),moved=receipt.tasks[0]
 for(const assignee of [staff.id,l.owner]){
  await l.assign(moved.accountId,assignee)
  const view=await inspect(app,moved.accountId)
  assert.equal(code(await call(complete,{...agenda(owned,moved),accountRevision:view.revision})),'native_conflict')
  assert.equal(code(await call(enroll,start)),'native_conflict')
 }
 // Withdraw the actual preparer's consent. Scope is checked before withdrawal.
 const withdrawn=key(),revoked={agents:[],consents:[withdrawn]}
 const delegated=(name,args)=>asAgent(app,name,args,{consent:withdrawn})
 const prepared=content(await delegated(prepare,l.input()))
 const job=content(await delegated(enroll,enrollment(prepared))).tasks[0]
 const workItem=agenda(prepared,job)
 await refresh(hold)
 const offer=await delegated(complete,workItem)
 assert.equal(code(offer),'approval_required')
 const confirm=await ownerDecision(app,offer,complete)
 await refresh(autonomousPolicy(),{revoked})
 assert.equal(code(await delegated(complete,workItem)),'unauthenticated')
 assert.equal(await confirm(),'refused')
 // The same agent's independent consent can still prepare and enroll until Stop.
 const last=await l.draft()
 const tasks=content(await call(enroll,enrollment(last))).tasks
 const pending=await l.draft(),args=agenda(last,tasks[0])
 await refresh(hold,{revoked})
 const decide=await held(app,complete,args)
 const launch=enrollment(pending),decideEnrollment=await held(app,enroll,launch)
 await app.stopBusiness()
 assert.equal(code(await call(complete,args)),'unauthenticated')
 assert.equal(code(await call(enroll,launch)),'unauthenticated')
 assert.equal(await decide(),'refused')
 assert.equal(await decideEnrollment(),'refused')
 assert.equal((await api('/experiments/'+pending.id)).status,'proposed')
 assert.ok((await api('/state')).tasks.every(t=>!t.completedAt))
 assert.equal(app.mails.length,before)
}

export async function experimentRefusals(){
 const app=await pairedWorker({clock:Date.now})
 try{await admission(app,await lab(app))}finally{await app.close()}
 const team=await pairedWorker({clock:Date.now,mailSink:true})
 try{await assignment(team)}finally{await team.close()}
}
