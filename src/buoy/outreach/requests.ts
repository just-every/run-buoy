import {accountAudit} from '../audit-records'
import {guard,id,insist,now,object,stmt,text,type Actor} from '../core'
import {readableIds,roleAccess,roleFence,scopeFence,scopeImage} from '../roles/access'
import {mayEditScopedAccount} from '../roles/account-edit'
import {taskAttribution} from '../task-completion'
import {messageOf} from './joined'
import {ledger} from './receiver'
import {stoppedNow,STOPS_SQL} from './recorded-stops'
import {YES_SQL} from './stops'

// A request for contact is the customer's own answer on a renewal or playbook message, whichever way it came in.
// A stop replaces the reply on that message alone. Other requests stay open until somebody records what was done.
// Read the current reply instead of copying it:
// a request from before these records, a new owner and a changed permission all count at once.
// Dealing with it allows no further message. The hold after an answer and every stop stay as they are.
const SAID=`SELECT o.id,r.account_id AS accountId,o.contact_id AS contactId,'renewal' AS message,o.response,o.responded_at AS askedAt
  FROM buoy_outreach o JOIN buoy_renewals r ON ${messageOf('r.id')} WHERE o.response IS NOT NULL
 UNION ALL SELECT d.delivery_id,p.account_id,d.contact_id,'playbook',d.response,d.responded_at
  FROM buoy_delegated_plays d JOIN buoy_playbook_runs p ON p.id=d.run_id WHERE d.response IS NOT NULL`
const ANSWERED='EXISTS(SELECT 1 FROM buoy_contact_answers x WHERE x.delivery_id=s.id AND x.asked_at=s.askedAt)'
const OPEN=`s.response='replied' AND NOT ${ANSWERED}`
const LIMIT=100

export interface ContactRequest {
 id:string;accountId:string;accountName:string;askedAt:string;message:'renewal'|'playbook'
 /** Somebody here wants no mail. Buoy holds every message, and the customer can still be phoned or met. */
 stopped:boolean
 /** Null once this person was removed or belongs to another account. */
 contactName:string|null
 ownerId:string|null;ownerName:string|null;ownerActive:boolean
}
type Row=Omit<ContactRequest,'stopped'|'ownerActive'>&{email:string|null;stopped:number;ownerActive:number|null;total:number}

/** Open requests on these accounts, the longest wait first. The caller decides which accounts and names may be shown. */
export async function openRequests(db:D1Database,accountIds:string[],fences:D1PreparedStatement[]=[],limit=LIMIT){
 const results=await db.batch([...fences,
  stmt(db,`SELECT s.id,s.accountId,json_extract(a.document,'$.name') AS accountName,s.askedAt,s.message,c.name AS contactName,json_extract(v.document,'$.email') AS email,
    w.owner_id AS ownerId,p.display_name AS ownerName,p.status='active' AS ownerActive,count(*) OVER () AS total,
    EXISTS(SELECT 1 FROM (${SAID}) y WHERE y.accountId=s.accountId AND y.response='stop') OR EXISTS(SELECT 1 FROM buoy_mail_optouts z WHERE z.contact_id=s.contactId) AS stopped
   FROM (${SAID}) s JOIN buoy_accounts a ON a.id=s.accountId
   LEFT JOIN buoy_customer_people c ON c.id=s.contactId AND EXISTS(SELECT 1 FROM buoy_customer_memberships m WHERE m.person_id=c.id AND m.account_id=s.accountId)
   LEFT JOIN buoy_customer_values v ON v.person_id=c.id
   LEFT JOIN buoy_account_owners w ON w.account_id=s.accountId LEFT JOIN oa_operators p ON p.id=w.owner_id
   WHERE ${OPEN} AND s.accountId IN (SELECT value FROM json_each(?)) ORDER BY s.askedAt,s.id LIMIT ?`,JSON.stringify(accountIds),limit),
  stmt(db,STOPS_SQL),stmt(db,YES_SQL),
  ...fences.length?[stmt(db,'DELETE FROM buoy_assertions')]:[]])
 const [rows,stops,yes]=results.slice(fences.length).map(result=>result.results) as [Row[],{hash:string}[],{hash:string}[]]
 const held=new Set(stops.map(row=>row.hash)),lifted=new Set(yes.map(row=>row.hash))
 return {omitted:rows.length?rows[0].total-rows.length:0,
  requests:rows.map(({email,total:_,stopped,ownerActive,...row}):ContactRequest=>({...row,ownerActive:!!ownerActive,
   stopped:!!stopped||row.contactName!==null&&stoppedNow(held,lifted,row.accountId,{name:row.contactName,email})}))}
}

/** Whoever may work on this account: owners, administrators, its own current owner, or a profile that may edit it. */
const mayAnswer=(image:Awaited<ReturnType<typeof scopeImage>>['value'],actor:Actor,access:Awaited<ReturnType<typeof roleAccess>>,accountId:string)=>
 ['owner','admin'].includes(actor.role)||(access.restricted?mayEditScopedAccount(image,actor,access,accountId)
  :image.accounts.find(row=>row.id===accountId)?.ownerId===actor.id)

export type OwnRequest=Pick<ContactRequest,'id'|'accountId'|'accountName'|'askedAt'|'message'|'stopped'>&
 {canAnswer:boolean;contactName?:string|null;owner?:{name:string;active:boolean}|null}
/** The open requests a signed-in colleague may see now. An assigned profile gets no names of people, as elsewhere. */
export async function contactRequests(db:D1Database,actor:Actor,accountId?:string){
 insist(actor.kind==='person','A staff session is required.',403)
 const access=await roleAccess(db,actor),image=await scopeImage(db)
 const readable=readableIds(image.value,actor,access).filter(id=>accountId===undefined||id===accountId)
 const {requests,omitted}=await openRequests(db,readable,[roleFence(db,actor,access),scopeFence(db,image)])
 return {omitted,requests:requests.map(({contactName,ownerId,ownerName,ownerActive,...row}):OwnRequest=>({...row,
  canAnswer:mayAnswer(image.value,actor,access,row.accountId),
  ...(access.restricted?{}:{contactName,owner:ownerId===null?null:{name:ownerName!,active:ownerActive}})}))}
}

async function openRequest(db:D1Database,id:string,askedAt:unknown){
 const row=await stmt(db,`SELECT s.accountId,s.response,s.askedAt,${ANSWERED} AS answered FROM (${SAID}) s WHERE s.id=?`,id)
  .first<{accountId:string;response:string;askedAt:string;answered:number}>()
 return {accountId:row?.accountId,check(){
  insist(row,'Request not found.',404)
  insist(row.response!=='stop','The customer has since asked for no more messages, so no request is open on this message.',409)
  insist(row.response==='replied','This customer has no open request.',409)
  insist(!row.answered,'Somebody already recorded what was done for this request.',409)
  insist(row.askedAt===askedAt,'The customer asked again in the meantime. Reload and answer the latest request.',409)
 }}
}
/** What was done, bound to the exact request that was read. */
export function answerWrites(db:D1Database,actor:Actor,request:{id:string;accountId:string;askedAt:string},done:unknown){
 const words=text(done,'What was done',500),at=now()
 return {at,writes:[
  guard(db,`EXISTS(SELECT 1 FROM (${SAID}) s WHERE s.id=? AND s.accountId=? AND s.askedAt=? AND ${OPEN})`,request.id,request.accountId,request.askedAt),
  stmt(db,`INSERT INTO buoy_contact_answers(id,delivery_id,asked_at,account_id,contact_id,done,answered_by,answered_at)
   SELECT ?,s.id,s.askedAt,s.accountId,s.contactId,?,?,? FROM (${SAID}) s WHERE s.id=?`,id(),words,taskAttribution(actor),at,request.id),
  ...accountAudit(db,actor,request.accountId,'outreach.request-answered'),
  stmt(db,'DELETE FROM buoy_assertions'),
 ]}
}
/** For an agent, whose door has already checked the account. */
export async function readOpenRequest(db:D1Database,accountId:string,id:string,askedAt:string){
 const request=await openRequest(db,id,askedAt)
 insist(request.accountId===accountId,'Request not found.',404)
 request.check()
 return {id,accountId,askedAt}
}
export async function answerRequest(db:D1Database,actor:Actor,id:string,input:Record<string,unknown>){
 insist(actor.kind==='person','A staff session is required.',403)
 const {askedAt,done}=object(input)
 insist(Object.keys(input).every(key=>['askedAt','done'].includes(key))&&typeof askedAt==='string','Give askedAt from the request, and what was done.')
 const access=await roleAccess(db,actor),image=await scopeImage(db),request=await openRequest(db,id,askedAt)
 insist(request.accountId!==undefined&&readableIds(image.value,actor,access).includes(request.accountId),'Request not found.',404)
 insist(mayAnswer(image.value,actor,access,request.accountId),'The account’s owner, or an owner or administrator of Buoy, can record this.',403)
 request.check()
 const {at,writes}=answerWrites(db,actor,{id,accountId:request.accountId,askedAt},done)
 await db.batch([roleFence(db,actor,access),scopeFence(db,image),...writes])
 return {id,accountId:request.accountId,answeredAt:at}
}

/** The customer presses the button again after somebody dealt with the first request: it is open once more, from now.
 * While it is still open, another press changes nothing. What was done for the first request stays recorded. */
export async function askAgain(db:D1Database,deliveryId:string,hash:string){
 const {table,column}=ledger(deliveryId),at=now()
 const asked=await stmt(db,`UPDATE ${table} SET responded_at=? WHERE ${column}=? AND reply_hash=? AND response='replied'
  AND EXISTS(SELECT 1 FROM buoy_contact_answers x WHERE x.delivery_id=${table}.${column} AND x.asked_at=${table}.responded_at)`,at,deliveryId,hash).run()
 return asked.meta.changes?at:null
}
