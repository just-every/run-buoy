import { Hono } from 'hono'
import type { Bindings } from '../../auth.server'
import { jsonBody } from '../access'
import { accountAudit } from '../audit-records'
import { guard, id, insist, stmt, type Actor } from '../core'
import { roleAccess, roleFence } from '../roles/access'

const STAGES = ['identified', 'qualified', 'proposal', 'won', 'lost'] as const
type Stage = typeof STAGES[number]
interface Expansion {
 id: string
 accountId: string
 accountName: string
 ownerId: string
 stage: Stage
 expectedArrMinor: number | null
 currency: string
 revision: string
 noticeId: string
 signalName: string
 signalEvidence: string
 createdAt: string
}

const managesExpansions = (actor: Actor) => actor.role === 'owner' || actor.role === 'admin'
async function expansionAccess(db: D1Database, actor: Actor) {
 const access = await roleAccess(db, actor)
 insist(!access.restricted, 'The expansion pipeline requires a native staff role.', 403)
 return access
}

async function expansionState(db: D1Database, actor: Actor) {
 const access = await expansionAccess(db, actor)
 const [, rows] = await db.batch<Expansion>([
  roleFence(db, actor, access),
  stmt(db, `SELECT e.id,e.account_id AS accountId,json_extract(a.document,'$.name') AS accountName,
   e.owner_id AS ownerId,e.stage,e.expected_arr_minor AS expectedArrMinor,e.currency,e.revision,
   e.notice_id AS noticeId,n.title AS signalName,n.body AS signalEvidence,e.created_at AS createdAt
   FROM buoy_expansions e JOIN buoy_accounts a ON a.id=e.account_id JOIN buoy_inbox n ON n.id=e.notice_id
   WHERE ?=1 OR e.owner_id=? ORDER BY e.created_at DESC,e.id`, managesExpansions(actor) ? 1 : 0, actor.id),
  stmt(db, 'DELETE FROM buoy_assertions'),
 ])
 return {
  stages: STAGES,
  records: rows.results.map(record => ({...record, source: 'cs-sourced' as const, kind: 'seats' as const})),
 }
}
export type ExpansionState = Awaited<ReturnType<typeof expansionState>>

async function saveExpansion(db: D1Database, actor: Actor, recordId: string, input: Record<string, unknown>) {
 const access = await expansionAccess(db, actor)
 const manages = managesExpansions(actor) ? 1 : 0
 const row = await stmt(db, 'SELECT account_id AS accountId,revision FROM buoy_expansions WHERE id=? AND (?=1 OR owner_id=?)',
  recordId, manages, actor.id).first<{accountId: string; revision: string}>()
 insist(row, 'Expansion opportunity not found.', 404)
 insist(row.revision === input.revision, 'Expansion opportunity changed. Reload before saving.', 409)
 insist(Object.keys(input).every(key => ['revision', 'stage', 'expectedArrMinor'].includes(key)), 'Unsupported expansion update property.')
 const {stage, expectedArrMinor} = input
 insist(STAGES.includes(stage as Stage), 'Choose an expansion stage.')
 insist(expectedArrMinor === null || (typeof expectedArrMinor === 'number' && Number.isSafeInteger(expectedArrMinor) && expectedArrMinor >= 0),
  'Enter a nonnegative whole amount in minor units, or leave it unestimated.')
 await db.batch([
  roleFence(db, actor, access),
  guard(db, 'EXISTS(SELECT 1 FROM buoy_expansions WHERE id=? AND revision=? AND (?=1 OR owner_id=?))', recordId, row.revision, manages, actor.id),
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
