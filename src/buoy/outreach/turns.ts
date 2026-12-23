import {guard,stmt} from '../core'
import {addressKey,nameKey} from '../migrate/addresses'
import {messageOf,REOPENED} from './joined'
import {outcomeName} from './mail'
import {nextStepFor} from './refusals'
import type {Template} from './receiver'

type Message={deliveryId:string;template:Template;route:string;status:string;reason:string|null;requestedAt:string;response:string|null;respondedAt:string|null
 contactId:string|null;contact:string|null;email:string|null;addressHash:string|null;open:number}
const view=({deliveryId,template,route,status,reason,requestedAt,response,respondedAt}:Message)=>{
 const outcome=outcomeName(status,route)
 return {deliveryId,template,route,status:outcome,reason,requestedAt,response,respondedAt,next:nextStepFor(outcome,route,reason)}
}

/** The messages about one renewal: at most two, and the second only to somebody else. Two renewals that became one bring
 * all of theirs. `other` is the one the next must differ from, and `turn` says which one the next is. Null once two are used. */
export async function messagesAbout(db:D1Database,renewalId:string){
 const all=(await stmt(db,`SELECT o.id AS deliveryId,template,route,status,reason,requested_at AS requestedAt,response,responded_at AS respondedAt,
   contact_id AS contactId,address_hash AS addressHash,${REOPENED} AS open,(SELECT p.name FROM buoy_customer_people p WHERE p.id=contact_id) AS contact,
   (SELECT lower(trim(json_extract(v.document,'$.email'))) FROM buoy_customer_values v WHERE v.person_id=contact_id) AS email
  FROM buoy_outreach o WHERE ${messageOf('?')} ORDER BY requested_at DESC,o.renewal_id IS NULL`,renewalId).all<Message>()).results
 const [latest,...earlier]=all.map(view),used=all.filter(message=>!message.open).reverse(),[other=null]=used
 return {used,other,turn:used.length>1?null:other?2 as const:1 as const,delivery:latest??null,earlier}
}

/** The same record, the same address or the same name. */
export const samePerson=(accountId:string,other:Message,to:{contactId?:string;name:string;addressHash:string|null})=>other.contactId===to.contactId
 ||nameKey(accountId,other.contact??'')===nameKey(accountId,to.name)||!!to.addressHash&&(to.addressHash===other.addressHash||!!other.email&&to.addressHash===addressKey(other.email))

const reasons={
 'first-unknown':'The record of the person who had the first message is gone, so Buoy cannot tell whether this is somebody else. A colleague phones or writes instead.',
 'had-first':'This person had the message about this renewal, and nobody gets two. A second one can only go to another person there, with permission of their own.',
 'older-permission':'This permission is older than the first message about this renewal, or than its answer, and does not cover a second one. If this person should get it, staff record it again on the page in permit.page.',
}
const permittedAt=`(SELECT max(h.recorded_at) FROM buoy_customer_history h WHERE h.person_id=p.id AND h.field_key='renewal_outreach' AND json_extract(h.new_value,'$')=?)`
/** What holds the second message to this person, and the same facts as a condition of the write that claims it. */
export async function secondCheck(db:D1Database,other:Message,to:{accountId:string;contactId:string;permission:string;addressHash:string|null}){
 const row=(await stmt(db,`SELECT p.name,${permittedAt} AS permittedAt FROM buoy_customer_people p WHERE p.id=?`,to.permission,to.contactId).first<{name:string;permittedAt:string|null}>())!
 const since=other.respondedAt&&other.respondedAt>other.requestedAt?other.respondedAt:other.requestedAt
 const held=!other.contactId?'first-unknown':samePerson(to.accountId,other,{...to,name:row.name})?'had-first':(row.permittedAt??'')<=since?'older-permission':null
 return {blocked:held&&reasons[held],
  clear:()=>guard(db,`EXISTS(SELECT 1 FROM (SELECT * FROM buoy_outreach WHERE NOT (${REOPENED})) o JOIN buoy_customer_people f ON f.id=o.contact_id JOIN buoy_customer_people p ON p.id=?
   WHERE o.id=? AND f.id<>p.id AND f.name=? AND p.name=? AND ${permittedAt}>max(o.requested_at,coalesce(o.responded_at,'')))`,to.contactId,other.deliveryId,other.contact,row.name,to.permission)}
}
/** Nobody but `other` was written to about this renewal. Of two sends at once, the later one ends here. */
export const noneSent=(db:D1Database,renewalId:string,other:Message|null)=>
 guard(db,`NOT EXISTS(SELECT 1 FROM buoy_outreach o WHERE ${messageOf('?')} AND NOT (${REOPENED}) AND o.id IS NOT ?)`,renewalId,other?.deliveryId??null)

/** The new message takes the renewal's place: the other one moves beside it, and a refused one beside it is used again. */
export const makeRoom=(db:D1Database,renewalId:string,other:Message|null)=>[
 ...(other?[stmt(db,'UPDATE buoy_outreach SET joined_id=renewal_id,renewal_id=NULL WHERE renewal_id=? AND id=?',renewalId,other.deliveryId)]:[]),
 stmt(db,`UPDATE buoy_outreach SET renewal_id=joined_id,joined_id=NULL WHERE NOT EXISTS(SELECT 1 FROM buoy_outreach WHERE renewal_id=?)
  AND id=(SELECT id FROM buoy_outreach WHERE joined_id=? AND ${REOPENED} ORDER BY requested_at DESC LIMIT 1)`,renewalId,renewalId),
]
/** A refused second message gives the place back to the one that went out. A version that knows one message for each
 * renewal then still sees that one, and does not take the renewal as open to the first person again. */
export const giveBack=(db:D1Database,deliveryId:string,other:Message|null)=>other?[
 stmt(db,`UPDATE buoy_outreach SET joined_id=renewal_id,renewal_id=NULL WHERE id=? AND renewal_id IS NOT NULL AND ${REOPENED}`,deliveryId),
 stmt(db,'UPDATE buoy_outreach SET renewal_id=joined_id,joined_id=NULL WHERE id=? AND joined_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM buoy_outreach p WHERE p.renewal_id=buoy_outreach.joined_id)',other.deliveryId),
]:[]
