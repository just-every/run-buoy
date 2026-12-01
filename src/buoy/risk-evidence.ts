import {guard, stmt, type Actor} from './core'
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
 source_id AS sourceId, source_name AS sourceName, event_name AS eventName, recovery_target AS target,
 support, proposal_ids AS proposalIds, opened_at AS openedAt, approved_at AS approvedAt,
 closed_at AS closedAt, recovery, confirmation_id AS confirmationId`

export function riskRecord(db: D1Database, accountId: string, riskId: string) {
 return stmt(db, `SELECT ${COLUMNS} FROM buoy_verified_risks WHERE account_id=? AND id=?`, accountId, riskId).first<VerifiedRisk>()
}

export const RISK_APPROVER = `EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=? AND o.status='active'
 AND (o.role IN ('owner','admin') OR EXISTS(SELECT 1 FROM buoy_account_owners a WHERE a.account_id=? AND a.owner_id=o.id)))`

export const RISK_PLAN = `FROM buoy_success_plans p
 JOIN buoy_customer_people c ON c.id=p.customer_owner_id AND c.kind='contact'
 JOIN buoy_customer_memberships m ON m.person_id=c.id AND m.account_id=p.account_id`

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
   AND e.observed_at>? AND e.observed_at<=? AND julianday(date(?))-julianday(date(e.observed_at))<=s.stale_days
   ORDER BY e.observed_at DESC,e.id DESC LIMIT 1`,
  params: [risk.accountId, risk.sourceId, risk.eventName, risk.approvedAt ?? risk.openedAt, at, at],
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

export function remedyTasks(db: D1Database, risk: VerifiedRisk) {
 return stmt(db, `SELECT p.id AS proposalId,json_extract(p.payload,'$.title') AS title,
  COALESCE(t.owner_id,json_extract(p.payload,'$.ownerId')) AS ownerId,
  json_extract(p.payload,'$.dueDate') AS dueDate,t.id AS taskId,t.completed_at AS completedAt
  FROM json_each(?) j JOIN buoy_proposals p ON p.id=j.value AND p.account_id=?
  LEFT JOIN buoy_tasks t ON t.proposal_id=p.id AND t.account_id=p.account_id ORDER BY j.key`,
 risk.proposalIds, risk.accountId).all<{proposalId:string;title:string;ownerId:string;dueDate:string;taskId:string|null;completedAt:string|null}>()
}

export async function riskChecklist(db: D1Database, actor: Actor, current: Account, at: string) {
 const [rows, allowed] = await db.batch([
  stmt(db, `SELECT ${COLUMNS} FROM buoy_verified_risks WHERE account_id=? ORDER BY closed_at IS NULL DESC,opened_at DESC,id DESC LIMIT 20`, current.id),
  stmt(db, `SELECT 1 AS allowed WHERE ${RISK_APPROVER}`, actor.id, current.id),
 ])
 const canApprove = allowed.results.length > 0
 const risks = await Promise.all((rows.results as unknown as VerifiedRisk[]).map(async risk => {
  const [usage, tasks, confirmation] = await Promise.all([
   risk.recovery ? JSON.parse(risk.recovery) as UsageRecovery : usageRecovery(db, risk, at),
   remedyTasks(db, risk),
   risk.confirmationId ? stmt(db, 'SELECT body AS statement,recorded_at AS recordedAt FROM buoy_portal_events WHERE id=? AND account_id=?', risk.confirmationId, risk.accountId).first<{statement:string;recordedAt:string}>() : null,
  ])
  return {
   id: risk.id, planName: risk.planName, sourceName: risk.sourceName, eventName: risk.eventName, target: risk.target,
   openedAt: risk.openedAt, approvedAt: risk.approvedAt, closedAt: risk.closedAt,
   support: JSON.parse(risk.support) as NonNullable<Account['support']>, usage, tasks: tasks.results, confirmation,
  }
 }))
 const canStart = canApprove && !!current.support && !risks.some(risk => !risk.closedAt)
 const [sources, plans] = canStart ? await db.batch<{id:string;name:string}>([
  db.prepare('SELECT id,name FROM buoy_usage_sources ORDER BY name,id'),
  stmt(db, `SELECT p.id,json_extract(p.document,'$.name') AS name ${RISK_PLAN} WHERE p.account_id=? ORDER BY name,p.id`, current.id),
 ]) : []
 return {canApprove, risks, sources: sources?.results ?? [], plans: plans?.results ?? [], support: current.support}
}

export async function portalRisks(db: D1Database, accountId: string, planId: string, at: string) {
 const rows = await stmt(db, `SELECT ${COLUMNS} FROM buoy_verified_risks
  WHERE account_id=? AND plan_id=? AND approved_at IS NOT NULL
  ORDER BY closed_at IS NULL DESC,opened_at DESC,id DESC LIMIT 20`, accountId, planId).all<VerifiedRisk>()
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
