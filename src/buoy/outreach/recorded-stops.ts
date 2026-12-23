import {accountAudit} from '../audit-records'
import {authority,insist,now,stmt,text,type Actor} from '../core'
import type {MoveInRecord} from '../migrate/carried'
import {addresses,addressKey,nameKey,plainAddress} from '../migrate/addresses'
import {STOP_KIND,stopKeys} from './stops'

/** The one-way form of every address and name that must get no mail, whoever recorded it. */
export const STOPS_SQL=`SELECT address_hash AS hash FROM buoy_mail_optouts UNION SELECT 'cut:'||address_hash FROM buoy_mail_optouts WHERE ${STOP_KIND}='moved-in'
  UNION SELECT address_hash FROM buoy_outreach WHERE response='stop' AND address_hash IS NOT NULL
  UNION SELECT address_hash FROM buoy_delegated_plays WHERE response='stop' AND address_hash IS NOT NULL`

/** People brought over, with a stop shown as it is in force now, not only as the export once said it. */
export async function currentStops(db:D1Database){
 const stops=new Set((await db.prepare(STOPS_SQL).all<{hash:string}>()).results.map(row=>row.hash))
 return (accountId:string,moveIn:MoveInRecord):MoveInRecord=>stops.size?{...moveIn,contacts:moveIn.contacts.map(contact=>contact.mail==='stopped'
  ||!stopKeys(contact.email).some(key=>stops.has(key))&&!stops.has(nameKey(accountId,contact.name))?contact:{...contact,mail:'stopped'})}:moveIn
}

const reason='told'
/** A customer told a colleague that they want no mail. Whoever hears it records it, and it holds at once. */
export async function recordStop(db:D1Database,actor:Actor,accountId:string,input:Record<string,unknown>){
 insist(actor.kind==='person','A staff session is required.',403)
 insist(Object.keys(input).every(key=>['name','email'].includes(key)),'Give the name and, if you know it, the address.')
 const name=text(input.name,'Name',200),given=input.email?plainAddress(input.email):''
 insist(given!==null,'Enter one email address, with nothing else, or leave it empty.')
 const row=await stmt(db,"SELECT json_extract(document,'$.moveIn') AS moveIn FROM buoy_accounts WHERE id=?",accountId).first<{moveIn:string|null}>()
 insist(row,'Customer not found.',404)
 // Whoever has this name or address here, brought over or recorded in Buoy, is stopped by both, so it holds at every customer.
 const key=nameKey(accountId,name),same=(contact:{name:string;email:string|null})=>nameKey(accountId,contact.name)===key||!!given&&addresses(contact.email).includes(given)
 const moved=((JSON.parse(row.moveIn??'null') as MoveInRecord|null)?.contacts??[]).filter(same)
 const recorded=(await stmt(db,`SELECT p.id,p.name,json_extract(v.document,'$.email') AS email FROM buoy_customer_people p JOIN buoy_customer_memberships m ON m.person_id=p.id
  LEFT JOIN buoy_customer_values v ON v.person_id=p.id WHERE m.account_id=?`,accountId).all<{id:string;name:string;email:string|null}>()).results.filter(same)
 insist(given||moved.length||recorded.length,'Nobody at this customer is recorded under that name. Write the name as it stands on this page, or add their email address.')
 const people=[...moved,...recorded],emails=[...(given?[given]:[]),...people.flatMap(contact=>addresses(contact.email))]
 const keys=[...new Set([key,...people.map(contact=>nameKey(accountId,contact.name)),...emails.map(addressKey)])]
 await db.batch([
  authority(db,actor),
  stmt(db,`INSERT INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at) SELECT k.value,NULL,'${reason}',? FROM json_each(?) k
   WHERE NOT EXISTS(SELECT 1 FROM buoy_mail_optouts x WHERE x.address_hash=k.value AND x.reason='${reason}')`,now(),JSON.stringify(keys)),
  // A person recorded here stays stopped under another name or address as well.
  stmt(db,`INSERT OR IGNORE INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at) SELECT ?,p.value,'${reason}',? FROM json_each(?) p`,key,now(),JSON.stringify(recorded.map(contact=>contact.id))),
  ...accountAudit(db,actor,accountId,'outreach.stop-recorded'),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 return {name}
}
