import {auditRecord} from '../audit-records'
import {date, id, insist, stmt, type Actor} from '../core'
import {readableIds, roleAccess, roleFence, scopeFence, scopeImage} from '../roles'
import type {Band} from '../scorecards/types'

type Bucket = Band | 'missing'
export const portfolioHealthPath = '/api/buoy/reports/prebuilt/portfolio-health'
export const portfolioHealthBands: {key: Bucket; label: string}[] = [
 {key: 'healthy', label: 'Healthy'}, {key: 'watch', label: 'Watch'}, {key: 'at-risk', label: 'At risk'},
 {key: 'unknown', label: 'Unknown'}, {key: 'missing', label: 'Missing history'},
]
const dayMs = 86_400_000
const utcDay = (millis: number) => new Date(millis).toISOString().slice(0, 10)
const emptyCounts = (): Record<Bucket, number> => ({
 healthy: 0, watch: 0, 'at-risk': 0, unknown: 0, missing: 0,
})

export const canViewPortfolioHealth = (access: Awaited<ReturnType<typeof roleAccess>>) =>
 !access.stale && access.permissions.read !== 'none' && access.permissions.export !== 'none'

function reportingWeeks(query: URLSearchParams) {
 insist([...query.keys()].every(key => ['start', 'end', 'segmentId'].includes(key) && query.getAll(key).length === 1), 'Unsupported or repeated portfolio health filter.')
 const today = utcDay(Date.now())
 const end = date(query.get('end') ?? today, 'End date')
 const start = date(query.get('start') ?? utcDay(Date.parse(end) - 27 * dayMs), 'Start date')
 const first = Date.parse(start), last = Date.parse(end)
 insist(first <= last && end <= today && last - first < 366 * dayMs, 'Choose an inclusive range of up to 366 days ending on or before today.')
 const weeks = []
 for (let from = first; from <= last;) {
  const daysToSunday = (7 - new Date(from).getUTCDay()) % 7
  const through = Math.min(last, from + daysToSunday * dayMs)
  weeks.push({start: utcDay(from), end: utcDay(through), counts: emptyCounts()})
  from = through + dayMs
 }
 return {start, end, segmentId: query.get('segmentId') || null, weeks}
}

export async function portfolioHealth(db: D1Database, actor: Actor, query: URLSearchParams, {recordExport = false} = {}) {
 const access = await roleAccess(db, actor)
 insist(canViewPortfolioHealth(access), 'Your profile cannot access portfolio health reports.', 403)
 const {start, end, segmentId, weeks} = reportingWeeks(query)
 const scope = await scopeImage(db)
 const readable = new Set(readableIds(scope.value, actor, access))
 const team = new Set(scope.value.people.filter(person => person.status === 'active' && person.managerId === actor.id).map(person => person.id))
 const allowed = scope.value.accounts.filter(account => readable.has(account.id) && (
  access.permissions.export === 'own-reports' ? account.ownerId === actor.id :
  access.permissions.export === 'team' ? account.ownerId && team.has(account.ownerId) : true
 )).map(account => account.id)
 const manages = !access.restricted && ['owner', 'admin'].includes(actor.role)
 const members = new Set(scope.value.segments.filter(entry => entry.segmentId === segmentId).map(entry => entry.accountId))
 const accounts = segmentId ? allowed.filter(accountId => members.has(accountId)) : allowed
 const boundaries = weeks.map(week => utcDay(Date.parse(week.end) + dayMs))
 // Each indexed lookup takes the latest retained change before the next UTC day.
 // Role, current membership and the history reads share one database transaction.
 const [, , segments, counts] = await db.batch<{id: string; name: string} | {week: number; band: string | null; count: number}>([
  roleFence(db, actor, access),
  scopeFence(db, scope),
  stmt(db, `SELECT s.id,json_extract(s.document,'$.name') AS name FROM buoy_segments s
   WHERE ? OR EXISTS(SELECT 1 FROM buoy_segment_entries e
    WHERE e.segment_id=s.id AND e.exited_at IS NULL AND e.account_id IN (SELECT value FROM json_each(?)))
   ORDER BY name,s.id`, Number(manages), JSON.stringify(allowed)),
  stmt(db, `SELECT w.key AS week,(
    SELECT json_extract(h.document,'$.band') FROM buoy_scorecard_history h
    WHERE h.account_id=a.value AND h.calculated_at<w.value
    ORDER BY h.calculated_at DESC,h.observed_seq DESC,h.id DESC LIMIT 1
   ) AS band,COUNT(*) AS count
   FROM json_each(?) w CROSS JOIN json_each(?) a GROUP BY week,band`,
   JSON.stringify(boundaries), JSON.stringify(accounts)),
  stmt(db, 'DELETE FROM buoy_assertions'),
 ])
 const options = segments.results as {id: string; name: string}[]
 insist(!segmentId || options.some(segment => segment.id === segmentId), 'Report segment is unavailable in your current scope.', 404)
 for (const {week, band, count} of counts.results as {week: number; band: string | null; count: number}[]) {
  const totals = weeks[week].counts
  const bucket = band && Object.hasOwn(totals, band) ? band as Bucket : 'missing'
  totals[bucket] += count
 }
 if (recordExport) await db.batch([
  roleFence(db, actor, access),
  scopeFence(db, scope),
  auditRecord(db, actor, 'data.exported', 'report:' + id()),
  stmt(db, 'DELETE FROM buoy_assertions'),
 ])
 return {start, end, segmentId, segments: options, accountCount: accounts.length, weeks}
}

export type PortfolioHealth = Awaited<ReturnType<typeof portfolioHealth>>

export function portfolioHealthCsv(report: PortfolioHealth) {
 return [
  ['Week start (UTC)', 'Week end (UTC)', ...portfolioHealthBands.map(band => band.label)].join(','),
  ...report.weeks.map(({start, end, counts}) => [start, end, ...portfolioHealthBands.map(band => counts[band.key])].join(',')),
 ].join('\r\n') + '\r\n'
}
