import {Hono} from 'hono'
import type {Bindings} from '../auth.server'
import {digest,jsonBody} from './access'
import {auditIfChanged} from './audit-records'
import {date,guard,id,insist,now,stmt,text,type Actor} from './core'
import {readableIds,roleAccess,roleFence,scopeFence,scopeImage,type RoleAccess} from './roles/access'
import {localTime} from './settings'

const contactMembership = `SELECT 1 FROM buoy_customer_people p JOIN buoy_customer_memberships m ON m.person_id=p.id
 WHERE m.account_id=? AND p.id=? AND p.kind='contact'`
// Keep the historical meeting with its account after unlinking a contact.
// Only show the contact's current name to accounts they still belong to.
const currentContact = `LEFT JOIN buoy_customer_people p ON p.id=m.contact_id AND p.kind='contact'
 AND EXISTS(SELECT 1 FROM buoy_customer_memberships cm WHERE cm.person_id=p.id AND cm.account_id=m.account_id)`
const contactName = "COALESCE(p.name,'Former account contact') AS contactName"

// Owners and admins can manage any account. A named same-team manager can
// read meetings in a direct report's book, using the same rule as CSM home.
const managedBy = `EXISTS(SELECT 1 FROM buoy_people p
 JOIN oa_operators staff ON staff.id=p.person_id AND staff.status='active'
 CROSS JOIN buoy_team_settings s CROSS JOIN json_each(s.document,'$.teams') t
 WHERE p.person_id=o.owner_id AND p.manager_id=?
 AND ? IN (SELECT value FROM json_each(t.value,'$.personIds'))
 AND p.person_id IN (SELECT value FROM json_each(t.value,'$.personIds')))`
const meetingScope = `SELECT a.id, o.owner_id=? AS assigned, ${managedBy} AS managed
 FROM buoy_accounts a LEFT JOIN buoy_account_owners o ON o.account_id=a.id WHERE a.id=?`
const managesAll = (actor:Actor)=>['owner','admin'].includes(actor.role)

export const supportsScopedMeetings = (role:RoleAccess)=>!role.stale&&role.commercial==='full'&&['csm','cs-manager'].includes(role.roleId)

export async function meetingReadScope(db:D1Database,actor:Actor,accountId:string,role:RoleAccess){
 const image=role.restricted&&supportsScopedMeetings(role)?await scopeImage(db):null
 if(role.restricted&&(!image||!readableIds(image.value,actor,role).includes(accountId)))return null
 const args=[actor.id,actor.id,actor.id,accountId]
 const scope=await stmt(db,meetingScope,...args).first<{assigned:number|null;managed:number}>()
 insist(scope,'Account not found.',404)
 const canManage=managesAll(actor)||scope.assigned===1
 const canReadManaged=(!role.restricted||role.roleId==='cs-manager')&&scope.managed===1
 if(!canManage&&!canReadManaged)return null
 const fences=[roleFence(db,actor,role),guard(db,`EXISTS(SELECT 1 FROM (${meetingScope})
  WHERE ? OR assigned=1 OR (? AND managed=1))`,...args,managesAll(actor)?1:0,!canManage&&canReadManaged?1:0)]
 if(image)fences.push(scopeFence(db,image))
 return {canManage,fences,scoped:role.restricted}
}

async function meetingAccess(db:D1Database,actor:Actor,accountId:string,write=false){
 const scope=await meetingReadScope(db,actor,accountId,await roleAccess(db,actor))
 insist(scope&&(!write||scope.canManage),'This meeting is outside your assigned book or workspace authority.',403)
 return scope
}

export type Meeting = {id:string;accountId:string;contactId:string;contactName:string;title:string;startsAt:string;status:'scheduled'|'logged';notes:string}

export type HomeMeeting = Pick<Meeting,'id'|'accountId'|'contactName'|'title'|'startsAt'|'status'>&{accountName:string}

export async function meetingsToday(db:D1Database,actor:Actor,ownerId:string,on:string,timeZone:string|null,
 scope?:{role:RoleAccess;image:Awaited<ReturnType<typeof scopeImage>>;bookIds:string[]}){
 const role=scope?.role??await roleAccess(db,actor)
 insist(!role.restricted||(scope&&supportsScopedMeetings(role)),'Native meetings require workspace access.',403)
 const day=Date.parse(on),dayMs=86400000
 const lower=new Date(day-dayMs).toISOString(),upper=new Date(day+2*dayMs).toISOString()
 const fences=[roleFence(db,actor,role),...(scope?[scopeFence(db,scope.image)]:[])]
 const result=await db.batch<HomeMeeting>([
  ...fences,
  stmt(db,`SELECT m.id,m.account_id AS accountId,json_extract(a.document,'$.name') AS accountName,
   ${contactName},m.title,m.starts_at AS startsAt,m.status
   FROM buoy_meetings m JOIN buoy_accounts a ON a.id=m.account_id
   JOIN buoy_account_owners o ON o.account_id=a.id ${currentContact}
   WHERE o.owner_id=? AND m.starts_at>=? AND m.starts_at<?
   AND (? OR o.owner_id=? OR (? AND ${managedBy}))
   ${scope?'AND m.account_id IN(SELECT value FROM json_each(?))':''}
   ORDER BY m.starts_at,m.id`,ownerId,lower,upper,managesAll(actor)?1:0,actor.id,
   !role.restricted||role.roleId==='cs-manager'?1:0,actor.id,actor.id,...(scope?[JSON.stringify(scope.bookIds)]:[])),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 return result[fences.length].results.filter(meeting=>localTime(timeZone,new Date(meeting.startsAt)).date===on)
}

export async function accountMeetings(db:D1Database,actor:Actor,accountId:string,selectedId?:string){
 const {canManage,fences,scoped}=await meetingAccess(db,actor,accountId)
 const columns=`m.id,m.account_id AS accountId,m.contact_id AS contactId,${contactName},
  m.title,m.starts_at AS startsAt,m.status,m.notes`
 const from=`FROM buoy_meetings m ${currentContact} WHERE m.account_id=?`
 const [records,selection,contacts,tasks,renewal]= (await db.batch([
  ...fences,
  stmt(db,`SELECT ${columns} ${from} ORDER BY m.starts_at DESC,m.id LIMIT 100`,accountId),
  stmt(db,`SELECT ${columns} ${from} AND m.id=?`,accountId,selectedId??null),
  stmt(db,`SELECT p.id,p.name FROM buoy_customer_people p JOIN buoy_customer_memberships m ON m.person_id=p.id
   WHERE m.account_id=? AND p.kind='contact' ORDER BY p.name,p.id`,accountId),
  ...(selectedId&&scoped?[
   stmt(db,`SELECT title,due_date AS dueDate FROM buoy_tasks WHERE account_id=? AND completed_at IS NULL ORDER BY due_date,id`,accountId),
   stmt(db,`SELECT json_extract(document,'$.renewalDate') AS renewalDate,json_extract(document,'$.renewalEvidence') AS renewalEvidence
    FROM buoy_accounts WHERE id=?`,accountId),
  ]:[]),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])).slice(fences.length,-1)
 const selected=selection.results[0] as unknown as Meeting|undefined
 insist(!selectedId||selected,'Meeting not found.',404)
 const brief=tasks&&renewal?{
  tasks:tasks.results as unknown as {title:string;dueDate:string}[],
  renewal:renewal.results[0] as unknown as {renewalDate:string;renewalEvidence:string|null},
 }:null
 return {canManage,records:records.results as unknown as Meeting[],selected:selected??null,contacts:contacts.results as unknown as {id:string;name:string}[],brief}
}

function meetingInstant(value:unknown){
 const stamp=text(value,'Meeting start (UTC)',17)
 insist(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\dZ$/.test(stamp),'Choose a meeting start in UTC.')
 date(stamp.slice(0,10),'Meeting date')
 return new Date(stamp).toISOString()
}

function meetingNotes(value:unknown){
 if(value===undefined||value==='')return ''
 return text(value,'Meeting notes',2000)
}

async function createMeeting(db:D1Database,actor:Actor,accountId:string,input:Record<string,unknown>){
 const {fences}=await meetingAccess(db,actor,accountId,true)
 insist(Object.keys(input).every(key=>['contactId','title','startsAt','status','notes','operationKey'].includes(key)),'Unsupported meeting property.')
 const {status}=input
 insist(status==='scheduled'||status==='logged','Choose Schedule or Log a past meeting.')
 const contactId=text(input.contactId,'Customer contact',100),title=text(input.title,'Meeting title',160)
 const startsAt=meetingInstant(input.startsAt),notes=meetingNotes(input.notes),key=text(input.operationKey,'Operation key',100)
 const hash=await digest(JSON.stringify([contactId,title,startsAt,status,notes]))
 const priorSql='SELECT id,request_hash AS hash FROM buoy_meetings WHERE account_id=? AND operation_key=?'
 const prior=await stmt(db,priorSql,accountId,key).first<{id:string;hash:string}>()
 if(!prior){
  insist(status==='scheduled'?startsAt>now():startsAt<=now(),status==='scheduled'?'Schedule a future meeting.':'Log a meeting that has already started.')
  insist(await stmt(db,contactMembership,accountId,contactId).first(),'Choose a contact currently linked to this account.')
 }else insist(prior.hash===hash,'This operation key already belongs to a different meeting.',409)
 const meetingId=id()
 const rows=await db.batch([
  ...fences,
  guard(db,`EXISTS(${contactMembership}) OR EXISTS(${priorSql})`,accountId,contactId,accountId,key),
  stmt(db,`INSERT INTO buoy_meetings(id,account_id,contact_id,title,starts_at,status,notes,operation_key,request_hash)
   VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,operation_key) DO NOTHING`,meetingId,accountId,contactId,title,startsAt,status,notes,key,hash),
  auditIfChanged(db,actor,'meeting.'+status,'meeting:'+meetingId),
  stmt(db,priorSql,accountId,key),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 const saved=rows.at(-2)!.results[0] as {id:string;hash:string}
 insist(saved.hash===hash,'This operation key already belongs to a different meeting.',409)
 return {id:saved.id,replayed:saved.id!==meetingId}
}

async function logMeeting(db:D1Database,actor:Actor,accountId:string,meetingId:string,input:Record<string,unknown>){
 const {fences}=await meetingAccess(db,actor,accountId,true)
 insist(Object.keys(input).every(key=>key==='notes'),'Unsupported meeting property.')
 const notes=input.notes===undefined?null:meetingNotes(input.notes),stamp=now()
 const rows=await db.batch([
  ...fences,
  stmt(db,`UPDATE buoy_meetings SET status='logged',notes=COALESCE(?,notes)
   WHERE account_id=? AND id=? AND status='scheduled' AND starts_at<=?`,notes,accountId,meetingId,stamp),
  auditIfChanged(db,actor,'meeting.logged','meeting:'+meetingId),
  stmt(db,'SELECT status,notes FROM buoy_meetings WHERE account_id=? AND id=?',accountId,meetingId),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 const saved=rows.at(-2)!.results[0] as Pick<Meeting,'status'|'notes'>|undefined
 insist(saved,'Meeting not found.',404)
 insist(saved.status==='logged','Log a meeting that has already started.')
 insist(notes===null||saved.notes===notes,'This meeting has already been logged.',409)
 return {id:meetingId}
}

export const meetingsApi=new Hono<{Bindings:Bindings;Variables:{actor:Actor}}>()
meetingsApi.get('/api/buoy/accounts/:id/meetings',async c=>c.json(await accountMeetings(c.env.DB,c.get('actor'),c.req.param('id'),c.req.query('meeting'))))
meetingsApi.post('/api/buoy/accounts/:id/meetings',async c=>c.json(await createMeeting(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw)),201))
meetingsApi.put('/api/buoy/accounts/:id/meetings/:meeting',async c=>c.json(await logMeeting(c.env.DB,c.get('actor'),c.req.param('id'),c.req.param('meeting'),await jsonBody(c.req.raw))))
