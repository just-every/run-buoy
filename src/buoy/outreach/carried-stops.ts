import type {Bindings} from '../../auth.server'
import type {D1Sql} from '../../modules/import-kit/src/d1/index.ts'
import {auditRecord} from '../audit-records'
import {authority,guard,insist,now,requirePerson,stmt,type Actor} from '../core'
import {nameKey,plainAddress} from '../migrate/addresses'
import {reviewedRecords} from '../imports/reviewed'
import type {ImportedAccount} from '../imports/validation'
import type {ReviewedRecord} from '../migrate/review'
import {askedAgain} from './recorded-stops'
import {ownKeys,recordYes,saidYes,STOP_KIND,stopKeys,STOPS_HELD,yesHashes} from './stops'

// A no-mail request from the previous product joins the installation's own
// opt-outs, as the same one-way hash. It has no contact here, so it outlives
// the customer that carried it. An owner can lift this kind, and a stop that
// was taken from elsewhere. Nobody can lift one given to this installation.
const reason='moved-in'

type Reviewed=Pick<ReviewedRecord,'kind'|'payload'>
/** Every request an export carries, for no mail and for no surveys, by address and by name.
 * An export has no sure day for them, so a yes the owner recorded here is the later word. It stays, and `mailAgain` says whose, unless they said stop again since. */
export async function wishes(db:D1Database,records:(Reviewed&{sourceId?:string})[]){
 const yes=await yesHashes(db),again=await askedAgain(db),stays=new Set(yes),mailAgain:{record:string;contact:string}[]=[]
 const asked=(list:'stops'|'surveyStops',wish:'mail'|'surveys')=>{
  const stopped=new Set(records.flatMap(({kind,payload})=>kind==='migration-carried'?(payload as Partial<Record<typeof list,string[]>>)[list]??[]:[]))
  const named=records.flatMap(({kind,payload,sourceId})=>{
   if(kind!=='customer-account')return []
   const {account}=payload as unknown as {account:ImportedAccount}
   return (account.moveIn?.contacts??[]).filter(contact=>contact[wish]==='stopped'||ownKeys(contact.email).some(key=>stopped.has(key))).flatMap(contact=>{
    if(wish==='surveys'||!saidYes(yes,contact.email))return [nameKey(account.id,contact.name)]
    if(again(account.id,contact))mailAgain.push({record:sourceId??account.id,contact:contact.name})
    ownKeys(contact.email).forEach(key=>stays.add(key))
    return []
   })
  })
  return [...[...stopped].filter(key=>wish==='surveys'||!stays.has(key)),...named]
 }
 return {mail:asked('stops','mail'),surveys:asked('surveyStops','surveys'),mailAgain}
}
/** Whether an export asks for something that is not in force here: no mail, or no surveys. */
export async function asksForStop(db:D1Database,{mail,surveys}:Pick<Awaited<ReturnType<typeof wishes>>,'mail'|'surveys'>){
 return!!await stmt(db,`SELECT 1 FROM json_each(?) k WHERE NOT EXISTS(SELECT 1 FROM buoy_mail_optouts x WHERE x.address_hash=k.value)
  UNION ALL SELECT 1 FROM json_each(?) k WHERE NOT EXISTS(SELECT 1 FROM buoy_survey_stops x WHERE x.key=k.value) LIMIT 1`,JSON.stringify(mail),JSON.stringify(surveys)).first()
}

/** Every request in the reviewed plan, before its first customer arrives. It
 * includes accounts that stay behind and accounts already edited here. */
export async function recordCarriedStops(db:D1Database,owner:D1Sql,planId:string,fingerprint:string){
 const plan=await stmt(db,'SELECT job_id FROM ik_door_plans WHERE id=? AND fingerprint=? AND complete=1',planId,fingerprint).first<{job_id:string|null}>()
 if(!plan||plan.job_id)return
 const {mail,surveys}=await wishes(db,await reviewedRecords(db,planId))
 await db.batch([
  stmt(db,`INSERT INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at)
   SELECT DISTINCT k.value,NULL,'${reason}',? FROM json_each(?) k WHERE (${owner.sql})
   AND NOT EXISTS(SELECT 1 FROM buoy_mail_optouts x WHERE x.address_hash=k.value AND ${STOP_KIND}='${reason}')`,now(),JSON.stringify(mail),...owner.params??[]),
  // A wish for no surveys holds no other mail, so it stands apart.
  stmt(db,`INSERT OR IGNORE INTO buoy_survey_stops(key,recorded_at) SELECT DISTINCT k.value,? FROM json_each(?) k WHERE (${owner.sql})`,now(),JSON.stringify(surveys),...owner.params??[]),
 ])
}

/** Someone who asked the previous product or another tool for no mail may ask
 * for mail again. Only the owner records that, and the day is kept so that an
 * older stop cannot come back. An opt-out given to this installation stays. */
export async function liftCarriedStop(env:Bindings,actor:Actor,input:Record<string,unknown>){
 requirePerson(actor,true)
 insist(Object.keys(input).length===2&&input.confirmed===true,'Give the address, and confirm that this person asked to receive mail again.')
 const db=env.DB,email=plainAddress(input.email)
 insist(email,'Enter one email address, with nothing else.')
 const people=(await stmt(db,`SELECT p.name,m.account_id AS accountId FROM buoy_customer_values v JOIN buoy_customer_people p ON p.id=v.person_id
  JOIN buoy_customer_memberships m ON m.person_id=p.id WHERE lower(trim(json_extract(v.document,'$.email')))=?1
  UNION SELECT json_extract(c.value,'$.name'),a.id FROM buoy_accounts a,json_each(a.document,'$.moveIn.contacts') c WHERE lower(trim(json_extract(c.value,'$.email')))=?1`,email).all<{name:string;accountId:string}>()).results
 // A cut address may be somebody else's own. Such a stop is lifted under the address it was kept for.
 const keys=JSON.stringify([...ownKeys(email),...people.map(row=>nameKey(row.accountId,row.name))])
 const held=`FROM buoy_mail_optouts WHERE ${STOP_KIND} IN ('${reason}','taken') AND address_hash IN (SELECT value FROM json_each(?))`
 insist(await stmt(db,'SELECT 1 '+held,keys).first(),'No request from the previous product or another tool holds this address.',404)
 await db.batch([
  authority(db,actor,true),guard(db,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')",actor.id),
  stmt(db,'DELETE '+held,keys),recordYes(db,actor,email),
  auditRecord(db,actor,'outreach.moved-in-stop-lifted','installation:outreach','The owner confirmed that this person asked to receive mail again.'),
  stmt(db,'DELETE FROM buoy_assertions')])
 return {lifted:true,optedOutHere:!!await stmt(db,STOPS_HELD,JSON.stringify(stopKeys(email))).first()}
}
