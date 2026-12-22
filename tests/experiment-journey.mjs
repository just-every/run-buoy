import assert from 'node:assert/strict'
import {heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {code,content,key} from './task-fixture.mjs'
import {agenda,complete,day,enroll,enrollment,lab,prepare} from './experiment-lab.mjs'

const decision=r=>r.result._meta['com.runeditrun/decision']
const units=(response,measure)=>{
 const classes=decision(response).classes
 assert.equal(classes.length,1)
 assert.equal(classes[0].class,'standard')
 assert.deepEqual(classes[0].facts,{measure})
}

async function run(app,l,review){
 const {api,call,refresh}=app,policy=review?'review':'autonomous'
 if(review)await refresh(heldPolicy())
 const state=()=>api('/state'),before=await state(),renewals=await api('/renewals')
 const input=l.input(),draft=content(await call(prepare,input),policy)
 assert.equal(draft.status,'proposed')
 assert.equal(draft.approvedBy,null)
 const group=arm=>draft.assignments.filter(a=>a.cohort===arm)
 const treated=group('enrolled'),comparison=group('comparison')
 assert.deepEqual(treated.map(t=>t.baseline.currency).sort(),['JPY','USD'])
 for(const a of draft.assignments){
  assert.equal(a.baseline.arrMinor,120000)
  assert.equal(a.baseline.arrReference,'Synthetic term '+a.accountId)
  assert.equal(a.baseline.tenureDays,300)
 }
 // Extra caller claims cannot select a different recipient, step or measure.
 const args=enrollment(draft)
 assert.equal(code(await call(enroll,{...args,ownerId:'another',accountId:comparison[0].accountId,playbookId:key(),measure:1,approvedBy:'person'})),'undeclared_arguments')
 assert.deepEqual((await state()).tasks,before.tasks)
 const request=()=>call(enroll,args)
 const response=await request(),receipt=content(response,policy)
 units(response,2)
 assert.equal(receipt.tasks.length,2)
 assert.deepEqual(receipt.tasks.map(t=>t.accountId),treated.map(t=>t.accountId))
 assert.deepEqual(content(await request(),policy),receipt)
 assert.equal(code(await call(enroll,enrollment(draft))),'native_conflict')
 assert.equal(code(await call(enroll,{...args,revision:key()})),'idempotency_conflict')
 const report=async()=>content(await call('buoy.experiment.report',{id:draft.id}),policy)
 const result=await report(),during=await state(),books=await api('/playbooks')
 assert.deepEqual(result,await api('/experiments/'+draft.id))
 assert.deepEqual(result.assignments.map(a=>({...a,runId:null})),draft.assignments)
 assert.equal(result.approvedBy,draft.preparedBy)
 assert.match(result.approvedBy,/^agent:fixture-reader:/)
 assert.match(result.approvalReference,/^Signed Business policy, operation /)
 const runs=books.runs.filter(r=>r.playbook_id===result.playbookId)
 assert.equal(runs.length,2)
 assert.equal(during.tasks.length,before.tasks.length+2)
 assert.equal(during.proposals.length,before.proposals.length+2)
 assert.ok(result.assignments.filter(a=>a.cohort==='comparison').every(a=>!a.runId))
 for(const task of receipt.tasks){
  const native=during.tasks.find(t=>t.id===task.id),run=runs.find(r=>r.id===task.runId)
  assert.equal(native.completedAt,null)
  assert.equal(native.ownerId,l.owner)
  assert.equal(native.createdBy,result.approvedBy)
  assert.equal(native.dueDate,day(7))
  assert.match(native.title,/private agenda.*No customer contact/)
  assert.equal(run.account_id,native.accountId)
  assert.equal(run.owner_id,l.owner)
  assert.equal(run.status,'completed')
  assert.equal(run.events[0].result.actor,native.createdBy)
  assert.equal(run.events[1].result.taskId,native.id)
  assert.equal(run.config.steps.length,1)
  assert.equal(run.config.steps[0].kind,'task')
  assert.equal(run.config.trigger.kind,'manual')
  const view=content(await call('buoy.account.inspect',{accountId:native.accountId},'account.inspect task.complete task.create'),policy)
  assert.equal(view.revision,task.accountRevision)
  assert.deepEqual(view.completableTaskIds,[])
  assert.deepEqual(view.delegatedTasks,[])
  const plans=await api('/accounts/'+native.accountId+'/plans')
  assert.equal(plans.tasks.find(t=>t.id===native.id).shareable,0)
  const work=agenda(draft,task)
  assert.equal(code(await call(complete,{...work,confirmExternal:true,resultArrMinor:1})),'undeclared_arguments')
  assert.equal((await state()).tasks.find(t=>t.id===task.id).completedAt,null)
  assert.equal(code(await call('buoy.task.complete',work)),'native_conflict')
  assert.equal(code(await call(complete,work,'experiment.enroll task.complete')),'insufficient_scope')
  const done=await call(complete,work),record=content(done,policy)
  units(done,1)
  assert.equal(record.id,native.id)
  assert.ok(record.completedAt)
  assert.deepEqual(content(await call(complete,work),policy),record)
  assert.equal(code(await call(complete,{...work,evidence:'Replaced'})),'idempotency_conflict')
  assert.equal(code(await call(complete,{...work,idempotency_key:key()})),'native_conflict')
  const saved=(await state()).tasks.find(t=>t.id===record.id)
  assert.equal(saved.completedBy,native.createdBy)
  assert.equal(saved.outcome,work.outcome)
  assert.equal(saved.evidence,work.evidence)
  const activity=(await api('/accounts/'+native.accountId+'/activity')).records
  assert.ok(activity.some(r=>r.id==='completion:'+native.id&&r.reference.includes(native.createdBy)))
  assert.ok(!activity.some(r=>r.id==='approval:'+native.proposalId))
 }
 assert.deepEqual(content(await request(),policy),receipt)
 const after=await state()
 for(const {accountId} of comparison){
  const unchanged=state=>[state.accounts.find(a=>a.id===accountId),...state.tasks.filter(t=>t.accountId===accountId)]
  assert.deepEqual(unchanged(after),unchanged(before))
 }
 assert.deepEqual(after.decisions,before.decisions)
 assert.deepEqual(after.notifications,before.notifications)
 assert.deepEqual(await api('/renewals'),renewals)
 const observed=await report()
 assert.deepEqual(observed.assignments,result.assignments)
 for(const metric of ['health','renewal']){
  assert.equal(observed[metric].difference,0)
  const window=observed[metric].report
  assert.equal(Date.parse(window.deadline)-Date.parse(window.startedAt),30*86400000)
  assert.ok([...window.enrolled,...window.comparison].every(a=>!a.reachedAt&&!a.evidence))
 }
 const audits=async path=>(await (await app.request('/agents/api/'+path,{cookie:app.cookie})).json())
 const audit=await audits('audit')
 assert.equal(audit.differs_from_policy,0)
 for(const [tool,ids] of [[enroll,[draft.id]],[complete,receipt.tasks.map(t=>t.id)]]){
  for(const id of ids){
   const done=audit.rows.filter(r=>r.tool===tool&&r.resource?.id===id&&r.outcome==='done')
   assert.equal(done.length,1)
   assert.equal(done[0].decision,policy)
   assert.ok(audit.rows.some(r=>r.outcome==='replayed'&&r.replay_of===done[0].id))
  }
 }
 if(review){
  const {reviews}=await audits('reviews')
  for(const tool of [enroll,complete])assert.ok(reviews.some(r=>r.tool===tool&&r.state==='open'))
 }
 return {draft,receipt,args}
}

export async function experimentRunJourney(){
 const app=await pairedWorker({clock:Date.now})
 try{
  const l=await lab(app)
  await run(app,l,false)
  await run(app,l,true)
  const state=await app.api('/state')
  assert.equal(state.tasks.length,4)
  assert.ok(state.tasks.every(t=>t.completedAt))
  for(const [action,count] of [['experiment.enrolled',2],['task.created',4],['playbook.enrolled',4],['playbook.completed',4]]){
   const {entries}=await app.api('/audit?action='+action)
   assert.equal(entries.length,count)
   for(const entry of entries)assert.equal(entry.actor,'agent:fixture-reader for person:'+l.owner)
  }
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}
