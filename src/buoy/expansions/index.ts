import { Hono } from 'hono'
import type { Bindings } from '../../auth.server'
import { jsonBody } from '../access'
import { accountAudit } from '../audit-records'
import { guard, id, insist, stmt, type Actor } from '../core'
import { commercialFor, readableIds, roleAccess, roleFence, scopeFence, scopeImage } from '../roles/access'

const STAGES = ['identified', 'qualified', 'proposal', 'won', 'lost'] as const
type Stage = typeof STAGES[number]
interface Expansion {
 id: string
 accountId: string
 accountName: string
 ownerId: string | null
 ownerName: string | null
 stage: Stage
 expectedArrMinor: number | null
 currency: string
 revision: string
 noticeId: string
 signalName: string
 signalEvidence: string
 createdAt: string
 originalNotice: boolean
}

async function expansionAccess(db: D1Database, actor: Actor) {
 const access = await roleAccess(db, actor)
 insist(!access.restricted || (!access.stale && ['all', 'own-shared', 'scope'].includes(access.permissions.read)
  && ['full', 'own'].includes(access.permissions.commercialRead)
  && access.commercial === 'full' && access.roleCommercial === 'full'),
  'The expansion pipeline requires access to commercial details.', 403)
 const scope = await scopeImage(db)
 const visible = new Set(readableIds(scope.value, actor, access))
 const team = new Set(scope.value.people.filter(person => person.status === 'active' && person.managerId === actor.id).map(person => person.id))
 const privileges = new Map(scope.value.accounts.flatMap(({id, ownerId}) => {
  if (!visible.has(id) || commercialFor(access, actor, ownerId) !== 'full') return []
  const own = ownerId === actor.id, onTeam = ownerId !== null && team.has(ownerId)
  if (!access.restricted) {
   if (actor.role === 'member' && !own) return []
   return [[id, {canEditStage: true, canEditArr: true}] as const]
  }
  const {edit, commercialEdit} = access.permissions
  return [[id, {
   canEditStage: edit === 'all' || (edit === 'own' && own) || (edit === 'team' && onTeam),
   canEditArr: commercialEdit === 'all' || (commercialEdit === 'team' && onTeam),
  }] as const]
 }))
 return {privileges, fences: [roleFence(db, actor, access), scopeFence(db, scope)]}
}

async function expansionState(db: D1Database, actor: Actor) {
 const {privileges, fences} = await expansionAccess(db, actor)
 const rows = await db.batch<Expansion>([
  ...fences,
  stmt(db, `SELECT e.id,e.account_id AS accountId,json_extract(a.document,'$.name') AS accountName,
   o.owner_id AS ownerId,p.display_name AS ownerName,e.stage,e.expected_arr_minor AS expectedArrMinor,e.currency,e.revision,
   e.notice_id AS noticeId,n.title AS signalName,n.body AS signalEvidence,e.created_at AS createdAt,n.person_id=? AS originalNotice
   FROM buoy_expansions e JOIN buoy_accounts a ON a.id=e.account_id JOIN buoy_inbox n ON n.id=e.notice_id
   LEFT JOIN buoy_account_owners o ON o.account_id=e.account_id
   LEFT JOIN oa_operators p ON p.id=o.owner_id AND p.status='active'
   WHERE e.account_id IN (SELECT value FROM json_each(?)) ORDER BY e.created_at DESC,e.id`,
  actor.id, JSON.stringify([...privileges.keys()])),
  stmt(db, 'DELETE FROM buoy_assertions'),
 ])
 return {
  stages: STAGES,
  records: rows[fences.length].results.map(record => ({
   ...record, originalNotice: Boolean(record.originalNotice), ...privileges.get(record.accountId)!,
   source: 'cs-sourced' as const, kind: 'seats' as const,
  })),
 }
}
export type ExpansionState = Awaited<ReturnType<typeof expansionState>>

async function saveExpansion(db: D1Database, actor: Actor, recordId: string, input: Record<string, unknown>) {
 const {privileges, fences} = await expansionAccess(db, actor)
 const row = await stmt(db, 'SELECT account_id AS accountId,revision,stage,expected_arr_minor AS expectedArrMinor FROM buoy_expansions WHERE id=?',
  recordId).first<{accountId: string; revision: string; stage: Stage; expectedArrMinor: number | null}>()
 const rights = row && privileges.get(row.accountId)
 insist(row && rights, 'Expansion opportunity not found.', 404)
 insist(Object.keys(input).every(key => ['revision', 'stage', 'expectedArrMinor'].includes(key)), 'Unsupported expansion update property.')
 const editStage = Object.hasOwn(input, 'stage'), editArr = Object.hasOwn(input, 'expectedArrMinor')
 insist(editStage || editArr, 'Choose a stage or amount to update.')
 insist((!editStage || rights.canEditStage) && (!editArr || rights.canEditArr), 'This edit is outside your current expansion permissions.', 403)
 insist(row.revision === input.revision, 'Expansion opportunity changed. Reload before saving.', 409)
 const stage = editStage ? input.stage : row.stage, expectedArrMinor = editArr ? input.expectedArrMinor : row.expectedArrMinor
 insist(STAGES.includes(stage as Stage), 'Choose an expansion stage.')
 insist(expectedArrMinor === null || (typeof expectedArrMinor === 'number' && Number.isSafeInteger(expectedArrMinor) && expectedArrMinor >= 0),
  'Enter a nonnegative whole amount in minor units, or leave it unestimated.')
 await db.batch([
  ...fences,
  guard(db, 'EXISTS(SELECT 1 FROM buoy_expansions WHERE id=? AND revision=?)', recordId, row.revision),
  stmt(db, 'UPDATE buoy_expansions SET stage=?,expected_arr_minor=?,revision=? WHERE id=?', stage, expectedArrMinor, id(), recordId),
  ...accountAudit(db, actor, row.accountId, 'expansion.pipeline-changed'),
  stmt(db, 'DELETE FROM buoy_assertions'),
 ])
 return {id: recordId}
}

export const expansionsApi = new Hono<{Bindings: Bindings; Variables: {actor: Actor}}>()
expansionsApi.get('/api/buoy/expansions', async c => c.json(await expansionState(c.env.DB, c.get('actor'))))
expansionsApi.put('/api/buoy/expansions/:id', async c => c.json(
 await saveExpansion(c.env.DB, c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw))))
