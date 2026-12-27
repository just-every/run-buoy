import {billingAccountSignals} from './billing/storage'
import { authority, commit, guard, id, insist, now, stmt, text, usDay, type Actor } from './core'
import { ACTIVE_COLLEAGUE } from './staff'
import { notifications } from './reminders'
import { accountAssessment } from './sentiment'
import type { Account } from './health'
import { majorAmount } from './currencies'
import {commercialFor,readableIds,roleAccess,roleFence,scopeFence,scopeImage,type RoleAccess} from './roles/access'
import {dismissalInput} from './signal-dismissal'

export const NOTICE_TYPES = ['mention', 'assignment', 'signal', 'approval'] as const
export const DEPARTURE_HISTORY_JOIN = `JOIN buoy_hierarchy_history h ON n.source LIKE 'champion-departure:%'
 AND h.id=substr(n.source,length('champion-departure:')+1) AND h.account_id=n.account_id
 AND json_type(h.new_value,'$.championDeparture')='object'`
export const DEPARTURE_DISMISSAL_JOIN = 'LEFT JOIN buoy_champion_departure_dismissals cd ON cd.notice_id=n.id'
const departureDismissal = "CASE WHEN cd.notice_id IS NOT NULL THEN json_object('reason',cd.reason,'until',cd.until,'createdAt',cd.created_at) END"
const parseDismissal = <T extends {dismissal:string|null}>(row:T) => ({...row,dismissal:row.dismissal?JSON.parse(row.dismissal) as ReturnType<typeof dismissalInput>:null})
export type NoticeType = typeof NOTICE_TYPES[number]
export type Preferences = {frequency: 'off' | 'daily' | 'weekly'; modes: Record<NoticeType, 'immediate' | 'digest' | 'none'>; bookCursor: number}
export const personal = (actor: Actor) => insist(actor.kind === 'person', 'Notifications belong to the signed-in person.', 403)
export async function preferences(db: D1Database, personId: string): Promise<Preferences> {
 const row = await stmt(db, 'SELECT frequency,modes,book_cursor AS bookCursor FROM buoy_notification_preferences WHERE person_id=?', personId).first<{frequency: Preferences['frequency']; modes: string; bookCursor: number}>()
 return row ? {...row, modes: JSON.parse(row.modes)} : {frequency: 'off', modes: {mention: 'immediate', assignment: 'immediate', signal: 'immediate', approval: 'immediate'}, bookCursor: 0}
}
export async function setPreferences(db: D1Database, actor: Actor, input: Record<string, unknown>) {
 personal(actor)
 insist(['off','daily','weekly'].includes(String(input.frequency)), 'Choose off, daily or weekly digest.')
 const modes = input.modes as Preferences['modes']
 insist(modes && typeof modes === 'object' && !Array.isArray(modes) && Object.keys(modes).length === NOTICE_TYPES.length && NOTICE_TYPES.every(type => ['immediate','digest','none'].includes(modes[type])), 'Choose immediate, digest-only or no email for each notification type.')
 insist(Object.keys(input).every(key => ['frequency','modes'].includes(key)), 'Only your digest frequency and notification modes can be changed.')
 await db.batch([authority(db, actor), stmt(db, `INSERT INTO buoy_notification_preferences(person_id,frequency,modes,book_cursor) VALUES(?,?,?,(SELECT COALESCE(max(rowid),0) FROM buoy_audit)) ON CONFLICT(person_id) DO UPDATE SET frequency=excluded.frequency,modes=excluded.modes`, actor.id, input.frequency, JSON.stringify(modes)), stmt(db, 'DELETE FROM buoy_assertions')])
 return preferences(db, actor.id)
}
// Personal signals can outlive a request, even before the first mail or digest goes out.
// Give old and new notices the same context without changing the saved event or disclosing later activity.
export const noticeContent=`CASE WHEN n.source GLOB 'outreach-replied:*' THEN 'History · ' || n.title ELSE n.title END AS title,
 n.body || CASE
  WHEN n.source GLOB 'outreach-replied:*' THEN ' Check the account for open requests before acting. A stop on this message withdraws its request.'
  WHEN n.source GLOB 'outreach-stop:*' THEN ' Do not write. This ends any open request on this message alone.'
  ELSE '' END AS body`
const ONBOARDING_NOTICE="(n.source LIKE 'onboarding-task:%' OR n.source LIKE 'onboarding-risk:%')"
async function onboardingInboxScope(db:D1Database,actor:Actor,profile:Awaited<ReturnType<typeof roleAccess>>){
 const image=await scopeImage(db)
 const visible=new Set(readableIds(image.value,actor,profile))
 const accountIds=image.value.accounts.filter(a=>visible.has(a.id)&&commercialFor(profile,actor,a.ownerId)==='full').map(a=>a.id)
 return {accounts:JSON.stringify(accountIds),fences:[roleFence(db,actor,profile),scopeFence(db,image)]}
}
export async function inbox(db: D1Database, actor: Actor) {
 personal(actor)
 const profile=await roleAccess(db,actor)
 if(profile.restricted){
  const scope=await onboardingInboxScope(db,actor,profile)
  const [items]=await db.batch([
   stmt(db,`SELECT n.id,n.type,n.title,n.body,n.created_at AS createdAt,n.read_at AS readAt,n.email,n.account_id AS accountId,
    json_extract(a.document,'$.name') AS accountName FROM buoy_inbox n JOIN buoy_accounts a ON a.id=n.account_id
    WHERE n.person_id=? AND ${ONBOARDING_NOTICE} AND n.account_id IN (SELECT value FROM json_each(?))
    ORDER BY n.created_at DESC,n.id`,actor.id,scope.accounts),
   ...scope.fences,stmt(db,'DELETE FROM buoy_assertions')
  ])
  return {items:[...items.results,...(await departureInbox(db,actor,profile)).items],scoped:true}
 }
 const {results} = await stmt(db, `SELECT n.id,n.type,${noticeContent},n.created_at AS createdAt,n.read_at AS readAt,n.email,n.account_id AS accountId,json_extract(a.document,'$.name') AS accountName,r.rule_id AS adoptionRuleId,h.id AS departureId,e.id AS expansionId,
  COALESCE(${departureDismissal},CASE WHEN d.rule_id IS NOT NULL THEN json_object('reason',d.reason,'until',d.until,'createdAt',d.created_at) END) AS dismissal
  FROM buoy_inbox n JOIN buoy_accounts a ON a.id=n.account_id
  LEFT JOIN buoy_adoption_alert_notices r ON r.notice_id=n.id
  LEFT JOIN buoy_account_owners o ON o.account_id=n.account_id
  LEFT JOIN buoy_expansions e ON e.notice_id=n.id AND (o.owner_id=n.person_id OR ? IN ('owner','admin'))
  LEFT JOIN buoy_adoption_dismissals d ON d.rule_id=r.rule_id AND d.account_id=r.account_id AND d.person_id=r.person_id
  LEFT ${DEPARTURE_HISTORY_JOIN}
  ${DEPARTURE_DISMISSAL_JOIN}
  WHERE n.person_id=? AND (n.source NOT LIKE 'champion-departure:%' OR h.id IS NOT NULL) ORDER BY n.created_at DESC,n.id`, actor.role, actor.id).all<Record<string,unknown>&{dismissal:string|null}>()
 const billingSources=await billingAccountSignals(db)
 const sourceNotices=(await stmt(db,"SELECT n.id,n.title,n.body,n.created_at AS createdAt,n.read_at AS readAt,c.name AS connectionName,n.connection_id AS connectionId FROM buoy_connection_notices n JOIN buoy_connections c ON c.id=n.connection_id JOIN oa_operators o ON o.id=n.person_id WHERE n.person_id=? AND o.status='active' AND o.role IN ('owner','admin') ORDER BY n.created_at DESC,n.id",actor.id).all()).results
 return {sourceNotices,items: results.map(row=>({...parseDismissal(row),sourceConfidence:row.type==='signal'&&!row.departureId?billingSources.get(String(row.accountId))?.reason??null:null})), reminders: await notifications(db, actor), preferences: await preferences(db, actor.id), digests: (await stmt(db, 'SELECT id,period,frequency,email FROM buoy_digests WHERE person_id=? ORDER BY created_at DESC', actor.id).all()).results}
}
type DepartureNotice={id:string;departureId:string;accountId:string;accountName:string;createdAt:string;dismissal:string|null}
export async function departureInbox(db:D1Database,actor:Actor,access:RoleAccess){
 const scope=await scopeImage(db),ids=JSON.stringify(readableIds(scope.value,actor,access))
 const [,,result]=await db.batch<DepartureNotice>([
  roleFence(db,actor,access),scopeFence(db,scope),
  stmt(db,`SELECT n.id,h.id AS departureId,n.account_id AS accountId,json_extract(a.document,'$.name') AS accountName,n.created_at AS createdAt,${departureDismissal} AS dismissal
   FROM buoy_inbox n ${DEPARTURE_HISTORY_JOIN} JOIN buoy_accounts a ON a.id=n.account_id ${DEPARTURE_DISMISSAL_JOIN}
   WHERE n.person_id=? AND n.account_id IN(SELECT value FROM json_each(?)) ORDER BY n.created_at DESC,n.id`,actor.id,ids),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 return {items:result.results.map(parseDismissal)}
}
const departureNoticeIdentity = `SELECT n.account_id AS accountId
 FROM buoy_inbox n ${DEPARTURE_HISTORY_JOIN} WHERE n.id=? AND n.person_id=?`
export async function dismissDepartureAlert(db:D1Database,actor:Actor,noticeId:string,input:Record<string,unknown>,profile?:RoleAccess){
 personal(actor)
 const notice=await stmt(db,departureNoticeIdentity,noticeId,actor.id).first<{accountId:string}>()
 if(!notice)return null
 const access=profile??await roleAccess(db,actor),scope=await scopeImage(db)
 insist(readableIds(scope.value,actor,access).includes(notice.accountId),'Departure alert not found.',404)
 const dismissal=dismissalInput(input)
 await commit(db,actor,notice.accountId,'signal.dismissed',[
  roleFence(db,actor,access),scopeFence(db,scope),
  guard(db,`EXISTS(${departureNoticeIdentity} AND n.account_id=?)`,noticeId,actor.id,notice.accountId),
  stmt(db,`INSERT INTO buoy_champion_departure_dismissals(notice_id,reason,until,created_at) VALUES(?,?,?,?)
   ON CONFLICT(notice_id) DO UPDATE SET reason=excluded.reason,until=excluded.until,created_at=excluded.created_at`,noticeId,dismissal.reason,dismissal.until,dismissal.createdAt),
 ])
 return {id:noticeId,dismissal}
}
export async function departureEvidence(db:D1Database,actor:Actor,accountId:string,departureId:string){
 personal(actor)
 const access=await roleAccess(db,actor),scope=await scopeImage(db)
 insist(readableIds(scope.value,actor,access).includes(accountId),'Account not found.',404)
 const account=scope.value.accounts.find(row=>row.id===accountId)!
 // Free-text evidence can contain commercial information. A recipient with
 // narrower field access can still read the confirmation and its timestamp.
 const showEvidence=commercialFor(access,actor,account.ownerId)==='full'
 const [,,evidence]=await db.batch<{id:string;recordedAt:string;evidence:string|null}>([
  roleFence(db,actor,access),scopeFence(db,scope),
  stmt(db,`SELECT h.id,h.recorded_at AS recordedAt,CASE WHEN ? THEN h.source END AS evidence
   FROM buoy_inbox n ${DEPARTURE_HISTORY_JOIN} WHERE n.person_id=? AND n.account_id=? AND h.id=?`,
  Number(showEvidence),actor.id,accountId,departureId),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 const result=evidence.results[0]
 insist(result,'Departure evidence not found.',404)
 return result
}
export function championDepartureNotice(db:D1Database,accountId:string,csmId:string,departureId:string,at:string){
 return [
  guard(db,`EXISTS(SELECT 1 FROM buoy_account_owners a JOIN oa_operators o ON o.id=a.owner_id AND o.status='active' WHERE a.account_id=? AND a.owner_id=?)`,accountId,csmId),
  stmt(db,`INSERT INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at,email)
   VALUES(?,?,?,'signal',?,'Champion departure confirmed','Review the account evidence. A follow-up playbook has started.',?,'none')`,id(),csmId,accountId,'champion-departure:'+departureId,at),
 ]
}
export async function markRead(db: D1Database, actor: Actor, noticeId: string) {
 personal(actor)
 const profile=await roleAccess(db,actor)
 if(profile.restricted){
  const scope=await onboardingInboxScope(db,actor,profile)
  const [changed]=await db.batch([
   stmt(db,`UPDATE buoy_inbox AS n SET read_at=COALESCE(read_at,?) WHERE id=? AND person_id=?
    AND ${ONBOARDING_NOTICE} AND account_id IN (SELECT value FROM json_each(?))`,now(),noticeId,actor.id,scope.accounts),
   ...scope.fences,stmt(db,'DELETE FROM buoy_assertions')
  ])
  insist(changed.meta.changes===1,'Notification not found.',404)
  return {id:noticeId,read:true}
 }
 const changed = await db.batch([stmt(db, "UPDATE buoy_inbox SET read_at=COALESCE(read_at,?) WHERE id=? AND person_id=? AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active')", now(), noticeId, actor.id, actor.id),stmt(db, "UPDATE buoy_connection_notices SET read_at=COALESCE(read_at,?) WHERE id=? AND person_id=? AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role IN ('owner','admin'))",now(),noticeId,actor.id,actor.id)])
 insist(changed.reduce((sum,r)=>sum+r.meta.changes,0) === 1, 'Notification not found.', 404)
 return {id: noticeId, read: true}
}
export async function mention(db: D1Database, actor: Actor, accountId: string, input: Record<string, unknown>) {
 personal(actor)
 const personId = text(input.personId, 'Person to mention', 100), note = text(input.note, 'Mention note', 1000), noticeId = id()
 await commit(db, actor, accountId, 'account.mentioned', [guard(db, ACTIVE_COLLEAGUE, personId), guard(db, 'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=?)', accountId),
  stmt(db, "INSERT INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at) VALUES(?,?,?,'mention',?,?,?,?)", noticeId, personId, accountId, `mention:${noticeId}`, `${actor.displayName} mentioned you`, note, now())])
 return {id: noticeId}
}
type Assessment = Awaited<ReturnType<typeof accountAssessment>>

// Workspace reads the band at index 1. Keep observation dates, freshness warnings
// and calculation timestamps in the explanation, outside the risk identity.
function riskFingerprint(ownerId: string, account: Account, {result, billing, reasons, stripe, card, notes}: Assessment) {
 const {invoice, invoiceReasons} = billing
 const failed = account.billing?.failedPayment
 const communication = result.communication
 return JSON.stringify([ownerId, result.status, {
  invoice: invoice && invoiceReasons.length ? [invoice.reference, invoice.currency, invoice.balanceMinor, invoice.dueDate,
   invoice.status === 'overdue', failed && [failed.on, failed.reason]] : null,
  other: reasons.slice(invoiceReasons.length),
  stripe: stripe?.document?.risks.map(r => [r.kind, r.reference, r.currency, r.amountMinor]),
  scorecard: card && [card.versionId, card.selectedSegment, card.band, card.score,
   card.breakdown.map(m => [m.key, m.rawValue, m.score, m.effectiveWeight, m.missingTreatment])],
  adoption: result.adoptionMeasures?.filter(m => m.enabled && m.health).map(m => [m.ruleId, m.reason]),
  communication: communication && [communication.band, communication.score, communication.month, communication.themes.map(t => t.theme)],
  notes
 }])
}

// Older jobs stored the displayed reasons. Compare the complete previous state
// for this recipient, including independent risks, before adopting the new format.
function sameLegacyAlert(previous: string, ownerId: string, account: Account, {result, billing}: Assessment) {
 let saved: unknown
 try { saved = JSON.parse(previous) } catch { return false }
 if (!Array.isArray(saved) || saved[0] !== ownerId || saved[1] !== result.status || !Array.isArray(saved[2])) return false
 const {invoice, invoiceReasons, check} = billing
 const open = invoice && `${invoice.currency} ${majorAmount(invoice.balanceMinor, invoice.currency)}`
 const overdue = invoice && `${open} overdue in ${invoice.reference}.`
 // .46 could call this same balance overdue solely because the due day
 // passed. Reclassifying it as a check must not repeat an independent alert.
 const prior: string[] = saved[2].filter(line => !check || line !== overdue)
 const current = check && prior.length === result.reasons.length - 1 ? result.reasons.filter(r => r !== check) : result.reasons
 if (prior.length !== current.length) return false
 return current.every((line, index) => {
  const old = prior[index]
  if (old === line) return true
  if (!invoice || typeof old !== 'string' || (!invoiceReasons.includes(line) && line !== check)) return false
  const {reference, dueDate} = invoice
  // Match the entire old line, including any dates or punctuation in user text.
  const dated = (before: string, after: string) => old.startsWith(before) && old.endsWith(after)
   && /^\d{4}-\d{2}-\d{2}$/.test(old.slice(before.length, -after.length))
  if (line === check) return dated('Check billing. The last observation on ', ` showed ${open} open, due ${dueDate} (${reference}).`)
  const failed = account.billing?.failedPayment
  if (failed && line === invoiceReasons[0]) {
   const prefix = `Payment failed ${usDay(failed.on)} (${failed.reason}): ${open} open in ${reference}`
   return old === prefix + '.' || dated(prefix + ' as of ', `, due ${dueDate}.`)
  }
  return old === overdue || dated(`${open} was overdue as of `, ` (due ${dueDate}) in ${reference}.`)
 })
}

/** Current health alerts, one per changed risk state and recipient. SIGNAL-001
 * must use this inbox before adding configurable signals. No source is invented. */
export async function recordHealthAlerts(db: D1Database) {
 const rows = (await db.prepare("SELECT a.id,a.document,o.owner_id AS ownerId FROM buoy_accounts a JOIN buoy_account_owners o ON o.account_id=a.id JOIN oa_operators p ON p.id=o.owner_id AND p.status='active' ORDER BY a.id").all<{id: string; document: string; ownerId: string}>()).results
 for (const row of rows) {
  const account = JSON.parse(row.document) as Account
  const assessment = await accountAssessment(db, account), h = assessment.result
  const fingerprint = riskFingerprint(row.ownerId, account, assessment)
  const previous = await stmt(db, 'SELECT fingerprint FROM buoy_alert_state WHERE account_id=?', row.id).first<{fingerprint: string}>()
  if (previous?.fingerprint === fingerprint) continue
  if (previous && sameLegacyAlert(previous.fingerprint, row.ownerId, account, assessment)) {
   await stmt(db, 'UPDATE buoy_alert_state SET fingerprint=? WHERE account_id=? AND fingerprint=?', fingerprint, row.id, previous.fingerprint).run()
   continue
  }
  const at = now(), key = id()
  await db.batch([
   stmt(db, `INSERT INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at) SELECT ?,?,?,'signal',?,'Account at risk',?,? WHERE ?='at-risk' AND NOT EXISTS(SELECT 1 FROM buoy_alert_state WHERE account_id=? AND fingerprint=?)`, key, row.ownerId, row.id, `health:${key}`, h.reasons.join(' '), at, h.status, row.id, fingerprint),
   stmt(db, 'INSERT INTO buoy_alert_state(account_id,fingerprint) VALUES(?,?) ON CONFLICT(account_id) DO UPDATE SET fingerprint=excluded.fingerprint', row.id, fingerprint)])
 }
}
