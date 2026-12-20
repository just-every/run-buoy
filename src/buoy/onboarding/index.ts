import {Hono} from 'hono'
import type {Bindings} from '../../auth.server'
import {jsonBody} from '../access'
import {commit, date, guard, id, insist, now, requirePerson, stmt, text, type Actor} from '../core'
import {onboardingGrants, revokeOnboarding, shareOnboarding, type OnboardingGrant} from '../portal/onboarding'
import {accountAuthority} from '../door/authority'
import {accountAudit} from '../audit-records'
import {taskToday} from '../tasks'
import {completeTask, findTask, projectSchedule, startSchedule, templates, type ProjectRow, type Schedule} from './model'

const CONTACT = `SELECT p.id,p.name FROM buoy_customer_people p
 JOIN buoy_customer_memberships m ON m.person_id=p.id WHERE m.account_id=? AND p.kind='contact'`
const STAFF = `SELECT o.id,o.display_name AS name FROM oa_operators o WHERE o.status='active' AND o.role IN ('owner','admin')
 AND NOT EXISTS(SELECT 1 FROM buoy_portal_recipients r WHERE r.email=o.email OR r.operator_id=o.id)`
type Person = {id:string; name:string}

export async function onboardingState(db: D1Database, actor: Actor, accountId: string) {
 requirePerson(actor)
 const [account, contacts, staff, projects, grants] = await db.batch([
  stmt(db, 'SELECT id FROM buoy_accounts WHERE id=?', accountId),
  stmt(db, CONTACT+' ORDER BY p.name,p.id', accountId),
  db.prepare(STAFF+' ORDER BY o.display_name,o.id'),
  stmt(db, 'SELECT * FROM buoy_onboarding_projects WHERE account_id=? ORDER BY created_at,id', accountId),
  ...(actor.role === 'owner' ? [onboardingGrants(db, accountId)] : []),
 ])
 insist(account.results.length, 'Account not found.', 404)
 const today = await taskToday(db)
 const byProject = new Map((grants?.results as OnboardingGrant[] | undefined)?.map(grant => [grant.projectId, grant]))
 return {
  contacts:contacts.results as Person[], staff:staff.results as Person[],
  templates:templates.map(({id,name}) => ({id,name})),
  projects:(projects.results as ProjectRow[]).map(row => ({
   id:row.id, revision:row.revision, staffOwnerId:row.staff_owner_id, customerOwnerId:row.customer_owner_id,
   ...projectSchedule(JSON.parse(row.document) as Schedule, today),
   grant:actor.role === 'owner' ? byProject.get(row.id) ?? null : undefined,
  })),
 }
}
export type OnboardingState = Awaited<ReturnType<typeof onboardingState>>

function projectActor(actor:Actor) {
 if(actor.kind==='person')return requirePerson(actor)
 insist(actor.door?.consent && ['owner','admin'].includes(actor.role),'Onboarding management is required.',403)
}

async function commitProject(db:D1Database,actor:Actor,accountId:string,revision:unknown,action:string,writes:D1PreparedStatement[]){
 if(actor.kind==='person')return commit(db,actor,accountId,action,writes,true)
 insist(action==='onboarding.started'||action==='onboarding.internal-task-completed'||action==='onboarding.task-rescheduled','Internal onboarding only.',403)
 const scope=action==='onboarding.started'?'onboarding.start':action==='onboarding.task-rescheduled'?'onboarding.reschedule':'onboarding.complete'
 await db.batch([...accountAuthority(db,actor,scope,accountId,revision),...writes,
  ...accountAudit(db,actor,accountId,action),stmt(db,'DELETE FROM buoy_assertions')])
}

export async function createProject(db: D1Database, actor: Actor, accountId: string, input: Record<string, unknown>) {
 projectActor(actor)
 const operationKey = text(input.operationKey, 'Start reference', 100)
 const staffId = text(input.staffOwnerId, 'Internal owner', 100)
 const contactId = text(input.customerOwnerId, 'Customer owner', 100)
 const schedule = startSchedule(input.templateId, text(input.name, 'Project name', 120), date(input.targetOn, 'Target go-live'))
 projectSchedule(schedule, now().slice(0, 10))
 const document = JSON.stringify(schedule)
 const [account, staff, contact] = await db.batch([
  stmt(db, 'SELECT 1 FROM buoy_accounts WHERE id=?', accountId),
  stmt(db, STAFF+' AND o.id=?', staffId),
  stmt(db, CONTACT+' AND p.id=?', accountId, contactId),
 ])
 insist(account.results.length, 'Account not found.', 404)
 insist(staff.results.length, 'Choose a current owner or administrator for internal tasks.')
 insist(contact.results.length, 'Choose a contact on this account for customer tasks.')
 const projectId = id(), revision = id()
 await commitProject(db, actor, accountId, input.accountRevision, 'onboarding.started', [
  guard(db, 'EXISTS('+STAFF+' AND o.id=?)', staffId),
  guard(db, 'EXISTS('+CONTACT+' AND p.id=?)', accountId, contactId),
  stmt(db, `INSERT INTO buoy_onboarding_projects
   (id,account_id,operation_key,revision,staff_owner_id,customer_owner_id,document,created_at) VALUES(?,?,?,?,?,?,?,?)`,
   projectId, accountId, operationKey, revision, staffId, contactId, document, now()),
 ])
 return {id:projectId, revision}
}

export async function updateProject(db: D1Database, actor: Actor, accountId: string, projectId: string, input: Record<string, unknown>) {
 projectActor(actor)
 insist(actor.kind==='person'||input.action==='complete'||input.action==='reschedule','Only internal task scheduling and completion can be delegated.',403)
 const row = await stmt(db, 'SELECT * FROM buoy_onboarding_projects WHERE account_id=? AND id=?', accountId, projectId).first<ProjectRow>()
 insist(row, 'Onboarding project not found.', 404)
 insist(input.revision === row.revision, 'The onboarding project changed. Reload before continuing.', 409)
 if (input.action === 'share') return shareOnboarding(db, actor, row, input)
 if (input.action === 'revoke') return revokeOnboarding(db, actor, row, input)

 const fence = guard(db, 'EXISTS(SELECT 1 FROM buoy_onboarding_projects WHERE id=? AND revision=?)', row.id, row.revision)
 const schedule = JSON.parse(row.document) as Schedule
 if (input.action === 'assign-staff') {
  insist(schedule.tasks.some(task => task.side === 'internal' && !task.completedAt), 'Internal tasks are already complete.', 409)
  const staffId = text(input.staffOwnerId, 'Internal owner', 100)
  insist(await stmt(db, STAFF+' AND o.id=?', staffId).first(), 'Choose a current owner or administrator for internal tasks.')
  await commit(db, actor, accountId, 'onboarding.staff-assigned', [
   fence, guard(db, 'EXISTS('+STAFF+' AND o.id=?)', staffId),
   stmt(db, 'UPDATE buoy_onboarding_projects SET staff_owner_id=?,revision=? WHERE id=?', staffId, id(), row.id),
  ], true)
  return {id:row.id}
 }
 if (input.action === 'assign-customer') {
  insist(schedule.tasks.some(task => task.side === 'customer' && !task.completedAt), 'Customer tasks are already complete.', 409)
  const contactId = text(input.customerOwnerId, 'Customer owner', 100)
  insist(contactId !== row.customer_owner_id, 'Choose a different customer task owner.', 409)
  insist(await stmt(db, CONTACT+' AND p.id=?', accountId, contactId).first(), 'Choose a contact on this account for customer tasks.')
  await commit(db, actor, accountId, 'onboarding.customer-assigned', [
   fence, guard(db, 'EXISTS('+CONTACT+' AND p.id=?)', accountId, contactId),
   stmt(db, 'UPDATE buoy_onboarding_projects SET customer_owner_id=?,revision=? WHERE id=?', contactId, id(), row.id),
   stmt(db, 'UPDATE buoy_onboarding_grants SET revoked_at=? WHERE project_id=? AND revoked_at IS NULL', now(), row.id),
  ], true)
  return {id:row.id}
 }

 const taskId = text(input.taskId, 'Onboarding task', 100)
 const stamp = now()
 let action: string
 if (input.action === 'reschedule') {
  const today = await taskToday(db)
  const task = findTask(schedule, taskId, today)
  insist(actor.kind==='person'||task.side==='internal','Only internal tasks can be rescheduled by an agent.',403)
  insist(!task.completedAt, 'Completed tasks keep their scheduled dates.', 409)
  const plannedOn = date(input.dueOn, 'Task due date')
  schedule.tasks.find(item => item.id === taskId)!.plannedOn = plannedOn
  insist(findTask(schedule, taskId, today).dueOn === plannedOn, 'Choose a date that allows time after the prerequisites.')
  action = 'onboarding.task-rescheduled'
 } else {
  insist(input.action === 'complete', 'Choose an onboarding action.')
  completeTask(schedule, taskId, 'internal', stamp)
  action = 'onboarding.internal-task-completed'
 }
 const revision=id()
 await commitProject(db, actor, accountId, input.accountRevision, action, [
  fence,
  ...(actor.door?[guard(db,'NOT EXISTS(SELECT 1 FROM buoy_onboarding_grants WHERE project_id=? AND revoked_at IS NULL AND expires_at>?)',row.id,Date.now())]:[]),
  stmt(db, 'UPDATE buoy_onboarding_projects SET revision=?,document=? WHERE id=?', revision, JSON.stringify(schedule), row.id),
 ])
 return {id:row.id, revision}
}

export const onboardingApi = new Hono<{Bindings:Bindings; Variables:{actor:Actor}}>()
onboardingApi.get('/api/buoy/accounts/:id/onboarding', async c =>
 c.json(await onboardingState(c.env.DB, c.get('actor'), c.req.param('id'))))
onboardingApi.post('/api/buoy/accounts/:id/onboarding', async c =>
 c.json(await createProject(c.env.DB, c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw)), 201))
onboardingApi.post('/api/buoy/accounts/:id/onboarding/:project/action', async c =>
 c.json(await updateProject(c.env.DB, c.get('actor'), c.req.param('id'), c.req.param('project'), await jsonBody(c.req.raw))))
