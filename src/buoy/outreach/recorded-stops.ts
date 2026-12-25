import type {Bindings} from '../../auth.server'
import {accountAudit} from '../audit-records'
import {authority,insist,now,stmt,text,type Actor} from '../core'
import type {MoveInRecord} from '../migrate/carried'
import {addresses,addressKey,nameKey,plainAddress} from '../migrate/addresses'
import {relayStops,stopAddress} from './company-stops'
import {keepStops,saidYes,STOP_KIND,stopKeys,yesHashes} from './stops'

/** The one-way form of every address and name that must get no mail, whoever recorded it. */
export const STOPS_SQL=`SELECT address_hash AS hash FROM buoy_mail_optouts UNION SELECT 'cut:'||address_hash FROM buoy_mail_optouts WHERE ${STOP_KIND}='moved-in'
  UNION SELECT address_hash FROM buoy_outreach WHERE response='stop' AND address_hash IS NOT NULL
  UNION SELECT address_hash FROM buoy_delegated_plays WHERE response='stop' AND address_hash IS NOT NULL`

/** Whether somebody brought over is stopped now: by a stop in force here, or by the export's own word, which a later yes takes back. */
export const stoppedNow=(stops:ReadonlySet<string>,yes:ReadonlySet<string>,accountId:string,{name,email,mail}:{name:string;email:string|null;mail?:string})=>
 [nameKey(accountId,name),...stopKeys(email)].some(key=>stops.has(key))||mail==='stopped'&&!saidYes(yes,email)
/** Whether somebody the export says wants no mail asked for mail again here, and has not said stop since. */
export async function askedAgain(db:D1Database){
 const stops=new Set((await db.prepare(STOPS_SQL).all<{hash:string}>()).results.map(row=>row.hash)),yes=await yesHashes(db)
 return (accountId:string,{name,email}:{name:string;email:string|null})=>saidYes(yes,email)&&!stoppedNow(stops,yes,accountId,{name,email})
}
/** People brought over, with a stop shown as it is in force now, not only as the export once said it. */
export async function currentStops(db:D1Database){
 const stops=new Set((await db.prepare(STOPS_SQL).all<{hash:string}>()).results.map(row=>row.hash)),yes=await yesHashes(db)
 return (accountId:string,moveIn:MoveInRecord):MoveInRecord=>({...moveIn,contacts:moveIn.contacts.map(contact=>({...contact,mail:stoppedNow(stops,yes,accountId,contact)?'stopped' as const:'not-stopped' as const}))})
}

/** A customer told a colleague that they want no mail. Whoever hears it records it, and it holds at once.
 * It is a stop like any other: read out by day and place, told to the relay, and later than one kept before. */
export async function recordStop(env:Bindings,actor:Actor,accountId:string,input:Record<string,unknown>){
 const db=env.DB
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
 const people=[...moved,...recorded],relay=!!relayStops(env),said={at:now()}
 const emails=new Set([...(given?[given]:[]),...people.flatMap(contact=>addresses(contact.email))].map(email=>stopAddress(email)??email))
 const {keep,tidy}=keepStops(db,'told',[
  ...[...emails].map(email=>({key:addressKey(email),sure:true,reason:{...said,...(relay?{tell:email}:{})}})),
  ...[...new Set([key,...people.map(contact=>nameKey(accountId,contact.name))])].map(key=>({key,sure:true,reason:{...said,name:1 as const}})),
  // A person recorded here stays stopped under another name or address as well.
  ...recorded.map(contact=>({key,contact:contact.id,sure:true,reason:{...said,name:1 as const,contact:1 as const}})),
 ])
 await db.batch([
  authority(db,actor),keep,tidy,
  ...accountAudit(db,actor,accountId,'outreach.stop-recorded'),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 return {name}
}
