import {guard, insist, Problem, stmt, type Actor} from './core'
import {account} from './accounts'
import {planAccess} from './plans/access'
import {roleAccess, roleFence, type RoleAccess} from './roles/access'
import {HANDLER, taskToday} from './tasks'
import type {Account} from './health'
import {ATTRIBUTED, MAPPED_JOIN} from './usage/mappings'

export const RISK_TEAMS = ['Support', 'Product', 'Commercial'] as const
export interface VerifiedRisk {
 id: string
 accountId: string
 planId: string
 planName: string
 sourceId: string
 sourceName: string
 sourceReference: string
 eventName: string
 target: number
 support: string
 proposalIds: string
 openedAt: string
 approvedAt: string | null
 closedAt: string | null
 recovery: string | null
 confirmationId: string | null
}

const COLUMNS = `id, account_id AS accountId, plan_id AS planId, plan_name AS planName,
 source_id AS sourceId, source_name AS sourceName, source_reference AS sourceReference,
 event_name AS eventName, recovery_target AS target,
 support, proposal_ids AS proposalIds, opened_at AS openedAt, approved_at AS approvedAt,
 closed_at AS closedAt, recovery, confirmation_id AS confirmationId`

export function riskRecord(db: D1Database, accountId: string, riskId: string) {
 return stmt(db, `SELECT ${COLUMNS} FROM buoy_verified_risks WHERE account_id=? AND id=?`, accountId, riskId).first<VerifiedRisk>()
}

export const RISK_APPROVER = `EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=? AND o.status='active'
 AND NOT EXISTS(SELECT 1 FROM buoy_portal_recipients r WHERE r.operator_id=o.id OR r.email=o.email)
 AND (o.role IN ('owner','admin') OR EXISTS(SELECT 1 FROM buoy_account_owners a WHERE a.account_id=? AND a.owner_id=o.id)))`

export const REMEDY_OWNER = `FROM oa_operators o WHERE o.status='active'
 AND NOT EXISTS(SELECT 1 FROM buoy_portal_recipients r WHERE r.operator_id=o.id OR r.email=o.email)`

export const RISK_PLAN = `FROM buoy_success_plans p
 JOIN buoy_customer_people c ON c.id=p.customer_owner_id AND c.kind='contact'
 JOIN buoy_customer_memberships m ON m.person_id=c.id AND m.account_id=p.account_id`

export async function riskAuthority(db: D1Database, actor: Actor, accountId: string, profile?: RoleAccess) {
 const access = profile ?? await roleAccess(db, actor)
 insist(await stmt(db, `SELECT 1 WHERE ${RISK_APPROVER}`, actor.id, accountId).first(),
  'Only the account CSM, owner or administrator can manage this risk.', 403)
 const scoped = access.restricted ? await planAccess(db, actor, accountId, true) : null
 return [...(scoped ? scoped.fences() : [roleFence(db, actor, access)]), guard(db, RISK_APPROVER, actor.id, accountId)]
}

interface UsageRecovery {
 count: number
 observedAt: string
 sourceReference: string
 sourceSystem: string
 receiptId: string
}

// Count successful feature observations from the selected source and reviewed account
// only. Use the Worker's clock and the source's UTC-day freshness policy.
function recoveryQuery(risk: VerifiedRisk, at: string) {
 return {
  sql: `SELECT count(*) OVER () AS count, e.observed_at AS observedAt, e.source_reference AS sourceReference,
   e.source_system AS sourceSystem, e.id AS receiptId
   FROM buoy_usage_events e ${MAPPED_JOIN} JOIN buoy_usage_sources s ON s.id=e.source_id
   WHERE ${ATTRIBUTED} AND m.account_id=? AND e.source_id=? AND e.event=? AND e.type IN ('track','event')
   AND e.observed_at>? AND e.observed_at<=? AND e.received_at>=?
   AND julianday(date(?))-julianday(date(e.observed_at))<=s.stale_days
   ORDER BY e.observed_at DESC,e.id DESC LIMIT 1`,
  params: [risk.accountId, risk.sourceId, risk.eventName, risk.approvedAt ?? risk.openedAt, at, risk.approvedAt ?? risk.openedAt, at],
 }
}

export function usageRecovery(db: D1Database, risk: VerifiedRisk, at: string) {
 const query = recoveryQuery(risk, at)
 return stmt(db, query.sql, ...query.params).first<UsageRecovery>()
}

export function recoveryFence(db: D1Database, risk: VerifiedRisk, at: string, evidence: UsageRecovery) {
 const query = recoveryQuery(risk, at)
 return guard(db, `EXISTS(SELECT 1 FROM (${query.sql}) WHERE count=? AND receiptId=?)`, ...query.params, evidence.count, evidence.receiptId)
}

export function remedyTasks(db: D1Database, risk: VerifiedRisk, on = '') {
 return stmt(db, `SELECT p.id AS proposalId,json_extract(p.payload,'$.title') AS title,
  COALESCE(t.owner_id,json_extract(p.payload,'$.ownerId')) AS ownerId,o.display_name AS ownerName,
  ${HANDLER} AS handlerId,json_extract(p.payload,'$.dueDate') AS dueDate,t.id AS taskId,t.completed_at AS completedAt,
  p.account_revision AS accountRevision
  FROM json_each(?) j JOIN buoy_proposals p ON p.id=j.value AND p.account_id=?
  LEFT JOIN buoy_tasks t ON t.proposal_id=p.id AND t.account_id=p.account_id
  LEFT JOIN oa_operators o ON o.id=COALESCE(t.owner_id,json_extract(p.payload,'$.ownerId')) ORDER BY j.key`,
 on, on, risk.proposalIds, risk.accountId).all<{proposalId:string;title:string;ownerId:string;ownerName:string|null;handlerId:string|null;dueDate:string;taskId:string|null;completedAt:string|null;accountRevision:string}>()
}

export async function riskChecklist(db: D1Database, actor: Actor, accountId: string, at: string) {
 const access = await roleAccess(db, actor)
 const scoped = access.restricted ? await planAccess(db, actor, accountId).catch(error => {
  if (error instanceof Problem && error.status === 404) throw new Problem(403, 'This account is outside your current authority.')
  throw error
 }) : null
 const fences = scoped ? scoped.fences() : [roleFence(db, actor, access)]
 const current = await account(db, accountId)
 const on = await taskToday(db)
 const manager = actor.role === 'owner' || actor.role === 'admin'
 const [rows, allowed] = await db.batch([
  stmt(db, `SELECT ${COLUMNS} FROM buoy_verified_risks WHERE account_id=? ORDER BY closed_at IS NULL DESC,opened_at DESC,id DESC LIMIT 20`, current.id),
  stmt(db, `SELECT 1 AS allowed WHERE ${RISK_APPROVER}`, actor.id, current.id),
 ])
 const canApprove = allowed.results.length > 0 && (scoped?.canEdit ?? true)
 const records = await Promise.all((rows.results as unknown as VerifiedRisk[]).map(async risk => {
  const [usage, tasks, confirmation] = await Promise.all([
   risk.recovery ? JSON.parse(risk.recovery) as UsageRecovery : usageRecovery(db, risk, at),
   remedyTasks(db, risk, on),
   risk.confirmationId ? stmt(db, 'SELECT body AS statement,recorded_at AS recordedAt FROM buoy_portal_events WHERE id=? AND account_id=?', risk.confirmationId, risk.accountId).first<{statement:string;recordedAt:string}>() : null,
  ])
  return {
   id: risk.id, planId: risk.planId, planName: risk.planName, sourceName: risk.sourceName, sourceReference: risk.sourceReference, eventName: risk.eventName, target: risk.target,
   openedAt: risk.openedAt, approvedAt: risk.approvedAt, closedAt: risk.closedAt,
   needsReview: !risk.approvedAt && tasks.results.some(task => task.accountRevision !== current.revision),
   support: JSON.parse(risk.support) as NonNullable<Account['support']>, usage,
   tasks: tasks.results.map(task => ({...task, canComplete: manager || ((scoped?.canEdit ?? true) && task.handlerId === actor.id)})), confirmation,
  }
 }))
 const risks = scoped && !canApprove ? records.filter(risk => risk.tasks.some(task => task.canComplete)) : records
 const canStart = canApprove && !!current.support && !risks.some(risk => !risk.closedAt)
 const [sources, plans, owners] = canStart ? await db.batch<{id:string;name:string}>([
  db.prepare('SELECT id,name FROM buoy_usage_sources ORDER BY name,id'),
  stmt(db, `SELECT p.id,json_extract(p.document,'$.name') AS name ${RISK_PLAN} WHERE p.account_id=? ORDER BY name,p.id`, current.id),
  db.prepare(`SELECT o.id,o.display_name AS name ${REMEDY_OWNER} ORDER BY name,o.id`),
 ]) : []
 await db.batch([...fences, stmt(db, 'DELETE FROM buoy_assertions')])
 return {canApprove, revision: current.revision, risks, taskDay: on, sources: sources?.results ?? [], plans: plans?.results ?? [], owners: owners?.results ?? [],
  support: canApprove || risks.length ? current.support : null}
}

export async function portalRisks(db: D1Database, accountId: string, planId: string, riskIds: string, at: string) {
 const rows = await stmt(db, `SELECT ${COLUMNS} FROM buoy_verified_risks
  WHERE account_id=? AND plan_id=? AND approved_at IS NOT NULL AND id IN (SELECT value FROM json_each(?))
  ORDER BY closed_at IS NULL DESC,opened_at DESC,id DESC LIMIT 20`, accountId, planId, riskIds).all<VerifiedRisk>()
 return Promise.all(rows.results.map(async risk => {
  const closed = risk.closedAt !== null
  const ready = !closed && await readyToConfirm(db, risk, at) !== null
  return {id: risk.id, eventName: risk.eventName, closed, ready}
 }))
}

export async function readyToConfirm(db: D1Database, risk: VerifiedRisk, at: string) {
 if (!risk.approvedAt) return null
 const [usage, tasks] = await Promise.all([usageRecovery(db, risk, at), remedyTasks(db, risk)])
 return usage && usage.count >= risk.target && tasks.results.length === 3 && tasks.results.every(task => task.completedAt)
  ? usage : null
}
