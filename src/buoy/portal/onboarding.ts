import type {Hono} from 'hono'
import type {Bindings} from '../../auth.server'
import {jsonBody} from '../access'
import {accountAudit} from '../audit-records'
import {commit, guard, id, insist, now, requirePerson, stmt, text, type Actor} from '../core'
import {completeTask, projectSchedule, type ProjectRow, type Schedule} from '../onboarding/model'
import {taskToday} from '../tasks'

const RECIPIENT = `o.role='member' AND o.status='active' AND o.last_signin_at IS NOT NULL
 AND EXISTS(SELECT 1 FROM buoy_portal_recipients r WHERE r.email=o.email)
 AND NOT EXISTS(SELECT 1 FROM buoy_role_assignments a WHERE a.person_id=o.id)`
const JOIN = `buoy_onboarding_grants g JOIN buoy_onboarding_projects p ON p.id=g.project_id
 JOIN oa_operators o ON o.id=g.operator_id JOIN oa_operators w ON w.id=g.owner_id`
const LIVE = `g.revoked_at IS NULL AND g.expires_at>? AND p.customer_owner_id=g.person_id
 AND EXISTS(SELECT 1 FROM buoy_customer_memberships m WHERE m.person_id=g.person_id AND m.account_id=p.account_id)
 AND ${RECIPIENT} AND o.version=g.operator_version AND w.role='owner' AND w.status='active' AND w.version=g.owner_version`

// An existing plan grant can attest the same contact on the same account.
// A confirmed mailbox alone does not identify the project's assigned contact.
const MATCHED_CONTACT = `(
 EXISTS(SELECT 1 FROM buoy_portal_recipients r WHERE r.email=o.email AND r.onboarding_person_id=?)
 OR (
  NOT EXISTS(SELECT 1 FROM buoy_portal_recipients r WHERE r.email=o.email AND r.onboarding_person_id IS NOT NULL)
  AND EXISTS(SELECT 1 FROM buoy_portal_grants g JOIN buoy_success_plans s ON s.id=g.plan_id
   JOIN oa_operators w ON w.id=g.owner_id
   WHERE g.operator_id=o.id AND g.account_id=? AND g.person_id=? AND g.revoked_at IS NULL AND g.expires_at>?
   AND s.revision=g.plan_revision AND s.customer_owner_id=g.person_id
   AND o.version=g.operator_version AND w.role='owner' AND w.status='active' AND w.version=g.owner_version)
  AND NOT EXISTS(SELECT 1 FROM buoy_portal_grants g WHERE g.operator_id=o.id AND g.person_id<>?)
 )
)`
const PROJECT_CONTACT = `SELECT p.customer_owner_id AS personId FROM buoy_onboarding_projects p
 JOIN buoy_customer_memberships m ON m.account_id=p.account_id AND m.person_id=p.customer_owner_id
 WHERE p.account_id=? AND p.id=? AND p.revision=?`

export async function onboardingInvitation(db: D1Database, input: Record<string, unknown>) {
 const params = [text(input.accountId, 'Account', 100), text(input.projectId, 'Onboarding project', 100),
  text(input.revision, 'Onboarding revision', 100)]
 const contact = await stmt(db, PROJECT_CONTACT, ...params).first<{personId:string}>()
 insist(contact, 'The project or assigned contact changed. Reload before inviting.', 409)
 return {personId:contact.personId, fence:guard(db, `EXISTS(${PROJECT_CONTACT} AND p.customer_owner_id=?)`,
  ...params, contact.personId)}
}

export interface OnboardingGrant {
 id: string
 projectId: string
 email: string
 expiresAt: number
 active: 0 | 1
}

export function onboardingGrants(db: D1Database, accountId: string) {
 return stmt(db, `SELECT g.id,p.id AS projectId,o.email,g.expires_at AS expiresAt,CASE WHEN (${LIVE}) THEN 1 ELSE 0 END AS active
  FROM ${JOIN} WHERE p.account_id=? AND g.revoked_at IS NULL`, Date.now(), accountId)
}

export async function shareOnboarding(db: D1Database, actor: Actor, project: ProjectRow, input: Record<string, unknown>) {
 requirePerson(actor, true)
 const email = text(input.email, 'Confirmed customer email', 254).toLowerCase()
 const days = Number(input.days)
 insist(Number.isInteger(days) && days >= 1 && days <= 365, 'Choose 1 to 365 days of access.')
 const personId = project.customer_owner_id
 insist(personId, 'Assign a contact on this account before sharing.', 409)
 const contact = () => [personId, project.account_id, personId, Date.now(), personId]
 const recipient = await stmt(db, `SELECT o.id,o.version FROM oa_operators o
  WHERE o.email=? AND ${RECIPIENT} AND ${MATCHED_CONTACT}`, email, ...contact())
  .first<{id:string; version:number}>()
 insist(recipient, 'Use the confirmed portal email for the assigned contact on this account.', 409)
 const grantId = id()
 await commit(db, actor, project.account_id, 'onboarding.shared', [
  guard(db, "EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')", actor.id),
  guard(db, `EXISTS(SELECT 1 FROM buoy_onboarding_projects p JOIN buoy_customer_memberships m
   ON m.account_id=p.account_id AND m.person_id=p.customer_owner_id WHERE p.id=? AND p.revision=? AND m.person_id=?)`,
   project.id, project.revision, personId),
  guard(db, `EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=? AND o.email=? AND o.version=? AND ${RECIPIENT} AND ${MATCHED_CONTACT})`,
   recipient.id, email, recipient.version, ...contact()),
  stmt(db, 'UPDATE buoy_onboarding_projects SET revision=? WHERE id=?', id(), project.id),
  stmt(db, 'UPDATE buoy_onboarding_grants SET revoked_at=? WHERE project_id=? AND revoked_at IS NULL', now(), project.id),
  stmt(db, `INSERT INTO buoy_onboarding_grants(id,project_id,person_id,operator_id,operator_version,owner_id,owner_version,expires_at)
   SELECT ?,?,?,?,?,id,version,? FROM oa_operators WHERE id=?`,
   grantId, project.id, personId, recipient.id, recipient.version, Date.now()+days*86400000, actor.id),
 ], true)
 return {id:grantId, path:'/portal/onboarding/'+grantId}
}

export async function revokeOnboarding(db: D1Database, actor: Actor, project: ProjectRow, input: Record<string, unknown>) {
 requirePerson(actor, true)
 const grantId = text(input.grantId, 'Customer access', 100)
 await commit(db, actor, project.account_id, 'onboarding.access-revoked', [
  guard(db, "EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')", actor.id),
  guard(db, 'EXISTS(SELECT 1 FROM buoy_onboarding_projects WHERE id=? AND revision=?)', project.id, project.revision),
  guard(db, 'EXISTS(SELECT 1 FROM buoy_onboarding_grants WHERE id=? AND project_id=? AND revoked_at IS NULL)', grantId, project.id),
  stmt(db, 'UPDATE buoy_onboarding_projects SET revision=? WHERE id=?', id(), project.id),
  stmt(db, 'UPDATE buoy_onboarding_grants SET revoked_at=? WHERE id=?', now(), grantId),
 ], true)
 return {id:grantId}
}

function requireCustomer(actor: Actor) {
 insist(actor.kind === 'person' && actor.role === 'member', 'Customer access is required.', 403)
}

async function onboardingForCustomer(db: D1Database, actor: Actor, grantId: string) {
 requireCustomer(actor)
 const where = `FROM ${JOIN} WHERE g.id=? AND g.operator_id=? AND ${LIVE}`
 const row = await stmt(db, 'SELECT p.* '+where, grantId, actor.id, Date.now()).first<ProjectRow>()
 insist(row, 'These onboarding tasks are unavailable or access has stopped.', 403)
 return {row, fence:() => guard(db, `EXISTS(SELECT 1 ${where} AND p.revision=?)`, grantId, actor.id, Date.now(), row.revision)}
}

export function registerOnboardingPortal(api: Hono<{Bindings:Bindings; Variables:{actor:Actor}}>) {
 api.get('/api/buoy/portal/onboarding', async c => {
  const actor = c.get('actor')
  requireCustomer(actor)
  const {results} = await stmt(c.env.DB, `SELECT g.id,json_extract(p.document,'$.name') AS name,
   json_extract(p.document,'$.targetOn') AS targetOn FROM ${JOIN} WHERE g.operator_id=? AND ${LIVE}
   ORDER BY targetOn,g.id`, actor.id, Date.now()).all<{id:string; name:string; targetOn:string}>()
  return c.json({projects:results})
 })
 api.get('/api/buoy/portal/onboarding/:id', async c => {
  const {row} = await onboardingForCustomer(c.env.DB, c.get('actor'), c.req.param('id'))
  const project = projectSchedule(JSON.parse(row.document) as Schedule, await taskToday(c.env.DB))
  return c.json({
   name:project.name, targetOn:project.targetOn, revision:row.revision,
   tasks:project.tasks.filter(task => task.side === 'customer').map(({id,title,dueOn,completedAt,blocked,overdue}) =>
    ({id,title,dueOn,completedAt,blocked,overdue})),
  })
 })
 api.post('/api/buoy/portal/onboarding/:id/complete', async c => {
  const actor = c.get('actor'), db = c.env.DB
  const {row,fence} = await onboardingForCustomer(db, actor, c.req.param('id'))
  const input = await jsonBody(c.req.raw)
  insist(input.revision === row.revision, 'The onboarding project changed. Reload before continuing.', 409)
  const schedule = JSON.parse(row.document) as Schedule
  const taskId = text(input.taskId, 'Onboarding task', 100)
  completeTask(schedule, taskId, 'customer', now())
  await db.batch([
   fence(), stmt(db, 'UPDATE buoy_onboarding_projects SET revision=?,document=? WHERE id=?', id(), JSON.stringify(schedule), row.id),
   ...accountAudit(db, actor, row.account_id, 'onboarding.customer-task-completed'),
   db.prepare('DELETE FROM buoy_assertions'),
  ])
  return c.json({id:taskId}, 201)
 })
}
