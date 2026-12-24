import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {personApi} from './agent-door-http.mjs'
import {billingFixtureKey} from './billing-fixture.mjs'

const before = new Map()
const stepKey = ({origin, phase, step}) => `${origin}:${phase}:${step.id}`
const accountProjection = state => state.accounts.map(({id, revision}) => ({id, revision}))
const byId = rows => [...rows].sort((a, b) => a.id.localeCompare(b.id))
const proposalProjection = state => state.proposals.filter(p => !p.payload.delegatedTask).map(({id, accountId, kind, status, preparedBy}) => ({id, accountId, kind, status, preparedBy}))

function attributedAgent(preparedBy, operator) {
 const attribution = /^agent:([^:]+):(.+) \[person:([^\]]+)\]$/.exec(preparedBy)
 assert.ok(attribution, 'Native preparation retains both agent and sponsor attribution')
 assert.equal(attribution[3], operator.id, 'Native sponsor is the signed-in owner')
 assert.ok(attribution[2].endsWith(` for ${operator.displayName}`), 'Native label names the sponsoring person')
 assert.ok(attribution[2].length > ` for ${operator.displayName}`.length, 'Native label also names the preparing agent')
 return attribution[1]
}

// The customer opens the link of the message that the journey sent, and asks to be contacted.
async function customerAsks({request,origin,outputs},call) {
 const {deliveryId}=outputs.outreach,accountId='mailbox-'+randomUUID(),end=new Date(Date.now()+400*86400000).toISOString().slice(0,10)
 await call('/accounts','POST',{id:accountId,name:'Mailbox lab',renewalDate:end,noticeDays:3,renewalEvidence:'Synthetic mailbox',billing:null,support:null},201)
 const billing='/billing/'+(await call('/connections','POST',{name:'Mailbox lab',key:billingFixtureKey},201)).id
 await call(billing+'/bindings','POST',{token:(await call(billing+'/bindings/preview','POST',{customerId:`door-${end}-reply-${deliveryId}`,accountId})).token},201)
 await call(billing+'/sync','POST',{})
 const [{id}]=(await call('/state')).accounts.find(row=>row.id===accountId).stripeBilling.document.subscriptions
 const answer=await request(new URL('/outreach/'+id.slice('key-'.length),origin).href,{method:'POST',redirect:'manual',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:'response=replied'})
 assert.equal(answer.status,200)
 assert.match(await answer.text(),/Your request is recorded/)
}

export async function beforeStep(context) {
 const call = personApi(context)
 if(context.step.id==='contact-asked')await customerAsks(context,call)
 before.set(stepKey(context), await call('/state'))
}

// Each preparation gives the lines of next terms their own new ids. Everything a caller states must match.
function statedTerms(payload) {
 if (!payload.nextContract) return payload
 const contract = JSON.parse(payload.nextContract)
 return {...payload, nextContract: {...contract, lines: contract.lines.map(({id, ...line}) => (assert.ok(id), line))}}
}

async function proposalEvidence(call, context, state, prior) {
 const {args, result, step} = context
 const proposal = state.proposals.find(row => row.id === result.id)
 assert.ok(proposal, 'MCP preparation is a retained native proposal')
 assert.equal(proposal.accountId, args.accountId)
 assert.equal(proposal.kind, step.tool === 'buoy.playbook.prepare' ? 'playbook' : 'renewal')
 assert.equal(proposal.status, 'prepared')
 const agentId = attributedAgent(proposal.preparedBy, state.operator)
 assert.equal(proposal.approvedBy, null, 'Preparation never supplies person approval')
 assert.equal(proposal.approvedAt, null)
 assert.deepEqual(proposal.payload, result.payload)
 assert.equal(proposal.accountRevision, args.expected_revision)
 const account = prior.accounts.find(row => row.id === args.accountId)
 assert.ok(account)
 assert.equal(proposal.snapshot.billing.reference, account.billing.reference, 'Preparation keeps the exact billing evidence')
 assert.equal(proposal.snapshot.support.reference, account.support.reference, 'Preparation keeps the exact support evidence')
 assert.equal(state.accounts.find(row => row.id === args.accountId).revision, account.revision, 'An inert preparation does not change account evidence')
 assert.deepEqual(state.tasks, prior.tasks, 'Preparation does not create approved work')
 assert.deepEqual(state.decisions, prior.decisions, 'Preparation does not confirm commercial outcomes')
 const audit = await call('/audit?' + new URLSearchParams({action: `${proposal.kind}.prepared`}))
 assert.ok(audit.entries.some(row => row.actor === `agent:${agentId} for person:${state.operator.id}`), 'Native audit preserves both opaque actor identities')
 const activity=await call(`/accounts/${encodeURIComponent(args.accountId)}/activity`)
 assert.ok(activity.records.some(row=>row.id==='proposal:'+result.id && row.reference.includes(proposal.preparedBy)),'Native timeline names the preparing agent and sponsoring person')
 const notices=await call('/notifications')
 assert.ok(notices.items.some(row=>row.accountId===args.accountId && row.type==='approval' && row.body.includes('for '+state.operator.displayName)),'Internal approval notices carry the same agent-for-person attribution')
 // Compare through the person's public action, with the same inputs and source
 // revision. Both drafts stay inert; their preparers remain distinct.
 const peer = await call('/proposals', 'POST', {accountId: args.accountId, kind: proposal.kind, payload: args.payload}, 201)
 assert.deepEqual({accountId: result.accountId, kind: result.kind, payload: statedTerms(result.payload), status: result.status},
  {accountId: peer.accountId, kind: peer.kind, payload: statedTerms(peer.payload), status: peer.status}, 'Native person and MCP preparation share the same action semantics')
}

async function experimentEvidence(call, result, operator) {
 const native = await call(`/experiments/${encodeURIComponent(result.id)}`)
 assert.deepEqual(result, native, 'MCP returns the retained native experiment report')
 assert.equal(native.status, 'proposed')
 const agentId = attributedAgent(native.preparedBy, operator)
 const audit = await call('/audit?' + new URLSearchParams({action: 'experiment.proposed'}))
 assert.ok(audit.entries.some(row => row.actor === `agent:${agentId} for person:${operator.id}`), 'Experiment audit preserves both opaque actor identities')
 assert.equal(native.approvedBy, null)
 assert.equal(native.playbookId, null, 'Preparation does not enroll an intervention')
 assert.equal(native.health, null)
 assert.equal(native.renewal, null, 'An inert draft has no measured outcome')
 assert.equal(native.assignments.length, 4)
 for (let index = 0; index < 2; index++) {
  const pair = native.assignments.filter(row => row.pairIndex === index)
  assert.equal(pair.length, 2)
  assert.deepEqual(pair.map(row => row.cohort).sort(), ['comparison', 'enrolled'])
  assert.notEqual(pair[0].accountId, pair[1].accountId)
  for (const key of ['segmentId', 'health', 'healthScore', 'arrMinor', 'currency', 'customerSince', 'tenureDays']) {
   assert.deepEqual(pair[0].baseline[key], pair[1].baseline[key], `Native experiment matches ${key}`)
  }
  for (const row of pair) {
   assert.equal(row.baseline.health, 'at-risk')
   assert.equal(row.baseline.arrMinor, 120000)
   assert.equal(row.baseline.currency, 'USD')
   assert.equal(row.baseline.customerSince, '2025-01-01')
   assert.ok(row.baseline.arrReference)
   assert.equal(row.runId, null)
  }
 }
}

export async function afterStep(context) {
 const call = personApi(context), state = await call('/state'), prior = before.get(stepKey(context))
 assert.ok(prior, 'Native observation precedes each successful step')
 const {step, args, result} = context
 if(step.tool.startsWith('buoy.playbook.')&&step.tool!=='buoy.playbook.prepare'){
  const {runs,definitions}=await call('/playbooks?accountId='+args.accountId)
  if(step.tool==='buoy.playbook.publish_private'||step.tool==='buoy.playbook.publish_private_waits'){
   const book=definitions.find(d=>d.id===result.playbookId)
   assert.equal(book.privatePublication,true)
   assert.equal(book.config.enabled,true)
   assert.equal(book.revision,result.versionId)
   assert.equal(book.config.ownerId,state.operator.id)
   assert.deepEqual(book.config.trigger,{kind:'manual'})
   assert.deepEqual(book.config.agentAudience,args.config.agentAudience)
   if(step.tool==='buoy.playbook.publish_private')assert.deepEqual(book.config.steps,[{...args.config.steps[0],next:1}])
   else{
    assert.deepEqual(book.config.steps.map(s=>s.kind),['task','wait','task'])
    assert.deepEqual(book.config.steps,args.config.steps.map((s,i)=>({...s,next:i+1})))
   }
   assert.ok(!runs.some(r=>r.playbook_id===book.id))
  }else if(step.tool==='buoy.playbook.list'){
   assert.equal(result.plays.length,1)
   assert.equal(result.plays[0].name,'Adoption recovery')
  }else{
   const run=runs.find(r=>r.id===result.runId)
   assert.equal(run.account_id,args.accountId)
   assert.ok(run.delegation)
   if(step.tool==='buoy.playbook.enroll'){
    assert.equal(run.version_id,args.versionId)
    assert.equal(run.playbook_id,args.playbookId)
    assert.equal(run.config.steps[0].kind,'branch')
   }
   if(step.tool==='buoy.playbook.progress')assert.equal(result.runRevision,run.revision)
   if(step.tool==='buoy.playbook.advance')assert.equal(run.events.at(-1).result.matched,true)
   if(step.tool==='buoy.playbook.send'){
    assert.equal(result.status,'accepted')
    assert.equal(run.delegation.delivery_id,result.deliveryId)
    assert.equal(run.delegation.response,null)
   }
   if(step.tool==='buoy.playbook.stop')assert.equal(run.status,'exited')
  }
 }
 if(step.tool==='buoy.sponsor.read')assert.equal(result.status,'unavailable')
 if(step.tool.startsWith('buoy.onboarding.')){
  const projects=(await call('/accounts/'+args.accountId+'/onboarding')).projects
  assert.equal(projects.find(p=>p.id===result.id)?.revision,result.revision)
 }
 if(step.tool.startsWith('buoy.recovery.')){
  const plans=(await call('/accounts/'+args.accountId+'/plans')).plans
  const plan=plans.find(p=>p.id===result.id)
  assert.equal(plan.revision,result.revision)
  assert.equal(plan.recovery.result?.evidence,args.evidence)
 }
 if(step.id==='recorded'){
  assert.equal(result.projects[0].completed,1)
  assert.equal(result.plans[0].recovery.result.evidence,'Synthetic incident report')
  assert.equal(result.plans[0].objectives[0].status,'awaiting-customer-confirmation')
  assert.equal(result.arrMinor,120000)
 }
 if (step.tool === 'buoy.outreach.send') {
  assert.equal(result.status,'accepted')
  assert.equal(result.renewalId,args.renewalId)
 }
 if (step.tool === 'buoy.renewals.list') assert.deepEqual(result.accounts, state.accounts, 'MCP account read matches the current native owner view')
 if(step.tool==='buoy.renewals.update'){
  const {records,fields}=await call('/renewals')
  const renewal=records.find(r=>r.id===args.renewalId)
  const history=fields.history.filter(h=>h.recordId===renewal.id&&h.key==='pipeline')
  assert.equal(history.length,1)
  assert.deepEqual(history[0].newValue,{...history[0].oldValue,...args.pipeline})
  assert.ok(history[0].actor.startsWith('agent:')&&history[0].actor.endsWith(' for person:'+state.operator.id))
  assert.equal(renewal.ownerId,state.operator.id)
  assert.equal(renewal.outcome,null)
  assert.equal(renewal.expectedArrMinor,37000)
  assert.equal(renewal.sourceVersionId,args.sourceVersionId)
  const accountRevision=state.accounts.find(r=>r.id===args.accountId).revision
  assert.notEqual(accountRevision,args.accountRevision)
  assert.notEqual(renewal.revision,args.renewalRevision)
  assert.deepEqual(result,{renewalId:renewal.id,renewalRevision:renewal.revision,accountRevision})
 }
 if(step.tool==='buoy.renewals.forecast'){
  const native=await call('/renewals/forecast?'+new URLSearchParams(args))
  assert.ok(native.summary.atRiskUsdMinor>=37000)
  assert.deepEqual(result.window,native.window)
  for(const field of ['count','expectedUsdMinor','worstUsdMinor','atRiskUsdMinor','actualCount','actualUsdMinor'])
   assert.equal(result.summary[field],native.summary[field])
  assert.equal(result.accuracy,null)
  assert.deepEqual(state.accounts,prior.accounts)
 }
 if (step.tool === 'buoy.renewals.retention') {
  const due=(await call('/renewals')).records.filter(r=>r.renewalDate>=args.from&&r.renewalDate<args.to)
  assert.ok(due.length)
  assert.deepEqual(result.rows.map(r=>r.renewalId).sort(),due.map(r=>r.id).sort())
  assert.equal(result.counts.unresolved.commitments,due.length)
  assert.equal(result.native[0].dueArrMinor,due.reduce((sum,r)=>sum+r.expectedArrMinor,0))
  assert.equal(result.native[0].resultArrMinor,null)
 }
 if (['buoy.playbook.prepare', 'buoy.renewal.prepare'].includes(step.tool)) await proposalEvidence(call, context, state, prior)
 if (step.tool==='buoy.playbook.prepare' && context.phase==='autonomous') {
  const before=await call('/state')
  const conflict=await context.tool(step.tool,{...args,payload:{...args.payload,title:'Different work under the original operation key'}})
  assert.equal(conflict.result?._meta?.['com.runeditrun/error']?.code,'idempotency_conflict','Changed arguments cannot borrow a completed preparation key')
  const stale=await context.tool(step.tool,{...args,idempotency_key:randomUUID(),expected_revision:'stale:'+args.expected_revision})
  assert.equal(stale.result?._meta?.['com.runeditrun/error']?.code,'revision_conflict','A stale native string revision refuses before preparation')
  assert.deepEqual((await call('/state')).proposals,before.proposals,'Conflicting replay and stale evidence create no native proposal')
 }
 if (['buoy.experiment.prepare', 'buoy.experiment.report'].includes(step.tool)) await experimentEvidence(call, result, state.operator)
 if (step.tool === 'buoy.workspace.snapshot') {
  assert.deepEqual(byId(result.accounts), byId(accountProjection(state)))
  assert.deepEqual(byId(result.proposals), byId(proposalProjection(state)))
  for (const experiment of result.experiments) {
   const native = await call(`/experiments/${encodeURIComponent(experiment.id)}`)
   const {id, revision, status, preparedBy} = native
   assert.deepEqual(experiment, {id, revision, status, preparedBy})
  }
 }
 if(step.tool==='buoy.task.create'){
  const task=state.tasks.find(t=>t.id===result.id)
  assert.ok(task)
  assert.deepEqual(state.tasks.filter(t=>t.id!==task.id),prior.tasks,'Only the requested task was added')
  assert.deepEqual(result,{id:task.id,accountId:args.accountId,title:args.title,dueDate:args.dueDate,ownerId:state.operator.id,status:'open'})
  for(const field of ['accountId','title','dueDate','ownerId'])assert.equal(task[field],result[field])
  assert.equal(task.completedAt,null)
  const source=state.proposals.find(p=>p.id===task.proposalId)
  assert.deepEqual(state.proposals.filter(p=>p.id!==source.id),prior.proposals,'No held proposal was consumed')
  assert.equal(source.payload.delegatedTask,true)
  assert.equal(source.accountRevision,args.accountRevision)
  assert.equal(source.approvedBy,source.preparedBy)
  const agent=attributedAgent(source.preparedBy,state.operator)
  const audit=await call('/audit?action=task.created')
  assert.ok(audit.entries.some(row=>row.actor===`agent:${agent} for person:${state.operator.id}`))
  const activity=await call('/accounts/'+args.accountId+'/activity')
  assert.ok(activity.records.some(row=>row.id==='task:'+task.id&&row.reference.includes(source.preparedBy)))
  assert.ok(!activity.records.some(row=>row.id==='approval:'+source.id))
 }else if(step.tool==='buoy.experiment.enroll'){
  const native=await call('/experiments/'+result.id)
  assert.equal(native.revision,args.revision)
  assert.equal(native.approvedBy,native.preparedBy)
  attributedAgent(native.approvedBy,state.operator)
  assert.equal(result.tasks.length,2)
  const created=new Set(result.tasks.map(t=>t.id))
  assert.deepEqual(state.tasks.filter(t=>!created.has(t.id)),prior.tasks)
  // The treated accounts are drawn at random. Their new work outdates a renewal draft prepared on the earlier account, so nobody can approve it.
  const treated=new Set(result.tasks.map(t=>t.accountId))
  assert.deepEqual(state.proposals.filter(p=>!created.has(p.id)),prior.proposals.map(p=>p.approval&&treated.has(p.accountId)?{...p,approval:null}:p))
  for(const row of native.assignments){
   const task=result.tasks.find(t=>t.accountId===row.accountId)
   if(row.cohort==='comparison'){
    assert.equal(row.runId,null)
    assert.equal(task,undefined)
    assert.deepEqual(state.accounts.find(a=>a.id===row.accountId),prior.accounts.find(a=>a.id===row.accountId))
   }else{
    assert.equal(task.runId,row.runId)
    assert.equal(task.accountRevision,state.accounts.find(a=>a.id===task.accountId).revision)
    const work=state.tasks.find(t=>t.id===task.id)
    assert.equal(work.ownerId,state.operator.id)
    assert.equal(work.createdBy,native.approvedBy)
    assert.equal(work.completedAt,null)
   }
  }
 }else if(step.tool==='buoy.task.complete'||step.tool==='buoy.experiment.complete'){
  const priorTask=prior.tasks.find(t=>t.id===args.taskId)
  assert.equal(priorTask.completedAt,null)
  assert.equal(priorTask.accountId,args.accountId)
  const task=state.tasks.find(t=>t.id===args.taskId)
  assert.deepEqual(result,{id:task.id,accountId:task.accountId,status:'completed',completedAt:task.completedAt})
  assert.ok(Date.parse(task.completedAt))
  assert.deepEqual(state.tasks,prior.tasks.map(t=>t.id!==task.id?t:{...t,outcome:args.outcome,evidence:args.evidence,completedAt:task.completedAt,completedBy:task.completedBy}))
  const agent=attributedAgent(task.createdBy,state.operator)
  assert.equal(attributedAgent(task.completedBy,state.operator),agent)
  assert.deepEqual(state.proposals,prior.proposals.map(p=>p.id!==task.proposalId?p:{...p,payload:{...p.payload,completedBy:task.completedBy}}))
  assert.notEqual(state.accounts.find(a=>a.id===task.accountId).revision,args.accountRevision)
  const audit=await call('/audit?action=playbook.completed')
  assert.ok(audit.entries.some(row=>row.actor===`agent:${agent} for person:${state.operator.id}`))
  const activity=await call('/accounts/'+task.accountId+'/activity')
  assert.ok(activity.records.some(row=>row.id==='completion:'+task.id&&row.reference.includes(task.completedBy)))
  assert.ok(!activity.records.some(row=>row.id==='approval:'+task.proposalId))
 }else assert.deepEqual(state.tasks, prior.tasks, `${step.tool} leaves approved work unchanged`)
 if(step.tool==='buoy.import.plan'){
  assert.deepEqual([result.state,result.customers.new,result.rejected.count],['waiting-for-owner',1,0])
  assert.deepEqual(accountProjection(state),accountProjection(prior),'A plan changes no customer')
 }
 if(step.tool==='buoy.import.read'){
  assert.equal(result.applied,null)
  // The owner discards the plan, so the next policy phase prepares its own.
  const response=await context.request(new URL('/api/operator/import/cancel',context.origin).href,{method:'POST',
   headers:{Origin:context.origin,Cookie:context.cookie,'Content-Type':'application/json','x-buoy-import-source':'csv'},body:JSON.stringify({planId:result.waiting.planId})})
  assert.equal(response.status,200)
 }
 if(step.tool==='buoy.account.save'){
  const existing=prior.accounts.find(a=>a.id===args.accountId)
  const {id,...saved}=state.accounts.find(a=>a.id===args.accountId)
  assert.deepEqual(result,{id,revision:saved.revision,status:existing?'updated':'created'})
  for(const field of ['name','renewalDate','noticeDays','renewalEvidence','support','billing'])assert.deepEqual(saved[field],args[field]??existing[field])
  assert.equal(saved.health.status,'at-risk')
 }
 if(step.tool==='buoy.account.contract'){
  const renewal=(await call('/renewals')).records.find(r=>r.accountId===args.accountId)
  const {amounts,termMonths,termMinor,effect,...recorded}=result
  assert.match(amounts,/yearly rate/)
  assert.equal(effect.length,step.id==='first-terms'?0:1,'Only changed terms have an effect to explain')
  assert.deepEqual([termMonths,termMinor],[renewal.termMonths,renewal.termMinor])
  assert.deepEqual(recorded,{id:args.accountId,revision:state.accounts.find(a=>a.id===args.accountId).revision,status:'active',arrMinor:step.id==='first-terms'?84000:96000,currency:'USD',renewalId:renewal.id})
 }
 if(step.tool==='buoy.renewal.agreement'){
  const [renewal,...others]=(await call('/renewals')).records.filter(r=>r.accountId===args.accountId)
  assert.deepEqual([others.length,renewal.expectedArrMinor,renewal.sumFrom,renewal.dayFrom,renewal.questions],[0,65000,'stripe','contract',[]])
  assert.deepEqual([result.answer,result.revision],['stripe',state.accounts.find(a=>a.id===args.accountId).revision])
 }
 if(step.id==='contact-asked')assert.deepEqual(result.contactRequests.map(row=>[row.message,row.stopped]),[['renewal',false]])
 if(step.tool==='buoy.outreach.answered'){
  assert.deepEqual([result.requestId,result.status],[args.requestId,'answered'])
  assert.deepEqual((await call('/contact-requests?accountId='+args.accountId)).requests,[])
 }
 if(step.tool==='buoy.renewal.offer_sent'){
  const renewal=(await call('/renewals')).records.find(r=>r.id===args.renewalId)
  assert.deepEqual([renewal.offer.sent.sentOn,renewal.offer.sent.reference,renewal.outcome],[args.sentOn,args.reference,null])
  assert.deepEqual(result,{renewalId:renewal.id,renewalRevision:renewal.revision,accountRevision:state.accounts.find(a=>a.id===args.accountId).revision})
 }
 if(step.tool==='buoy.renewal.record'){
  const [decision,...others]=state.decisions.filter(d=>!prior.decisions.some(p=>p.id===d.id))
  assert.equal(others.length,0)
  assert.equal(decision.proposalId,args.proposalId)
  assert.deepEqual([decision.outcome,decision.reason,decision.evidence],['renewed-with-expansion',...step.id==='offered-renewal'?['Took the offer','Synthetic signed renewal']:['Export fixed','Synthetic signed order']])
  attributedAgent(decision.recordedBy,state.operator)
  const {records,recordedAsOffered}=await call('/renewals'),answered=records.filter(r=>r.accountId===args.accountId&&r.outcome)
  assert.equal(answered.length,1)
  assert.equal(recordedAsOffered.some(row=>row.id===answered[0].id),step.id==='offered-renewal','Only an answer recorded as offered is listed for the owner')
 }else assert.deepEqual(state.decisions, prior.decisions, `${step.tool} leaves confirmed outcomes unchanged`)
 before.delete(stepKey(context))
}

export default async function nativeJourney(context) {
 const call=personApi(context),state = await call('/state'), fixtureIds = new Set(state.accounts.filter(row => row.id.startsWith('door-')).map(row => row.id))
 assert.ok(fixtureIds.size >= 4, 'Conformance used real native customer records')
 const sources=state.proposals.filter(row=>fixtureIds.has(row.accountId)&&row.payload.delegatedTask)
 const prepared = state.proposals.filter(row => fixtureIds.has(row.accountId)&&!row.payload.delegatedTask)
 assert.ok(prepared.some(row => row.kind === 'playbook' && row.preparedBy.startsWith('agent:')))
 assert.ok(prepared.some(row => row.kind === 'renewal' && row.preparedBy.startsWith('agent:')))
 assert.ok(prepared.every(row => row.status === 'prepared' && row.approvedBy === null))
 assert.ok(sources.length>=2,'Both autonomous and review phases created private work')
 assert.ok(sources.every(p=>p.status==='approved'&&p.approvedBy===p.preparedBy&&attributedAgent(p.preparedBy,state.operator)))
 assert.deepEqual(state.tasks.filter(t=>fixtureIds.has(t.accountId)).map(t=>t.proposalId).sort(),sources.map(p=>p.id).sort(),
  'Only explicit task creation has an effect. Policy review cannot release a prepared proposal')
 assert.ok(!state.decisions.some(row => fixtureIds.has(row.accountId)), 'Agent preparation never becomes a confirmed renewal')
 const local=await call('/agent-tokens','POST',{label:'Native renewal reader',scopes:['renewals.list'],dataClasses:['account']},201)
 try {
  const response=await context.request(new URL('/mcp',context.origin).href,{method:'POST',headers:{Origin:context.origin,Authorization:'Bearer '+local.token,'Content-Type':'application/json','MCP-Protocol-Version':'2025-11-25','Mcp-Method':'tools/call','Mcp-Name':'buoy.workspace.snapshot'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'buoy.workspace.snapshot',arguments:{}}})})
  assert.equal(response.status,403,'An existing local read grant cannot acquire the new Business witness scope')
  assert.equal((await response.json()).error?.data?.code,'insufficient_scope')
  let after=null;const rows=[]
  for(;;){
   const query=new URLSearchParams({agent:local.id,...(after?{after}:{})})
   const audit=await context.request(new URL('/agents/api/audit?'+query,context.origin).href,{headers:{Origin:context.origin,Cookie:context.cookie}})
   assert.equal(audit.status,200);const page=await audit.json();assert.equal(page.differs_from_policy,0);rows.push(...page.rows)
   if(!page.cursor||page.cursor===after)break;after=page.cursor
  }
  assert.deepEqual(rows.map(row=>({code:row.code,agent:row.agent.id,sponsor:row.sponsor.id})),[{code:'insufficient_scope',agent:local.id,sponsor:state.operator.id}],'The narrow local grant refusal retains truthful native identity in the shared audit')
  assert.deepEqual((await call('/state')).proposals,state.proposals,'A refused witness call creates no native work')
 }finally{await call('/agent-tokens/'+local.id,'DELETE')}
}
