import {NEXT_TERMS_SCOPES,accountAuthority,doorAuthority} from './door/authority'
import {admittedAs,type AsOffered} from './renewals/as-offered'
import {approvalNotice,nextNotice,nextTerms,nextTermsWrites} from './renewals/next-terms'
import {refusal} from './door/refusal'
import {delegatedStep} from './play/engine'
import {hierarchyApprovalImage,hierarchyApprovalFence} from './hierarchy-approval'
import {RENEWAL_OUTCOMES,linkedRenewal,renewalPreparation,renewalApproval} from './renewals/outcomes'
import {accountDecisionGuards} from './renewals/paperwork'
import {hasAggregateHealth} from './adoption/consumers'
import {snapshot,fence} from './segments/snapshot'
import {aggregateProof} from './adoption/proof'
import { account } from './accounts'
import { accountHealth } from './sentiment'
import { insist, text, date, object, stmt, guard, commit, id, now, requirePerson, type Actor } from './core'
import { ACTIVE_COLLEAGUE } from './staff'
import { HANDLER, ISSUE_FOLLOW_UP_TITLE, PRIORITIES, STAYS_WITH_AGENT, TYPES, taskToday } from './tasks'
import { planAccess } from './plans/access'
import { roleAccess, roleFence } from './roles/access'
import {carriedWork} from './carried-work'
import {commitPrivateTasks,privateTaskWrites,type ApprovalBatch} from './private-task'
import { taskAttribution, taskCompletion } from './task-completion'
import { REMEDY_OWNER, RISK_PLAN, RISK_TEAMS, readyToConfirm, recoveryFence, remedyTasks, riskAuthority, riskRecord } from './risk-evidence'
import {accountAudit} from './audit-records'

// Named in the refusal so an agent knows which evidence would open the action.
const RISK_EVIDENCE = 'Recorded billing, subscription, support or sentiment evidence must show the risk first.'
// Revision-bound drafts and guarded approval adapted from Orbit approval-repository
// 38cef87571a413802dbaa7aa6afbab332d8cd778 and Nectar subscriptions
// c76a60ccffa39cc1a207b52c152bda16d6d7b1df. No outbound effect exists in Buoy R1.
export async function prepare(db: D1Database, actor: Actor, input: Record<string, unknown>) {
 const accountId = text(input.accountId, 'Account', 100), current = await account(db, accountId)
 const kind = input.kind, payload = object(input.payload)
 insist(kind === 'playbook' || kind === 'renewal', 'Choose playbook or renewal.')
 let normalized: Record<string, string>
 if (kind === 'playbook') {
  insist((await accountHealth(db, current)).status === 'at-risk', 'An at-risk signal is needed to prepare this playbook. ' + RISK_EVIDENCE, 409)
  // PLAY-002: priority and type default to medium and risk. The owner named here, else
  // the account's CSM at approval, else the approving person owns the task.
  insist(payload.priority === undefined || PRIORITIES.includes(String(payload.priority)), `Priority is one of ${PRIORITIES.join(', ')}.`)
  insist(payload.type === undefined || TYPES.includes(String(payload.type)), `Task type is one of ${TYPES.join(', ')}.`)
  if(payload.renewalId!==undefined)await linkedRenewal(db,current.id,payload.renewalId)
  normalized = {title: text(payload.title, 'Playbook action', 500), dueDate: date(payload.dueDate, 'Due date'), priority: String(payload.priority ?? 'medium'), type: String(payload.type ?? 'risk'),
   ...(payload.ownerId === undefined || payload.ownerId === '' ? {} : {ownerId: text(payload.ownerId, 'Task owner', 100)}),...(payload.renewalId===undefined?{}:{renewalId:text(payload.renewalId,'Renewal opportunity',100)})}
 } else {
  insist(RENEWAL_OUTCOMES.includes(String(payload.outcome)), 'Choose a renewal outcome.')
  insist(!['renewed-with-expansion','renewed-with-contraction'].includes(String(payload.outcome))||payload.renewalId!==undefined,'Expansion and contraction outcomes need a source-linked renewal opportunity.')
  normalized = {outcome: String(payload.outcome), reason: text(payload.reason, 'Decision reason'), evidence: text(payload.evidence, 'Decision evidence'),...await renewalPreparation(db,current.id,payload)}
 }
 const image=kind==='playbook'&&await hasAggregateHealth(db)?await snapshot(db):undefined
 const adoptionProof=image?await aggregateProof(image.value,current.id):undefined
 if(adoptionProof)normalized.adoptionProof=adoptionProof
 const hierarchy=await hierarchyApprovalImage(db,current.id);if(hierarchy.proof)normalized.hierarchyProof=hierarchy.proof
 const connectedBilling=await stmt(db,'SELECT s.id AS snapshotId,s.source_reference AS sourceReference,s.observed_at AS observedAt FROM buoy_billing_current c JOIN buoy_billing_snapshots s ON s.id=c.snapshot_id WHERE c.account_id=?',accountId).first<{snapshotId:string;sourceReference:string;observedAt:string}>()
 const proposalId = id(), at = now()
 const notice=kind==='renewal'?approvalNotice(current.name,normalized.renewalId?(await linkedRenewal(db,current.id,normalized.renewalId)).document:null,normalized):null
 await commit(db, actor, accountId, `${kind}.prepared`, [
  ...(image?[fence(db,image)]:[]),hierarchyApprovalFence(db,hierarchy),
  guard(db, 'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)', accountId, current.revision),
  ...await accountDecisionGuards(db,current,kind,normalized),
  // An agent's new draft withdraws its own earlier one for the same renewal, so nobody approves the outdated answer.
  ...(actor.door&&kind==='renewal'?['DELETE FROM buoy_inbox WHERE account_id=? AND source IN (SELECT \'proposal:\'||id','DELETE FROM buoy_proposals WHERE account_id=? AND id IN (SELECT id'].map(remove=>stmt(db,remove+
   " FROM buoy_proposals WHERE account_id=? AND kind='renewal' AND status='prepared' AND substr(prepared_by,1,length(?))=? AND json_extract(payload,'$.renewalId') IS ?)",accountId,accountId,`agent:${actor.door!.agentId}:`,`agent:${actor.door!.agentId}:`,normalized.renewalId??null)):[]),
  stmt(db, "INSERT INTO buoy_proposals(id,account_id,kind,account_revision,snapshot,payload,status,prepared_by,prepared_at) VALUES(?,?,?,?,?,?,'prepared',?,?)", proposalId, accountId, kind, current.revision, JSON.stringify({...current,...(connectedBilling?{connectedBilling}: {})}), JSON.stringify(normalized), actor.door?`agent:${actor.door.agentId}:${actor.door.label} [person:${actor.id}]`:`${actor.kind}:${actor.id}:${actor.displayName}`, at),
  // The mail about it carries the title and the body, so an answer to a renewal names itself there.
  ...(kind==='renewal'?[stmt(db,'UPDATE buoy_inbox SET title=?,body=? WHERE source=?',notice!.title,notice!.body,'proposal:'+proposalId)]:[]),
  ...(actor.door||kind==='renewal'?[stmt(db,"UPDATE buoy_inbox SET body=body||? WHERE source=?",` Prepared by ${actor.door?.label??actor.displayName}.`,'proposal:'+proposalId)]:[])])
 return {id: proposalId, accountId, kind, payload: normalized, status: 'prepared'}
}
// Native tasks require a unique proposal FK. Insert a new, already effective
// source row as for lifecycle tasks. Never accept an existing proposal ID or
// call the human approval path.
export async function createPrivateTask(db:D1Database,actor:Actor,accountId:string,accountRevision:string,args:Record<string,unknown>,approvalBatch:ApprovalBatch){
 insist(actor.door&&['owner','admin'].includes(actor.role),'An owner or administrator must sponsor this task.',403)
 const title=text(args.title,'Task title',500),dueDate=date(args.dueDate,'Due date')
 const current=await account(db,accountId)
 insist(current.revision===accountRevision,'The account changed.',409)
 const image=await snapshot(db),hierarchy=await hierarchyApprovalImage(db,accountId)
 const carried=args.openWorkId===undefined?null:await carriedWork(db,current,text(args.openWorkId,'Open work',200),title,dueDate)
 const taskId=carried?.taskId??id(),revision=id(),at=now()
 const renewal=args.renewalId===undefined?null:await linkedRenewal(db,accountId,args.renewalId)
 insist(!renewal||!carried&&!args.run,'Send renewalId without openWorkId and run.')
 const play=args.run?await delegatedStep(db,image,{accountId,run:object(args.run),title,dueDate,taskId,at,revision}):null
 // A risk with reasons on the open renewal counts even where health has no signal.
 if(!play&&!carried&&!renewal&&(await accountHealth(db,current)).status!=='at-risk'&&!await stmt(db,`SELECT 1 FROM buoy_renewals WHERE account_id=? AND json_type(document,'$.outcome')='null'
  AND json_extract(document,'$.forecast')='at-risk' AND json_array_length(document,'$.riskReasons')>0`,accountId).first())
  throw refusal('native_conflict',{next:'This account has no at-risk signal. '+RISK_EVIDENCE+' If it is work the account brought from another product, pass its openWorkId from account inspection. If it is work for one of its renewals, open or decided, pass that renewalId from buoy.renewals.list. If that renewal is at risk, record it and the reason with buoy.renewals.update. Otherwise leave this follow-up to staff.'})
 const ownerId=play?.ownerId??carried?.ownerId??image.value.owners.find(row=>row.accountId===accountId)?.ownerId??actor.id
 // Never derive authority from the agent's free-text display label.
 const delegation={agentId:actor.door.agentId,sponsorId:actor.id,clientId:actor.door.clientId}
 await commitPrivateTasks(db,approvalBatch,[
  ...accountAuthority(db,actor,'task.create',accountId,accountRevision),
  fence(db,image),hierarchyApprovalFence(db,hierarchy),...(play?.guards??[]),
  ...(renewal?[guard(db,'EXISTS(SELECT 1 FROM buoy_renewals WHERE id=? AND revision=?)',renewal.id,renewal.revision)]:[]),
  ...privateTaskWrites(db,actor,{taskId,accountId,accountRevision,revision,at,current,ownerId,title,dueDate,type:renewal?'renewal':play||carried?'general':'risk'},
   {delegation,...(carried?{openWorkId:String(args.openWorkId)}:{}),...(renewal?{renewalId:renewal.id}:{}),...play?.payload},play?.writes??[]),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 return {id:taskId,accountId,title,dueDate,ownerId,status:'open'}
}

export async function approve(db: D1Database, actor: Actor, proposalId: string) {
 requirePerson(actor)
 return applyApproval(db,actor,proposalId)
}

// The staff action recording a shipped fix authorizes its internal follow-ups.
// The link ID is the durable key for both the approved work and the task.
export function issueFollowUps(db:D1Database,actor:Actor,target:{issueId:string}|{linkId:string},stamp:string,dueDate:string){
 const label=`person:${actor.id}:${actor.displayName}`
 const title=ISSUE_FOLLOW_UP_TITLE
 const [column,key]='issueId' in target?['i.id',target.issueId]:['l.id',target.linkId]
 const linked=`FROM buoy_issues i JOIN buoy_issue_links l ON l.issue_id=i.id
  JOIN buoy_accounts a ON a.id=l.account_id
  WHERE ${column}=? AND i.shipped_on IS NOT NULL`
 return [
  stmt(db,`INSERT INTO buoy_proposals(id,account_id,kind,account_revision,snapshot,payload,status,prepared_by,prepared_at,approved_by,approved_at)
   SELECT l.id,a.id,'playbook',a.revision,a.document,json_object('title',?,'dueDate',?,'priority','medium','type','general','issueId',i.id),
    'approved',?,?,?,? ${linked} ON CONFLICT(id) DO NOTHING`,title,dueDate,label,stamp,label,stamp,key),
  stmt(db,`INSERT INTO buoy_tasks(id,account_id,proposal_id,title,due_date,owner_id,priority,type)
   SELECT l.id,a.id,l.id,?, ?,COALESCE((SELECT o.id FROM buoy_account_owners c JOIN oa_operators o ON o.id=c.owner_id
    WHERE c.account_id=a.id AND o.status='active'),?),'medium','general'
   ${linked} ON CONFLICT(id) DO NOTHING`,title,dueDate,actor.id,key),
 ]
}
/** Internal alternate authority door. Its callback must authorize the actual
 * actor and return transaction fences; all native domain checks stay here. */
export async function approveWithAuthorization(db:D1Database,actor:Actor,proposalId:string,authorize:(proposal:Record<string,string>)=>Promise<D1PreparedStatement[]>){
 insist(actor.kind==='person','A staff session is required.',403)
 return applyApproval(db,actor,proposalId,authorize)
}
/** RENEW-001: an agent records the prepared outcome of one linked renewal. Company
 * policy admitted the call; the record names the agent and its sponsor, never a person's approval. */
export async function recordRenewal(db:D1Database,actor:Actor,proposalId:string,approvalBatch:ApprovalBatch,asOffered:AsOffered|null){
 return applyApproval(db,actor,proposalId,async proposal=>{
  insist(proposal.kind==='renewal'&&proposal.status==='prepared','This renewal outcome is no longer awaiting a decision.',409)
  const [authority,...fences]=accountAuthority(db,actor,'renewal.record',proposal.account_id,proposal.account_revision)
  return [authority,...(nextTerms(JSON.parse(proposal.payload))?NEXT_TERMS_SCOPES.map(scope=>doorAuthority(db,actor,false,scope)):[]),...fences,...admittedAs(db,actor.door!,asOffered)]
 },approvalBatch,asOffered)
}
async function applyApproval(db:D1Database,actor:Actor,proposalId:string,authorize?:(proposal:Record<string,string>)=>Promise<D1PreparedStatement[]>,approvalBatch?:ApprovalBatch,asOffered?:AsOffered|null){
 const proposal = await stmt(db, 'SELECT * FROM buoy_proposals WHERE id=?', proposalId).first<Record<string, string>>()
 insist(proposal, 'Proposal not found.', 404)
 const payload = JSON.parse(proposal.payload)
 insist(!payload.delegatedTask, 'Private tasks have no proposal to approve.', 409)
 insist(!payload.riskId, 'Approve this task as part of its account risk remedy.', 409)
 const authorization=authorize?await authorize(proposal):undefined
 // Replay does not duplicate the effect or overwrite the original approver.
 if (proposal.status === 'approved') {
  if(authorization)await db.batch([...authorization,stmt(db,'DELETE FROM buoy_assertions')])
  return {id: proposalId, status: 'approved'}
 }
 const current = await account(db, proposal.account_id)
 insist(current.revision === proposal.account_revision, 'Evidence changed since preparation. Prepare a new proposal.', 409)
 if (proposal.kind === 'playbook' && !payload.segmentEntry && !payload.playRun) insist((await accountHealth(db, current)).status === 'at-risk', 'This account no longer has an at-risk signal. Prepare from current evidence.', 409)
 if(payload.segmentEntry)insist(await stmt(db,'SELECT 1 FROM buoy_segment_entries e JOIN buoy_segments s ON s.id=e.segment_id WHERE e.id=? AND e.proposal_id=? AND e.exited_at IS NULL AND s.revision=?',payload.segmentEntry,proposalId,payload.segmentRevision).first(),'Segment entry or configuration changed. Review a new entry.',409)
 let playFence:D1PreparedStatement|undefined
 if(payload.playRun){
  const {checkPlayApproval}=await import('./play/approval');playFence=await checkPlayApproval(db,proposalId,payload,current.id)
 }
 const image=payload.adoptionProof?await snapshot(db):undefined
 if(image)insist(payload.adoptionProof===await aggregateProof(image.value,current.id),'Aggregate adoption evidence changed since preparation. Prepare a new proposal.',409)
 const hierarchy=await hierarchyApprovalImage(db,current.id);insist(payload.hierarchyProof===hierarchy.proof,'Hierarchy sources or evidence day changed. Prepare a new proposal.',409)
 const linkedWrites=proposal.kind==='renewal'?await renewalApproval(db,actor,current.id,payload,asOffered):[]
 if(proposal.kind==='playbook'&&payload.renewalId)await linkedRenewal(db,current.id,payload.renewalId)
 const at = now(), actorLabel = taskAttribution(actor), statements = [...(playFence?[playFence]:[]),hierarchyApprovalFence(db,hierarchy),...linkedWrites,
  ...(image?[fence(db,image)]:[]),
  guard(db, "EXISTS(SELECT 1 FROM buoy_proposals p JOIN buoy_accounts a ON a.id=p.account_id WHERE p.id=? AND p.status='prepared' AND a.revision=p.account_revision)", proposalId),
  ...await accountDecisionGuards(db,current,proposal.kind,payload),
  stmt(db, "UPDATE buoy_proposals SET status='approved',approved_by=?,approved_at=? WHERE id=?", actorLabel, at, proposalId)]
 if(payload.playRun)statements.push(guard(db,"EXISTS(SELECT 1 FROM buoy_playbook_runs r JOIN buoy_playbooks b ON b.id=r.playbook_id JOIN buoy_playbook_proposals x ON x.run_id=r.id AND x.step_index=r.cursor WHERE r.id=? AND r.cursor=? AND r.status='approval' AND b.enabled=1 AND x.proposal_id=? AND r.account_revision=?)",payload.playRun,payload.playStep,proposalId,current.revision))
 if (payload.segmentEntry) statements.push(guard(db,'EXISTS(SELECT 1 FROM buoy_segment_entries e JOIN buoy_segments s ON s.id=e.segment_id WHERE e.id=? AND e.proposal_id=? AND e.exited_at IS NULL AND s.revision=?)',payload.segmentEntry,proposalId,payload.segmentRevision))
 if (proposal.kind === 'playbook') statements.push(
  ...(payload.ownerId ? [guard(db, ACTIVE_COLLEAGUE, payload.ownerId)] : []),
  stmt(db, 'INSERT INTO buoy_tasks(id,account_id,proposal_id,title,due_date,owner_id,priority,type,renewal_id) VALUES(?,?,?,?,?,COALESCE(?,(SELECT owner_id FROM buoy_account_owners WHERE account_id=?),?),?,?,?)', id(), current.id, proposalId, payload.title, payload.dueDate, payload.ownerId ?? null, current.id, actor.id, payload.priority ?? 'medium', payload.type ?? 'risk',payload.renewalId??null))
 else {
  const decisionId=id(),variant=['renewed-with-expansion','renewed-with-contraction'].includes(payload.outcome)
  statements.push(stmt(db, 'INSERT INTO buoy_decisions(id,account_id,proposal_id,outcome,reason,evidence,renewal_date,recorded_by,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)', decisionId, current.id, proposalId, variant?'renewed':payload.outcome, payload.reason, payload.evidence, current.renewalDate, actorLabel, at))
  if(variant)statements.push(stmt(db,'INSERT INTO buoy_decision_outcomes(decision_id,outcome) VALUES(?,?)',decisionId,payload.outcome))
  const contract=nextTerms(payload)
  if(contract)statements.push(...await nextTermsWrites(db,actor,current,contract,nextNotice(payload)))
 }
 statements.push(stmt(db, 'UPDATE buoy_accounts SET revision=? WHERE id=?', id(), current.id))
 if(authorization)await commitPrivateTasks(db,approvalBatch,[...authorization,...statements,...accountAudit(db,actor,current.id,`${proposal.kind}.${actor.door?'recorded':'approved'}`),stmt(db,'DELETE FROM buoy_assertions')])
 else await commit(db, actor, current.id, `${proposal.kind}.approved`, statements, true)
 return {id: proposalId, status: 'approved'}
}

export async function completeTask(db: D1Database, actor: Actor, taskId: string, input: Record<string, unknown>) {
 insist(actor.kind === 'person', 'A staff session is required.', 403)
 const manager = actor.role === 'owner' || actor.role === 'admin'
 const on = await taskToday(db)
 const task = await stmt(db, `SELECT t.*, ${HANDLER} AS handler_id,
  ${STAYS_WITH_AGENT('p')} AS delegated FROM buoy_tasks t JOIN buoy_proposals p ON p.id=t.proposal_id WHERE t.id=?`,
 on, on, taskId).first<Record<string, string>>()
 const access = await roleAccess(db, actor)
 const auth = [roleFence(db, actor, access)]
 if (!manager) {
  // A private task of an agent stays with its sponsor.
  insist(task && !task.delegated && task.handler_id === actor.id, 'Only the person who has this task today, or an owner or administrator, can complete it.', 403)
  if (access.restricted) auth.push(...(await planAccess(db, actor, task.account_id, true)).fences())
  auth.push(guard(db, `EXISTS(SELECT 1 FROM buoy_tasks t WHERE t.id=? AND ${HANDLER}=?)`, taskId, on, on, actor.id))
 }
 insist(task, 'Task not found.', 404)
 const completion=taskCompletion(db,actor,task.account_id,taskId,input)
 insist(!task.completed_at, 'Task is already complete.', 409)
 await commit(db,actor,task.account_id,'playbook.completed',[...auth,...completion.writes],manager)
 return {id: taskId, status: 'completed'}
}

export async function openRisk(db: D1Database, actor: Actor, accountId: string, input: Record<string, unknown>) {
 const auth = await riskAuthority(db, actor, accountId)
 const current = await account(db, accountId)
 insist(current.support, 'Record dated support evidence before opening a risk.', 409)
 insist((await accountHealth(db, current)).status === 'at-risk', 'An at-risk signal is required to open this checklist.', 409)
 const planId = text(input.planId, 'Customer success plan', 100), sourceId = text(input.sourceId, 'Usage source', 100)
 const eventName = text(input.eventName, 'Feature recovery event', 200), target = input.target === undefined ? 1 : input.target
 insist(typeof target === 'number' && Number.isInteger(target) && target >= 1 && target <= 10000, 'Choose a recovery target of 1–10,000 observations.')
 insist(Array.isArray(input.tasks) && input.tasks.length === RISK_TEAMS.length, 'Assign one remedy task per team.')
 const tasks = input.tasks.map((raw, index) => {
  const task = object(raw), team = RISK_TEAMS[index]
  return {id: id(), title: text(task.title, `${team} task`, 500), dueDate: date(task.dueDate, `${team} due date`), ownerId: text(task.ownerId, `${team} owner`, 100)}
 })
 insist(new Set(tasks.map(task => task.ownerId)).size === RISK_TEAMS.length, 'Choose three different remedy owners.')
 const planSql = `SELECT json_extract(p.document,'$.name') AS name ${RISK_PLAN} WHERE p.id=? AND p.account_id=?`
 const [plan, source] = await Promise.all([
  stmt(db, planSql, planId, accountId).first<{name:string}>(),
  stmt(db, 'SELECT name,reference FROM buoy_usage_sources WHERE id=?', sourceId).first<{name:string;reference:string}>(),
 ])
 insist(plan && source, 'Choose a usage source and a success plan for this account with a current customer contact.', 409)
 const riskId = id(), at = now(), preparedBy = `person:${actor.id}:${actor.displayName}`
 await commit(db, actor, accountId, 'risk.opened', [
  ...auth,
  guard(db, 'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)', accountId, current.revision),
  guard(db, `(${planSql})=?`, planId, accountId, plan.name),
  guard(db, 'EXISTS(SELECT 1 FROM buoy_usage_sources WHERE id=? AND name=? AND reference=?)', sourceId, source.name, source.reference),
  stmt(db, `INSERT INTO buoy_verified_risks(id,account_id,plan_id,plan_name,source_id,source_name,source_reference,event_name,recovery_target,support,proposal_ids,opened_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, riskId, accountId, planId, plan.name, sourceId, source.name, source.reference, eventName, target,
  JSON.stringify(current.support), JSON.stringify(tasks.map(task => task.id)), at),
  ...tasks.flatMap(({id: proposalId, ...task}) => [
   guard(db, `EXISTS(SELECT 1 ${REMEDY_OWNER} AND o.id=?)`, task.ownerId),
   stmt(db, `INSERT INTO buoy_proposals(id,account_id,kind,account_revision,snapshot,payload,prepared_by,prepared_at)
    VALUES(?,?,'playbook',?,?,?,?,?)`, proposalId, accountId, current.revision, JSON.stringify(current), JSON.stringify({...task, riskId, type: 'risk', priority: 'high'}), preparedBy, at),
  ]),
  stmt(db, `INSERT INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at)
   SELECT lower(hex(randomblob(16))),o.id,?,'approval',?,'Review risk remedy','The account risk checklist has a three-owner remedy awaiting approval.',?
   ${REMEDY_OWNER} AND (o.role IN ('owner','admin') OR o.id=(SELECT owner_id FROM buoy_account_owners WHERE account_id=?))`,
  accountId, 'risk:' + riskId, at, accountId),
 ])
 return {id: riskId, status: 'open'}
}

export async function approveRiskRemedy(db: D1Database, actor: Actor, accountId: string, riskId: string, input: Record<string, unknown>) {
 const auth = await riskAuthority(db, actor, accountId)
 const risk = await riskRecord(db, accountId, riskId)
 insist(risk, 'Risk checklist not found.', 404)
 if (risk.approvedAt) {
  await db.batch([...auth, stmt(db, 'DELETE FROM buoy_assertions')])
  return {id: riskId, approvedAt: risk.approvedAt}
 }
 const [current, {results: tasks}] = await Promise.all([account(db, accountId), remedyTasks(db, risk)])
 insist(input.revision === current.revision, 'Account evidence changed. Reload and review the current evidence.', 409)
 insist(tasks.length === RISK_TEAMS.length, 'The remedy tasks are unavailable.', 409)
 insist(tasks.every(task => task.accountRevision === current.revision) || input.reviewChangedEvidence === true,
  'Review the current evidence before approving this remedy.', 409)
 const at = now(), label = `person:${actor.id}:${actor.displayName}`
 await commit(db, actor, accountId, 'risk.remedy-approved', [
  ...auth,
  guard(db, 'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)', accountId, current.revision),
  guard(db, `EXISTS(SELECT 1 ${RISK_PLAN} WHERE p.id=? AND p.account_id=?)`, risk.planId, accountId),
  guard(db, 'EXISTS(SELECT 1 FROM buoy_verified_risks WHERE id=? AND account_id=? AND approved_at IS NULL)', riskId, accountId),
  ...tasks.flatMap(task => [
   guard(db, `EXISTS(SELECT 1 FROM buoy_proposals WHERE id=? AND account_id=? AND status='prepared')
    AND EXISTS(SELECT 1 ${REMEDY_OWNER} AND o.id=?)`, task.proposalId, accountId, task.ownerId),
   stmt(db, "UPDATE buoy_proposals SET status='approved',approved_by=?,approved_at=?,account_revision=?,snapshot=? WHERE id=?",
    label, at, current.revision, JSON.stringify(current), task.proposalId),
   stmt(db, `INSERT INTO buoy_tasks(id,account_id,proposal_id,title,due_date,owner_id,priority,type)
    VALUES(?,?,?,?,?,?,'high','risk')`, id(), accountId, task.proposalId, task.title, task.dueDate, task.ownerId),
  ]),
  stmt(db, 'UPDATE buoy_verified_risks SET approved_at=? WHERE id=?', at, riskId),
  stmt(db, 'UPDATE buoy_accounts SET revision=? WHERE id=?', id(), accountId),
 ])
 return {id: riskId, approvedAt: at}
}

export async function discardRiskDraft(db: D1Database, actor: Actor, accountId: string, riskId: string) {
 const auth = await riskAuthority(db, actor, accountId)
 const risk = await riskRecord(db, accountId, riskId)
 insist(risk && !risk.approvedAt, 'Only an unapproved risk draft can be discarded.', 409)
 await commit(db, actor, accountId, 'risk.draft-discarded', [
  ...auth,
  guard(db, 'EXISTS(SELECT 1 FROM buoy_verified_risks WHERE id=? AND account_id=? AND approved_at IS NULL)', riskId, accountId),
  stmt(db, 'DELETE FROM buoy_inbox WHERE account_id=? AND source=?', accountId, 'risk:' + riskId),
  stmt(db, "DELETE FROM buoy_proposals WHERE account_id=? AND status='prepared' AND id IN (SELECT value FROM json_each(?))", accountId, risk.proposalIds),
  stmt(db, 'DELETE FROM buoy_verified_risks WHERE id=? AND account_id=?', riskId, accountId),
 ])
 return {id: riskId, status: 'discarded'}
}

/** Uses the live account and plan grant checked by the customer portal. */
export async function confirmRisk(db: D1Database, actor: Actor, grant: {account_id:string;plan_id:string;person_id:string;risk_ids:string},
 fence: () => D1PreparedStatement, input: Record<string, unknown>) {
 const riskId = text(input.riskId, 'Risk', 100), statement = text(input.statement, 'Your confirmation statement', 2000)
 const risk = await riskRecord(db, grant.account_id, riskId)
 insist(risk?.planId === grant.plan_id && risk.approvedAt && JSON.parse(grant.risk_ids).includes(riskId),
  'Risk checklist not found on this shared plan.', 404)
 if (risk.closedAt) {
  await db.batch([fence(), stmt(db, 'DELETE FROM buoy_assertions')])
  return {id: risk.confirmationId, closedAt: risk.closedAt}
 }
 const at = now()
 const recovery = await readyToConfirm(db, risk, at)
 insist(recovery, 'The remedy tasks and fresh feature-usage recovery must be verified before confirmation.', 409)
 const confirmationId = id()
 await db.batch([
  fence(),
  guard(db, 'EXISTS(SELECT 1 FROM buoy_verified_risks WHERE id=? AND approved_at=? AND closed_at IS NULL)', riskId, risk.approvedAt),
  recoveryFence(db, risk, at, recovery),
  guard(db, `(SELECT count(*) FROM buoy_tasks t JOIN json_each(?) j ON j.value=t.proposal_id
   WHERE t.account_id=? AND t.completed_at IS NOT NULL)=?`, risk.proposalIds, risk.accountId, RISK_TEAMS.length),
  stmt(db, `INSERT INTO buoy_portal_events(id,account_id,plan_id,person_id,operator_id,kind,body,recorded_at)
   VALUES(?,?,?,?,?,'risk-confirmation',?,?)`, confirmationId, risk.accountId, grant.plan_id, grant.person_id, actor.id, statement, at),
  stmt(db, 'UPDATE buoy_verified_risks SET closed_at=?,recovery=?,confirmation_id=? WHERE id=?', at, JSON.stringify(recovery), confirmationId, riskId),
  ...accountAudit(db, actor, risk.accountId, 'risk.resolved'),
  stmt(db, 'DELETE FROM buoy_assertions'),
 ])
 return {id: confirmationId, closedAt: at}
}
