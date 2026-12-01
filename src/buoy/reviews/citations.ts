import {account} from '../accounts'
import {auditIfChanged, auditRecord} from '../audit-records'
import {authority, date, guard, id, insist, now, requirePerson, stmt, text, type Actor} from '../core'

export interface CitationDocument {
 source: string
 consent: 'confirmed'
 lines: {number: number; text: string}[]
 title: string
 dueDate: string
}
export interface MeetingCitation extends CitationDocument {
 id: string
 meetingId: string
 accountRevision: string | null
 recordedBy: string
 recordedAt: string
 taskId: string | null
}

export async function reviewCitations(db: D1Database, reviewId: string): Promise<MeetingCitation[]> {
 const {results} = await stmt(db, `SELECT c.id, c.meeting_id AS meetingId, c.document, c.account_revision AS accountRevision, c.recorded_by AS recordedBy,
   c.recorded_at AS recordedAt, c.task_id AS taskId FROM buoy_meeting_citations c
   JOIN buoy_review_meetings m ON m.id=c.meeting_id WHERE m.review_id=? ORDER BY c.recorded_at,c.id`, reviewId)
  .all<Omit<MeetingCitation,keyof CitationDocument> & {document: string}>()
 return results.map(({document, ...row}) => ({...row, ...JSON.parse(document) as CitationDocument}))
}

function selectedEvidence(input: Record<string, unknown>): CitationDocument {
 insist(input.consent === 'confirmed', 'Confirm consent to retain the selected meeting lines.')
 insist(typeof input.excerpt === 'string' && input.excerpt.length <= 20000, 'Paste a meeting excerpt of up to 20,000 characters.')
 const excerpt = input.excerpt.split(/\r\n|[\r\n]/)
 const numbers = input.lineNumbers
 insist(Array.isArray(numbers) && numbers.length >= 1 && numbers.length <= 20 &&
  new Set(numbers).size === numbers.length, 'Select between 1 and 20 distinct lines.')
 const lines = numbers.map(number => {
  insist(Number.isInteger(number) && number >= 1 && number <= excerpt.length, 'Each line number must exist in the pasted excerpt.')
  return {number: number as number, text: excerpt[number - 1]}
 }).sort((a,b) => a.number - b.number)
 insist(lines.some(line => line.text.trim()), 'Select at least one line containing text.')
 return {source: text(input.source, 'Excerpt source', 300), consent: input.consent, lines,
  title: text(input.title, 'Follow-up title', 500), dueDate: date(input.dueDate, 'Follow-up due date')}
}

const clearGuards = (db: D1Database) => db.prepare('DELETE FROM buoy_assertions')
export async function attachCitation(db: D1Database, actor: Actor, accountId: string, meetingId: string, input: Record<string, unknown>) {
 requirePerson(actor)
 const key = text(input.operationKey, 'Operation key', 36)
 insist(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(key), 'Use a UUID for the operation key.')
 const document = JSON.stringify(selectedEvidence(input))
 insist(await stmt(db, 'SELECT 1 FROM buoy_review_meetings WHERE id=? AND account_id=?', meetingId, accountId).first(), 'Meeting unavailable.', 404)
 await db.batch([authority(db, actor, true),
  stmt(db, `INSERT INTO buoy_meeting_citations(id,meeting_id,document,recorded_by,recorded_at,account_revision)
   VALUES(?,?,?,?,?,(SELECT revision FROM buoy_accounts WHERE id=?)) ON CONFLICT(id) DO NOTHING`, key, meetingId, document, actor.id, now(), accountId),
  auditIfChanged(db, actor, 'meeting.citation-attached', 'citation:'+key),
  guard(db, 'EXISTS(SELECT 1 FROM buoy_meeting_citations WHERE id=? AND meeting_id=? AND document=? AND recorded_by=?)', key, meetingId, document, actor.id),
  clearGuards(db)])
 return {id: key}
}

export function meetingTask(db: D1Database, current: Awaited<ReturnType<typeof account>>, actor: Actor,
 task: {title: string; dueDate: string}, taskId: string, preparedBy: string, preparedAt: string, approvedAt: string) {
 const proposalId = id()
 return [
  stmt(db, `INSERT INTO buoy_proposals(id,account_id,kind,account_revision,snapshot,payload,status,prepared_by,prepared_at,approved_by,approved_at)
   VALUES(?,?,'playbook',?,?,?,'approved',?,?,?,?)`, proposalId, current.id, current.revision, JSON.stringify(current),
   JSON.stringify({title: task.title, dueDate: task.dueDate, priority:'medium', type:'general'}), 'person:'+preparedBy, preparedAt, 'person:'+actor.id, approvedAt),
  stmt(db, `INSERT INTO buoy_tasks(id,account_id,proposal_id,title,due_date,owner_id,priority,type)
   VALUES(?,?,?,?,?,COALESCE((SELECT owner_id FROM buoy_account_owners WHERE account_id=?),?),'medium','general')`,
   taskId, current.id, proposalId, task.title, task.dueDate, current.id, actor.id),
 ]
}

export async function decideCitation(db: D1Database, actor: Actor, accountId: string, key: string, input: Record<string, unknown>) {
 requirePerson(actor)
 insist(input.action === 'approve' || input.action === 'discard', 'Choose approve or discard.')
 const row = await stmt(db, `SELECT c.*,m.review_id FROM buoy_meeting_citations c JOIN buoy_review_meetings m
  ON m.id=c.meeting_id WHERE c.id=? AND m.account_id=?`, key, accountId)
  .first<{document:string; account_revision:string|null; task_id:string|null; recorded_by:string; recorded_at:string; review_id:string}>()
 insist(row, 'Meeting citation unavailable.', 404)
 if (row.task_id) {
  insist(input.action === 'approve', 'This follow-up was already approved.', 409)
  await db.batch([authority(db, actor, true), clearGuards(db)])
  return {taskId: row.task_id}
 }
 const statements = [authority(db, actor, true), guard(db, 'EXISTS(SELECT 1 FROM buoy_meeting_citations WHERE id=? AND task_id IS NULL)', key)]
 if (input.action === 'discard') {
  statements.push(guard(db, 'NOT EXISTS(SELECT 1 FROM buoy_review_hold_dependencies WHERE review_id=?)', row.review_id),
   stmt(db, 'DELETE FROM buoy_meeting_citations WHERE id=?', key), auditRecord(db, actor, 'meeting.citation-discarded', 'citation:'+key))
  await db.batch([...statements, clearGuards(db)])
  return {discarded:true}
 }
 const current = await account(db, accountId)
 insist(current.revision === row.account_revision, 'Account evidence changed. Propose a new follow-up from the meeting.', 409)
 insist(current.revision === input.accountRevision, 'Account changed. Reload the timeline before approving.', 409)
 const taskId = id(), task = JSON.parse(row.document) as CitationDocument
 await db.batch([...statements, guard(db, 'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)', accountId, current.revision),
  ...meetingTask(db, current, actor, task, taskId, row.recorded_by, row.recorded_at, now()),
  stmt(db, 'UPDATE buoy_meeting_citations SET task_id=? WHERE id=?', taskId, key),
  stmt(db, 'UPDATE buoy_accounts SET revision=? WHERE id=?', id(), accountId),
  auditRecord(db, actor, 'meeting.follow-up-approved', 'citation:'+key), clearGuards(db)])
 return {taskId}
}
