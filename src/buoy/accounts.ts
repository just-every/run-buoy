import {DECISION_DATE,PRIOR_DEFERRALS} from './renewals/deferred'
import {trustNotes} from './trust-notes'
import {COMMUNICATION_SQL,type CommunicationImage} from './ai/communication-health'
import {stripeEvidence} from './billing-evidence'
import {currentScores} from './scorecards'
import {outcomeWords} from './renewals/next-terms'
import {decided,decisionBook,decisionSql} from './renewals/decisions'
import {consumerMeasurements} from './adoption/consumers'
import { canonicalJson } from '../modules/import-kit/src/d1/index.ts'
import { Problem, insist, stmt, guard, commit, id, now, requirePerson, type Actor } from './core'
import { health, noticeDate, outlook, type Account } from './health'
import {commitPrivateTasks,type ApprovalBatch} from './private-task'
import {approvedBy} from './door/approved-by'
import {accountAuthority} from './door/authority'
import {accountAudit} from './audit-records'
import {currentStops} from './outreach/recorded-stops'
import { parseAccounts, notErasedSql } from './imports/index'
import { keepBillingFacts } from './imports/validation'
import { billingConfirmation } from './subscription'
import { latestSentiments, today } from './sentiment'
import { staleness, taskTiming } from './settings'
import { TASKS_SQL, people, taskToday } from './tasks'
import { notifications } from './reminders'
import { prepareInitialValues } from './fields'
import type { Definition } from './fields/model'
import customization from './customization.json'

export async function account(db: D1Database, accountId: string) {
 const row = await stmt(db, 'SELECT * FROM buoy_accounts WHERE id=?', accountId).first<{id: string; document: string; revision: string; created_at: string}>()
 if (!row) throw new Problem(404, 'Account not found.')
 return { ...JSON.parse(row.document) as Account, revision: row.revision }
}
export async function saveAccount(db: D1Database, actor: Actor, input: Record<string, unknown>, accountId?: string, approvalBatch?: ApprovalBatch, ownership: D1PreparedStatement[] = []) {
 if (!actor.door) requirePerson(actor)
 const {revision, customFields, ...native} = input
 insist(accountId === undefined || customFields === undefined, 'Edit custom values through the account fields endpoint.')
 const value = parseAccounts({accounts: [{...native, id: accountId ?? input.id ?? id()}]})[0]
 const statements: D1PreparedStatement[] = []
 if (accountId) {
  const prior = await account(db, accountId)
  keepBillingFacts(value, native, prior)
  if(prior.migrationHealth)value.migrationHealth=prior.migrationHealth
  if(prior.migrationJourneys)value.migrationJourneys=prior.migrationJourneys
  if(prior.moveIn)value.moveIn=prior.moveIn
  insist(revision === prior.revision, 'Account changed. Reload before saving.', 409)
  statements.push(guard(db, 'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)', accountId, prior.revision),
   stmt(db, 'UPDATE buoy_accounts SET document=?,revision=? WHERE id=?', canonicalJson(value), id(), accountId))
 } else {
  const tombstone = notErasedSql(value.id)
  const document = canonicalJson(value), initialRevision = id()
  const fields = customFields === undefined ? null : await prepareInitialValues(db, actor, {id: value.id, name: value.name, revision: initialRevision, document}, customFields)
  statements.push(guard(db, tombstone.sql, ...(tombstone.params ?? [])), guard(db, '(SELECT count(*) FROM buoy_accounts)<500'))
  if (fields) statements.push(fields.fence)
  statements.push(stmt(db, 'INSERT INTO buoy_accounts(id,document,revision,created_at) VALUES(?,?,?,?)', value.id, document, initialRevision, now()))
  if (fields) statements.push(...fields.statements)
 }
 const action = accountId ? 'account.updated' : 'account.created'
 // A delegated agent brings the signed admission for this exact account instead of a staff session.
 if (actor.door) await commitPrivateTasks(db, approvalBatch, [...accountAuthority(db, actor, 'account.save', value.id, accountId ? revision : null),
  ...statements, ...ownership, ...accountAudit(db, actor, value.id, action), stmt(db, 'DELETE FROM buoy_assertions')])
 else await commit(db, actor, value.id, action, statements, true)
 return account(db, value.id)
}

const PICKLIST_SQL = `SELECT d.document, (
 SELECT json_group_object(r.account_id, f.value)
 FROM buoy_field_results r JOIN json_each(r.document) f ON f.key=d.key AND f.type='text'
 ) AS values_json FROM buoy_fields d WHERE d.key=? AND json_extract(d.document,'$.type')='picklist'`

export async function state(db: D1Database, actor: Actor) {
 const taskDay = await taskToday(db)
 const picklistKey = customization.accountPicklist
 const [accounts, proposals, tasks, decisions, answers, picklist] = await db.batch<Record<string, unknown>>([
  db.prepare('SELECT a.document,a.revision,o.owner_id AS ownerId FROM buoy_accounts a LEFT JOIN buoy_account_owners o ON o.account_id=a.id ORDER BY json_extract(a.document,\'$.renewalDate\'),a.id'),
  db.prepare('SELECT id,account_id AS accountId,kind,payload,status,account_revision AS accountRevision,snapshot,prepared_by AS preparedBy,prepared_at AS preparedAt,approved_by AS approvedBy,approved_at AS approvedAt FROM buoy_proposals ORDER BY prepared_at DESC,id'),
  db.prepare(TASKS_SQL).bind(taskDay, taskDay),
  db.prepare(`SELECT d.id,d.account_id AS accountId,d.proposal_id AS proposalId,COALESCE(o.outcome,d.outcome) AS outcome,d.reason,d.evidence,d.renewal_date AS accountDate,d.recorded_by AS recordedBy,d.recorded_at AS recordedAt,
   json_extract(p.payload,'$.renewalId') AS renewalId,${DECISION_DATE} AS renewalDate
   FROM buoy_decisions d LEFT JOIN buoy_decision_outcomes o ON o.decision_id=d.id LEFT JOIN buoy_proposals p ON p.id=d.proposal_id LEFT JOIN buoy_renewals r ON r.id=json_extract(p.payload,'$.renewalId')
   LEFT JOIN (${PRIOR_DEFERRALS}) wait ON wait.record_id=r.id AND d.outcome='deferred' ORDER BY d.recorded_at DESC,d.id`),
  db.prepare(decisionSql()+' AS image'),
  ...(picklistKey ? [stmt(db, PICKLIST_SQL, picklistKey)] : [])])
 const book=decisionBook(JSON.parse(String(answers.results[0].image)))
 const terms=book.terms.filter(t=>t.ambiguous||decided(t))
 const subscriptions = new Map(accounts.results.map(row => {const a = JSON.parse(String(row.document)) as Account; return [a.id, a.subscription] as const}))
 const picklistRow = picklist?.results[0]
 const definition = picklistRow ? JSON.parse(String(picklistRow.document)) as Definition : undefined
 const handovers = (await db.prepare('SELECT account_id AS accountId,from_id AS fromId,to_id AS toId,note,actor_id AS actorId,recorded_at AS recordedAt FROM buoy_handovers ORDER BY recorded_at DESC,id').all()).results
 const classifications=(await db.prepare('SELECT account_id,tier,stage FROM buoy_classifications').all<{account_id:string;tier:string|null;stage:string|null}>()).results
 const memberships=(await db.prepare('SELECT e.account_id AS accountId,s.id,s.document,e.entered_at AS enteredAt FROM buoy_segment_entries e JOIN buoy_segments s ON s.id=e.segment_id WHERE e.exited_at IS NULL').all<{accountId:string;id:string;document:string;enteredAt:string}>()).results
 const communications=JSON.parse((await db.prepare(COMMUNICATION_SQL).first<{snapshot:string}>())?.snapshot??'null') as CommunicationImage
 const notes=await trustNotes(db),approvals=await approvedBy(db),stops=await currentStops(db)
 const sentiments = await latestSentiments(db), limits = await staleness(db), on = today(), adoption = await consumerMeasurements(db,on), scores=await currentScores(db), stripe=new Map((await stripeEvidence(db)).map(r=>[r.accountId,r]))
 return {operator: {id: actor.id, displayName: actor.displayName, role: actor.role}, settings: {staleness: limits, tasks: await taskTiming(db)},
  accountPicklist: picklistRow && definition ? {key: definition.key, label: definition.label, options: definition.options ?? [],
   values: JSON.parse(String(picklistRow.values_json)) as Record<string, string>} : undefined,
  people: await people(db), notifications: await notifications(db, actor),
  accounts: accounts.results.map(row => {const a = JSON.parse(String(row.document)) as Account; const judged = sentiments.get(a.id) ?? null; return {...a, ...(a.moveIn?{moveIn:stops(a.id,a.moveIn)}:{}), tier:classifications.find(c=>c.account_id===a.id)?.tier??null,stage:classifications.find(c=>c.account_id===a.id)?.stage??null,segments:memberships.filter(m=>m.accountId===a.id).map(m=>({id:m.id,name:JSON.parse(m.document).name,enteredAt:m.enteredAt})), revision: row.revision, ownerId: row.ownerId ?? null, handovers: handovers.filter(h=>h.accountId===a.id), health: (()=>{const result=health(a, on, judged, limits, adoption.get(a.id)??[],scores.get(a.id),stripe.get(a.id),communications);return {...result,reasons:[...result.reasons,...notes.get(a.id)??[]]}})(), outlook: outlook(a, on, judged, limits, adoption.get(a.id)??[],scores.get(a.id),stripe.get(a.id),communications), stripeBilling:stripe.get(a.id)??null, noticeDate: noticeDate(a)}}),
  // A prepared outcome says what one yes would do. Null means it is outdated and nobody can approve it any more.
  proposals: await Promise.all(proposals.results.map(async row => {
   const payload = JSON.parse(String(row.payload)), source = row.kind === 'renewal' && row.status === 'prepared' ? accounts.results.find(a => (JSON.parse(String(a.document)) as Account).id === row.accountId) : undefined
   const proposal = {...row, payload, snapshot: JSON.parse(String(row.snapshot))}
   if (!source) return proposal
   const current = {...JSON.parse(String(source.document)) as Account, revision: String(source.revision)}
   return {...proposal, approval: await outcomeWords(db, current, {accountRevision: String(row.accountRevision), payload},terms)}
  })),
  // An approved renewal and what reported billing shows about it stay separate facts.
  // The account date at approval can differ from the linked term. Keep both, and judge billing against the term.
  decisionTerms:terms, decisionConflicts:book.conflicts, tasks: tasks.results, decisions: decisions.results.map((row): Record<string, unknown> => {
   const accountId=String(row.accountId),outcome=String(row.outcome),renewalDate=String(row.renewalDate)
   const conflict=book.contested({accountId,outcome,renewalDate,renewalId:row.renewalId as string|null})
   const sourceGap=outcome!=='deferred'&&row.renewalId?book.sourceIssues.get(String(row.renewalId))?.gap:null
   return {...row,...(conflict?{decisionConflict:true}:{}),...(sourceGap?{sourceGap}:{}),approvedBy:approvals.outcome(row.proposalId),
    billing:billingConfirmation(outcome,renewalDate,subscriptions.get(accountId))}
  })}
}
