import {auditIfChanged} from './audit-records'
import {date,guard,insist,now,stmt,text,type Actor} from './core'
import {localTime,taskTiming} from './settings'

type Contact = {id:string;name:string}
export interface Meeting {
 id:string
 accountId:string
 accountName:string
 contactId:string
 contactName:string
 title:string
 startsAt:string
 loggedAt:string|null
}
const records = `SELECT m.id,m.account_id AS accountId,json_extract(a.document,'$.name') AS accountName,
 m.contact_id AS contactId,p.name AS contactName,m.title,m.starts_at AS startsAt,m.logged_at AS loggedAt
 FROM buoy_customer_meetings m JOIN buoy_accounts a ON a.id=m.account_id JOIN buoy_customer_people p ON p.id=m.contact_id`

// Recheck the active operator, role overlay and current book at each source.
export function meetingAccess(account: string, managed = true) {
 return `EXISTS(SELECT 1 FROM oa_operators viewer LEFT JOIN buoy_account_owners book ON book.account_id=${account}
 WHERE viewer.id=? AND viewer.status='active' AND (viewer.role IN ('owner','admin') OR
 (viewer.role='member' AND NOT EXISTS(SELECT 1 FROM buoy_role_assignments r WHERE r.person_id=viewer.id)
 AND (book.owner_id=viewer.id ${managed ? `OR EXISTS(
  SELECT 1 FROM buoy_people report JOIN oa_operators csm ON csm.id=report.person_id
  WHERE report.person_id=book.owner_id AND report.manager_id=viewer.id AND csm.status='active'
  AND EXISTS(SELECT 1 FROM buoy_team_settings s,json_each(s.document,'$.teams') team
   WHERE s.singleton=1 AND viewer.id IN (SELECT value FROM json_each(team.value,'$.personIds'))
   AND csm.id IN (SELECT value FROM json_each(team.value,'$.personIds'))))` : ''}))))`
}

async function accountAccess(db:D1Database,actor:Actor,accountId:string,write=false) {
 insist(actor.kind==='person','Meetings require a staff session.',403)
 const row=await stmt(db,`SELECT ${meetingAccess('a.id',!write)} AS allowed FROM buoy_accounts a WHERE a.id=?`,actor.id,accountId).first<{allowed:number}>()
 insist(row,'Account not found.',404)
 insist(row.allowed,'Customer meetings are outside your current book.',403)
}

export async function accountMeetings(db:D1Database,actor:Actor,accountId:string,selected?:string) {
 await accountAccess(db,actor,accountId)
 const [meetings,contacts,canWrite]=await db.batch<Record<string,unknown>>([
  stmt(db,`${records} WHERE m.account_id=? AND ${meetingAccess('m.account_id')}
   AND (? IS NULL OR m.id=?) ORDER BY (m.logged_at IS NOT NULL),m.starts_at DESC,m.id LIMIT 50`,accountId,actor.id,selected??null,selected??null),
  stmt(db,`SELECT p.id,p.name FROM buoy_customer_people p JOIN buoy_customer_memberships m ON m.person_id=p.id
   WHERE m.account_id=? AND p.kind='contact' AND ${meetingAccess('m.account_id',false)} ORDER BY p.name,p.id`,accountId,actor.id),
  stmt(db,`SELECT ${meetingAccess('a.id',false)} AS allowed FROM buoy_accounts a WHERE a.id=?`,actor.id,accountId),
 ])
 if(selected)insist(meetings.results.length,'Meeting not found in this account.',404)
 return {records:meetings.results as unknown as Meeting[],contacts:contacts.results as unknown as Contact[],
  canWrite:!!canWrite.results[0]?.allowed,timeZone:(await taskTiming(db)).timeZone??'UTC'}
}

export async function todayMeetings(db:D1Database,actor:Actor,target:string,on:string,zone:string|null) {
 // The local day can overlap the adjacent UTC dates at either end.
 const start=new Date(Date.parse(on)-86400000).toISOString()
 const end=new Date(Date.parse(on)+2*86400000).toISOString()
 const rows=await stmt(db,`${records} JOIN buoy_account_owners o ON o.account_id=m.account_id
  WHERE o.owner_id=? AND m.logged_at IS NULL AND m.starts_at>=? AND m.starts_at<?
  AND ${meetingAccess('m.account_id')} ORDER BY m.starts_at,m.id`,target,start,end,actor.id).all<Meeting>()
 return {records:rows.results.filter(row=>localTime(zone,new Date(row.startsAt)).date===on),timeZone:zone??'UTC'}
}

export async function createMeeting(db:D1Database,actor:Actor,accountId:string,input:Record<string,unknown>) {
 await accountAccess(db,actor,accountId,true)
 insist(Object.keys(input).every(key=>['operationKey','title','contactId','startsAt','status'].includes(key)),'Unsupported meeting property.')
 const key=text(input.operationKey,'Operation key',36)
 insist(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(key),'Use a meeting operation UUID.')
 const title=text(input.title,'Meeting title',160),contact=text(input.contactId,'Account contact',100)
 const start=text(input.startsAt,'Meeting start (UTC)',17)
 insist(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\dZ$/.test(start),'Enter a valid meeting date and time in UTC.')
 date(start.slice(0,10),'Meeting date')
 const startsAt=new Date(start).toISOString(),stamp=now()
 insist(input.status==='scheduled'||input.status==='logged','Choose whether to schedule or log the meeting.')
 const loggedAt=input.status==='logged'?stamp:null
 if(loggedAt)insist(startsAt<=stamp,'A meeting can be logged after it starts.')
 await db.batch([
  guard(db,`EXISTS(SELECT 1 FROM buoy_accounts a WHERE a.id=? AND ${meetingAccess('a.id',false)})`,accountId,actor.id),
  guard(db,`EXISTS(SELECT 1 FROM buoy_customer_memberships m JOIN buoy_customer_people p ON p.id=m.person_id
   WHERE m.account_id=? AND m.person_id=? AND p.kind='contact')`,accountId,contact),
  guard(db,`NOT EXISTS(SELECT 1 FROM buoy_customer_meetings WHERE id=?) OR
   EXISTS(SELECT 1 FROM buoy_customer_meetings WHERE id=? AND account_id=? AND contact_id=? AND title=? AND starts_at=?
   AND (? IS NULL OR logged_at IS NOT NULL))`,key,key,accountId,contact,title,startsAt,loggedAt),
  stmt(db,`INSERT INTO buoy_customer_meetings(id,account_id,contact_id,title,starts_at,logged_at)
   VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,key,accountId,contact,title,startsAt,loggedAt),
  auditIfChanged(db,actor,loggedAt?'meeting.logged':'meeting.scheduled','meeting:'+key),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 return {id:key}
}

export async function logMeeting(db:D1Database,actor:Actor,accountId:string,meetingId:string) {
 await accountAccess(db,actor,accountId,true)
 const row=await stmt(db,'SELECT starts_at AS startsAt FROM buoy_customer_meetings WHERE account_id=? AND id=?',accountId,meetingId).first<{startsAt:string}>()
 insist(row,'Meeting not found in this account.',404)
 const stamp=now()
 insist(row.startsAt<=stamp,'A meeting can be logged after it starts.')
 await db.batch([
  guard(db,`EXISTS(SELECT 1 FROM buoy_customer_meetings m WHERE m.account_id=? AND m.id=? AND m.starts_at<=?
   AND ${meetingAccess('m.account_id',false)})`,accountId,meetingId,stamp,actor.id),
  stmt(db,'UPDATE buoy_customer_meetings SET logged_at=? WHERE account_id=? AND id=? AND logged_at IS NULL',stamp,accountId,meetingId),
  auditIfChanged(db,actor,'meeting.logged','meeting:'+meetingId),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 return {id:meetingId}
}
