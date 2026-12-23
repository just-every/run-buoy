import type {Bindings} from '../../auth.server'
import {sha256,type D1Sql} from '../../modules/import-kit/src/d1/index.ts'
import {auditRecord} from '../audit-records'
import {authority,guard,insist,now,requirePerson,stmt,type Actor} from '../core'
import {addresses,addressKey,plainAddress} from '../migrate/addresses'
import {reviewedRecords} from '../imports/reviewed'
import type {ImportedAccount} from '../imports/validation'
import type {ReviewedRecord} from '../migrate/review'

// A no-mail request from the previous product joins the installation's own
// opt-outs, as the same one-way hash. It has no contact here, so it outlives
// the customer that carried it. This reason is the only kind an owner can lift.
const reason='moved-in'
/** The same person under another or no address, on one account. */
export const nameKey=(accountId:string,name:string)=>sha256('mail-name:'+JSON.stringify([accountId,name.trim().toLowerCase()]))

/** Every request an export carries, by address and by name. */
function stopKeys(records:Pick<ReviewedRecord,'kind'|'payload'>[]){
 const stopped=new Set(records.flatMap(({kind,payload})=>kind==='migration-carried'?(payload as {stops?:string[]}).stops??[]:[]))
 const named=records.flatMap(({kind,payload})=>{
  if(kind!=='customer-account')return []
  const {account}=payload as unknown as {account:ImportedAccount}
  return (account.moveIn?.contacts??[]).filter(contact=>contact.mail==='stopped'||addresses(contact.email).some(email=>stopped.has(addressKey(email))))
   .map(contact=>nameKey(account.id,contact.name))
 })
 return [...stopped,...named]
}
/** Whether an export asks for a stop that is not in force here, such as one the owner lifted. */
export const asksForStop=async(db:D1Database,records:Pick<ReviewedRecord,'kind'|'payload'>[])=>
 !!await stmt(db,'SELECT 1 FROM json_each(?) k WHERE NOT EXISTS(SELECT 1 FROM buoy_mail_optouts x WHERE x.address_hash=k.value) LIMIT 1',JSON.stringify(stopKeys(records))).first()

/** Every request in the reviewed plan, before its first customer arrives. It
 * includes accounts that stay behind and accounts already edited here. */
export async function recordCarriedStops(db:D1Database,owner:D1Sql,planId:string,fingerprint:string){
 const plan=await stmt(db,'SELECT job_id FROM ik_door_plans WHERE id=? AND fingerprint=? AND complete=1',planId,fingerprint).first<{job_id:string|null}>()
 if(!plan||plan.job_id)return
 const keys=stopKeys(await reviewedRecords(db,planId))
 if(!keys.length)return
 await stmt(db,`INSERT INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at)
  SELECT DISTINCT k.value,NULL,'${reason}',? FROM json_each(?) k WHERE (${owner.sql})
  AND NOT EXISTS(SELECT 1 FROM buoy_mail_optouts x WHERE x.address_hash=k.value AND x.reason='${reason}')`,now(),JSON.stringify(keys),...owner.params??[]).run()
}

/** Someone who asked the previous product for no mail may ask for mail again.
 * Only the owner records that. An opt-out given to this installation stays. */
export async function liftCarriedStop(env:Bindings,actor:Actor,input:Record<string,unknown>){
 requirePerson(actor,true)
 insist(Object.keys(input).length===2&&input.confirmed===true,'Give the address, and confirm that this person asked to receive mail again.')
 const db=env.DB,email=plainAddress(input.email)
 insist(email,'Enter one email address, with nothing else.')
 const people=(await stmt(db,`SELECT p.name,m.account_id AS accountId FROM buoy_customer_values v JOIN buoy_customer_people p ON p.id=v.person_id
  JOIN buoy_customer_memberships m ON m.person_id=p.id WHERE lower(trim(json_extract(v.document,'$.email')))=?`,email).all<{name:string;accountId:string}>()).results
 const keys=JSON.stringify([addressKey(email),...people.map(row=>nameKey(row.accountId,row.name))])
 const held=`FROM buoy_mail_optouts WHERE reason='${reason}' AND address_hash IN (SELECT value FROM json_each(?))`
 insist(await stmt(db,'SELECT 1 '+held,keys).first(),'No request from the previous product holds this address.',404)
 await db.batch([
  authority(db,actor,true),guard(db,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')",actor.id),
  stmt(db,'DELETE '+held,keys),
  auditRecord(db,actor,'outreach.moved-in-stop-lifted','installation:outreach','The owner confirmed that this person asked to receive mail again.'),
  stmt(db,'DELETE FROM buoy_assertions')])
 return {lifted:true,optedOutHere:!!await stmt(db,'SELECT 1 FROM buoy_mail_optouts WHERE address_hash=?',addressKey(email)).first()}
}
