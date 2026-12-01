import {guard, insist, now, stmt, type Actor} from '../core'
import {STAKEHOLDER_SPONSOR_SQL, type StakeholderSponsorStatus} from '../hierarchy'
import {readableIds, roleAccess, roleFence, scopeFence, scopeImage} from '../roles'
import {sourceFact} from './facts'

export const RENEWAL_SPONSOR_QUESTION = 'Which renewals next quarter have no executive sponsor?'

export function sponsorQuestionQuarter(question: unknown) {
 if (typeof question !== 'string') return
 const normalized = question.trim().toLowerCase().replace(/\s+/g, ' ')
 const match = /^which (?:renewals next quarter|(q[1-4]) renewals) have no executive (?:sponsor|contact)\??$/.exec(normalized)
 if (!match) return
 const today = new Date(now())
 const month = match[1] ? (Number(match[1][1]) - 1) * 3 : (Math.floor(today.getUTCMonth() / 3) + 1) * 3
 const start = new Date(Date.UTC(today.getUTCFullYear(), month, 1))
 const end = new Date(Date.UTC(today.getUTCFullYear(), month + 3, 1))
 return {label: `${start.getUTCFullYear()}-Q${start.getUTCMonth() / 3 + 1}`, start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10)}
}

interface AccountEvidence {id: string; name: string; revision: string; renewalDate: string; sponsorStatus: StakeholderSponsorStatus}

async function sponsorSources(db: D1Database, actor: Actor, settingsRevision: string, accountId?: string) {
 const access = await roleAccess(db, actor)
 insist(!access.stale, 'Role assignment changed with native identity. An administrator must assign it again.', 403)
 const scope = await scopeImage(db)
 const visible = readableIds(scope.value, actor, access)
 const selected = accountId ? visible.filter(id => id === accountId) : visible
 insist(!accountId || selected.length === 1, 'Account unavailable.', 404)
 // Only expose the account-level role status. The hierarchy door still controls access to people and roles.
 const [records] = await db.batch<AccountEvidence>([
  stmt(db, `SELECT a.id,a.revision,json_extract(a.document,'$.name') AS name,
   json_extract(a.document,'$.renewalDate') AS renewalDate,${STAKEHOLDER_SPONSOR_SQL} AS sponsorStatus
   FROM buoy_accounts a WHERE a.id IN (SELECT value FROM json_each(?)) ORDER BY renewalDate,a.id`, JSON.stringify(selected)),
  roleFence(db, actor, access), scopeFence(db, scope),
  guard(db, '(SELECT revision FROM buoy_ai_settings WHERE singleton=1)=?', settingsRevision),
  stmt(db, 'DELETE FROM buoy_assertions'),
 ])
 return records.results
}

function stakeholderFact(account: AccountEvidence) {
 return sourceFact(account, 'stakeholders', {executiveSponsor: account.sponsorStatus})
}

export async function renewalSponsorAnswer(db: D1Database, actor: Actor, settingsRevision: string, quarter: NonNullable<ReturnType<typeof sponsorQuestionQuarter>>, accountId?: string) {
 const records = await sponsorSources(db, actor, settingsRevision, accountId)
 const relevant = records.filter(a => a.renewalDate >= quarter.start && a.renewalDate < quarter.end && a.sponsorStatus !== 'sponsored')
 const entries = await Promise.all(relevant.map(async account => ({
  id: account.id, name: account.name, renewalDate: account.renewalDate, stakeholderStatus: account.sponsorStatus,
  citations: await Promise.all([sourceFact(account, 'renewal', {renewalDate: account.renewalDate}), stakeholderFact(account)]),
 })))
 return {
  kind: 'renewal-sponsors' as const,
  quarter: quarter.label,
  claims: entries.filter(a => a.stakeholderStatus === 'missing'),
  unavailable: entries.filter(a => a.stakeholderStatus === 'unavailable'),
 }
}

export async function renewalSponsorEvidence(db: D1Database, actor: Actor, settingsRevision: string, accountId: string, revision?: string) {
 const [account] = await sponsorSources(db, actor, settingsRevision, accountId)
 const source = await stakeholderFact(account)
 insist(revision === source.revision, 'Supporting record changed. Ask again for current evidence.', 409)
 return {source, interpretation: 'Current customer stakeholder role status. Unavailable means this account has no recorded stakeholder roles.'}
}
