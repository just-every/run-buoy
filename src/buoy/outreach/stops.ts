import type {Bindings} from '../../auth.server'
import {identity} from '../audit-records'
import {authority,insist,now,stmt,type Actor} from '../core'
import {addresses,addressKey,cutAddresses,nameKey} from '../migrate/addresses'
import {readStops,relayStops,RELAY_STOPS,stopAddress,STOPS_AT_ONCE,type Stop} from './company-stops'

// Everybody who said stop, in buoy_mail_optouts, by one-way hash. `reason` is a
// plain word from the triggers and the move-in, or a JSON record of the kind,
// the day and the words. `seq` counts the stops whose address Buoy still holds,
// in the order it could first name them. Readers and the relay follow that count.
// Somebody who says stop again later is counted again, after everybody else, and
// their earlier record leaves the count. A record without a day of its own, such
// as a moved-in one, never counts as later.
// `tell` is the address of a stop for somebody Buoy does not know, only until the
// company's relay has heard of it. `told` marks it from then on.
const SETTING='mail-stops',YES='mail-yes:',RELAY='The company’s mail relay'
const document=`iif(json_valid(reason),reason,json_object('from',reason))`
/** The kind of a stop: a customer's own, told to a colleague, taken from elsewhere, moved in, or the relay's. */
export const STOP_KIND=`json_extract(${document},'$.from')`
const time=`coalesce(json_extract(${document},'$.at'),recorded_at)`,sure=`(json_extract(${document},'$.at') IS NOT NULL OR ${STOP_KIND}='stop')`
/** The record that speaks for a person: the latest with a day of its own, or else the first. */
const LAST=`ORDER BY ${sure} DESC,iif(${sure},${time},'') DESC,rowid LIMIT 1`
const keptTime=(hash:string)=>`(SELECT ${time} FROM buoy_mail_optouts WHERE address_hash=${hash} ${LAST})`
const recorded="strftime('%Y-%m-%dT%H:%M:%fZ','now')"
const words:Record<string,string>={
 stop:'Buoy, an answer to a message',told:'Buoy, told to a colleague','moved-in':'The product used before Buoy',
 ...Object.fromEntries(RELAY_STOPS.map(code=>[code,RELAY])),
}
interface Row {id:number;hash:string;contact:string|null;reason:string;recorded:string}
interface Kept {from:string;at:string;sure:boolean;said_to:string;contact:boolean;name:boolean;seq:number|null;tell:string|null}
function kept({reason,recorded}:Pick<Row,'reason'|'recorded'>):Kept{
 const {from,at,said_to,contact,name,seq,tell}:Partial<Kept>=reason.startsWith('{')?JSON.parse(reason):{from:reason}
 return {from:from!,at:at??recorded,sure:!!at||from==='stop',said_to:said_to??words[from!]??'Buoy',contact:!!contact,name:!!name,seq:seq??null,tell:tell??null}
}

/** Both one-way forms of every address in a field: as SQLite lowers it, and in the one spelling all tools share. */
export const ownKeys=(field:unknown)=>addresses(field).flatMap(email=>[addressKey(email),addressKey(stopAddress(email)??email)])
/** Everything that holds a letter to this field. A cut address counts for a moved-in stop alone: nothing else was ever kept under one. */
export const stopKeys=(field:unknown)=>[...ownKeys(field),...cutAddresses(field).map(email=>'cut:'+addressKey(email))]
/** The records that hold one of these keys, given as a JSON list. */
export const STOPS_HELD=`SELECT y.rowid FROM json_each(?) k JOIN buoy_mail_optouts y ON y.address_hash=substr(k.value,-64) WHERE k.value=y.address_hash OR ${STOP_KIND}='moved-in'`
/** A wish without a day of its own is never given one: it says since when it holds here. */
const told=({at,said_to,sure}:Pick<Kept,'at'|'said_to'|'sure'>)=>`${sure?'They said so on':'No day is known for it, and it holds here since'} ${at.slice(0,10)}: ${said_to}. Nothing was sent.`
/** When and where this person said stop, the last time they did. */
export async function stopWords(db:D1Database,keys:string[],contactId:string|null=null){
 const row=await stmt(db,`SELECT reason,recorded_at AS recorded FROM buoy_mail_optouts WHERE contact_id=? OR rowid IN (${STOPS_HELD}) ${LAST}`,
  contactId,JSON.stringify(keys)).first<Pick<Row,'reason'|'recorded'>>()
 return row&&told(kept(row))
}

/** A stop on a message, before its answer is saved. A receiver finds its own address, so such a stop stays with the contact.
 * `again`: a person can say it once more on the same message. From a receiver that is only a repeated delivery. */
export const keepAnswer=(db:D1Database,table:string,column:string,deliveryId:string,hash:string|null,at:string,said_to:string,again:boolean)=>
 stmt(db,`INSERT INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at)
  SELECT coalesce(d.address_hash,?),d.contact_id,json_object('from','stop','at',?,'said_to',?,'contact',iif(d.address_hash IS NULL,1,0)),${recorded}
  FROM ${table} d WHERE d.${column}=? AND (? IS NULL OR d.reply_hash=?) AND (coalesce(d.response,'')<>'stop' OR ? AND d.contact_id IS NOT NULL)
  ON CONFLICT(address_hash,contact_id) DO UPDATE SET reason=excluded.reason,recorded_at=excluded.recorded_at WHERE json_extract(excluded.reason,'$.at')>${time}`,
  deliveryKey(deliveryId),at,said_to,deliveryId,hash,hash,again?1:0)
const deliveryKey=(id:string)=>addressKey('delivery '+id)

interface Named extends Stop {id:number;from:string;sure:boolean;seq:number|null;tell:string|null}
interface Book {stops:(Named&{seq:number})[];untold:{id:number;email:string;at:string}[];unnamed:Set<string>;last:number;told:number;relay:string|null}
const later=(a:Named,b:Named)=>b.sure&&(!a.sure||b.at>a.at)?b:a
/** Match the one-way records with the addresses Buoy holds now, and count on for those it can name for the first time or who said stop again. */
async function stopBook(db:D1Database):Promise<Book>{
 for(let turn=0;;turn++){
  const [rows,held,contacts,old,setting]=(await db.batch([
   stmt(db,'SELECT rowid AS id,address_hash AS hash,contact_id AS contact,reason,recorded_at AS recorded FROM buoy_mail_optouts ORDER BY rowid'),
   stmt(db,`SELECT person_id AS person,json_extract(document,'$.email') AS email FROM buoy_customer_values WHERE json_type(document,'$.email')='text'
    UNION ALL SELECT NULL,json_extract(c.value,'$.email') FROM buoy_accounts a,json_each(a.document,'$.moveIn.contacts') c
    UNION ALL SELECT NULL,email FROM oa_operators`),
   stmt(db,`SELECT m.account_id AS account,p.name FROM buoy_customer_memberships m JOIN buoy_customer_people p ON p.id=m.person_id
    UNION SELECT a.id,json_extract(c.value,'$.name') FROM buoy_accounts a,json_each(a.document,'$.moveIn.contacts') c`),
   stmt(db,`SELECT id,contact_id AS contact,responded_at AS at FROM buoy_outreach WHERE response='stop' AND address_hash IS NULL
    UNION ALL SELECT delivery_id,contact_id,responded_at FROM buoy_delegated_plays WHERE response='stop' AND address_hash IS NULL`),
   stmt(db,'SELECT value FROM buoy_settings WHERE key=?',SETTING),
  ])).map(result=>result.results) as [Row[],{person:string|null;email:string|null}[],{account:string;name:string}[],{id:string;contact:string|null;at:string}[],{value:string}[]]
  const state=JSON.parse(setting[0]?.value??'{}') as {seq?:number;told?:number;relay?:string}
  const hashes=new Set(rows.map(row=>row.hash))
  // A stop from before Buoy kept these records, on a message without an address of its own.
  const answered=old.map(({id,...rest})=>({key:deliveryKey(id),...rest})),missing=answered.filter(({key})=>!hashes.has(key))
  // Its record can be older than the contact that 0107 found for the message.
  const contactOf=new Map(answered.map(({key,contact})=>[key,contact]))

  const byHash=new Map<string,string>(),byCut=new Map<string,string>(),byPerson=new Map<string,string>()
  for(const {person,email:field} of held)for(const written of addresses(field)){
   const email=stopAddress(written)
   if(!email)continue
   for(const key of ownKeys(written))byHash.set(key,email)
   for(const cut of cutAddresses(written))byCut.set(addressKey(cut),email)
   if(person&&!byPerson.has(person))byPerson.set(person,email)
  }
  const nameHolds=new Set(rows.length?contacts.map(({account,name})=>nameKey(account,name)):[])
  const named:Named[]=[],untold:Book['untold']=[],unnamed=new Set<string>(),gone:number[]=[]
  for(const row of rows){
   const {contact,name,...said}=kept(row),person=row.contact??contactOf.get(row.hash)
   const email=byHash.get(row.hash)??(said.from==='moved-in'?byCut.get(row.hash):undefined)??(contact&&person?byPerson.get(person):undefined)
   if(email)named.push({id:row.id,email,...said})
   else{
    // The same person by name on one account is held here, and is not one more address.
    if(!name&&!nameHolds.has(row.hash))unnamed.add(row.hash)
    if(said.seq!==null)gone.push(row.id)
    if(said.tell)untold.push({id:row.id,email:said.tell,at:said.at})
   }
  }
  const people=new Map<string,Named[]>(),fresh:number[]=[]
  for(const row of named){const records=people.get(row.email);if(records)records.push(row);else people.set(row.email,[row])}
  for(const records of people.values()){
   const last=records.reduce(later),counted=records.filter(({seq})=>seq!==null),held=counted.length?counted.reduce(later):null
   const speaks=held&&!(last.sure&&last.at>held.at)?held:last
   if(speaks.seq===null)fresh.push(speaks.id)
   gone.push(...counted.filter(row=>row!==speaks).map(({id})=>id))
  }
  const known=named.filter(({tell})=>tell).map(({id})=>id)
  if(!missing.length&&!gone.length&&!fresh.length&&!known.length||turn===3)return {untold,
   stops:named.filter((row):row is Named&{seq:number}=>row.seq!==null).sort((a,b)=>a.seq-b.seq),
   unnamed,last:state.seq??0,told:state.told??0,relay:state.relay??null}
  await db.batch([
   stmt(db,`INSERT INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at)
    SELECT json_extract(j.value,'$.key'),(SELECT id FROM buoy_customer_people WHERE id=json_extract(j.value,'$.contact')),
     json_object('from','stop','at',json_extract(j.value,'$.at'),'said_to',?,'contact',1),${recorded}
    FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM buoy_mail_optouts x WHERE x.address_hash=json_extract(j.value,'$.key'))`,words.stop,JSON.stringify(missing)),
   // An address that left Buoy, as with an erased person, leaves only its mark. Words an agent brought along go too.
   // The same goes for the earlier record of somebody who said stop again.
   stmt(db,`UPDATE buoy_mail_optouts SET reason=iif(${STOP_KIND}='taken',json_set(json_remove(reason,'$.seq'),'$.said_to','Said elsewhere'),json_remove(reason,'$.seq'))
    WHERE json_valid(reason) AND rowid IN (SELECT value FROM json_each(?))`,JSON.stringify(gone)),
   forgetAddress(db,known),
   stmt(db,`UPDATE buoy_mail_optouts SET reason=json_set(${document},'$.seq',n.seq) FROM (
     SELECT j.value AS id,coalesce((SELECT json_extract(value,'$.seq') FROM buoy_settings WHERE key='${SETTING}'),0)+row_number() OVER (ORDER BY j.key) AS seq FROM json_each(?) j) n
    WHERE buoy_mail_optouts.rowid=n.id AND json_extract(${document},'$.seq') IS NULL`,JSON.stringify(fresh)),
   // The count never goes back, also when the last stop is lifted or erased, so no reader's mark can pass a new one.
   saveState(db,`json_set(value,'$.seq',max(coalesce(json_extract(value,'$.seq'),0),(SELECT coalesce(max(json_extract(reason,'$.seq')),0) FROM buoy_mail_optouts WHERE json_valid(reason))))`),
  ])
 }
}
const forgetAddress=(db:D1Database,ids:number[],told=false)=>stmt(db,`UPDATE buoy_mail_optouts SET reason=${told?"json_set(json_remove(reason,'$.tell'),'$.told',1)":"json_remove(reason,'$.tell')"}
  WHERE json_valid(reason) AND rowid IN (SELECT value FROM json_each(?))`,JSON.stringify(ids))
const saveState=(db:D1Database,value:string,...params:unknown[])=>stmt(db,`INSERT INTO buoy_settings(key,value,updated_by,updated_at)
  SELECT '${SETTING}',${value},'system:stops',? FROM (SELECT coalesce((SELECT value FROM buoy_settings WHERE key='${SETTING}'),'{}') AS value) WHERE true
  ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`,...params,now())

/** The stops since a mark, without those the caller just gave. The mark covers these too. A later one than they gave is news to them. */
async function since(db:D1Database,value:string,given:ReadonlyMap<string,string>=new Map()){
 insist(/^\d{0,15}$/.test(value),'Use the mark from this tool’s last answer, or leave since out.')
 const {stops,unnamed,last}=await stopBook(db)
 // A restored older copy counts from earlier than the mark: read it all again.
 const from=Number(value)>last?0:Number(value)
 const next=stops.filter(({seq,email,at})=>seq>from&&(given.get(email)??'')<at),page=next.slice(0,STOPS_AT_ONCE),more=next.length>page.length
 return {stops:page.map(({email,at,said_to}):Stop=>({email,at,said_to})),mark:String(more?page.at(-1)!.seq:last),more,address_unknown:unnamed.size}
}
export const readCompanyStops=(db:D1Database,mark='')=>since(db,mark)

/** A stop for one key. `at` is when it was said, and `sure` that this day can make it later than another. A name's own key goes with `name`, a person's with `contact`. */
export interface Given {key:string;contact?:string;until?:string;sure:boolean;unnamed?:boolean;reason:{at:string|null;said_to?:string;until?:string;name?:1;contact?:1;tell?:string}}
const given=(name:string)=>`json_extract(j.value,'$.${name}')`,known=`FROM buoy_mail_optouts x WHERE x.address_hash=${given('key')}`
// An erased person was counted once and has no number now. No words about them are written down again.
const erased=`${given('unnamed')} AND EXISTS(SELECT 1 ${known} AND json_valid(reason) AND json_extract(reason,'$.seq') IS NULL AND (${STOP_KIND}<>'taken' OR json_extract(reason,'$.said_to')='Said elsewhere'))`
const yesAfter=`FROM json_each(?) j JOIN buoy_settings y ON y.key='${YES}'||${given('key')} AND json_extract(y.value,'$')>${given('reason.at')}`
/** The one rule for every stop that comes in beside a message: from another tool, from a colleague who was told, from the relay.
 * It is kept when none is, or when it is later than the one kept, and never against a later yes. Then it counts as a new one. */
export function keepStops(db:D1Database,from:'taken'|'told'|'relay',stops:Given[]){
 const rows=JSON.stringify(stops.map(({reason,...stop})=>({...stop,reason:{from,...reason}})))
 return {rows,
  keep:stmt(db,`INSERT INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at)
   SELECT ${given('key')},${given('contact')},iif(${erased},json_set(${given('reason')},'$.said_to','Said elsewhere'),${given('reason')}),${recorded} FROM json_each(?) j
   WHERE (NOT EXISTS(SELECT 1 ${known}) OR ${given('sure')} AND ${keptTime(given('key'))}<${given('reason.at')}
     AND NOT EXISTS(SELECT 1 ${known} AND json_extract(${document},'$.until')=${given('until')}))
    AND ${given('key')} NOT IN (SELECT ${given('key')} ${yesAfter})
   ON CONFLICT(address_hash,contact_id) DO UPDATE SET reason=excluded.reason,recorded_at=excluded.recorded_at RETURNING address_hash AS hash`,rows,rows),
  // Of the stops that came in one way only the last one stays.
  tidy:stmt(db,`DELETE FROM buoy_mail_optouts WHERE ${STOP_KIND}='${from}' AND address_hash IN (SELECT ${given('key')} FROM json_each(?) j)
   AND rowid<(SELECT max(x.rowid) FROM buoy_mail_optouts x WHERE x.address_hash=buoy_mail_optouts.address_hash AND x.contact_id IS buoy_mail_optouts.contact_id AND ${STOP_KIND}='${from}')`,rows)}
}

/** Stops said elsewhere. This only ever adds. One later than the stop kept is a new one, the same or an earlier one changes nothing, and a later yes stays. */
export async function takeStops(env:Bindings,actor:Actor,input:{stops:unknown[];since?:string}){
 const db=env.DB,moment=Date.now(),{stops,unreadable}=readStops(input.stops,moment)
 const relay=!!relayStops(env),{unnamed}=await stopBook(db)
 // Today, given as a day alone, is kept as of now. `until` is its last moment, so the same day given again is known.
 // A day that has begun nowhere on earth is a mistake. It holds, but is never later than a stop already kept.
 const whole=new Map(readStops(input.stops,Infinity).stops.map(({email,at})=>[email,at])),begun=new Date(moment+38*3600000).toISOString()
 const {rows,keep,tidy}=keepStops(db,'taken',stops.map(({email,...said})=>{
  const key=addressKey(email),until=whole.get(email)!
  return {key,until,sure:until<=begun,unnamed:unnamed.has(key),reason:{...said,...(until>said.at?{until}:{}),...(relay?{tell:email}:{})}}
 }))
 const [,added,,yes]=await db.batch<{hash:string;at:string}>([
  authority(db,actor,false,'stops:write'),keep,
  stmt(db,`INSERT INTO buoy_audit(id,actor,action,subject,detail,occurred_at)
   SELECT ?,?,'outreach.stops-taken','installation:outreach',changes()||' people who said stop elsewhere are written to no more.',? WHERE changes()>0`,crypto.randomUUID(),identity(actor),now()),
  stmt(db,`SELECT ${given('key')} AS hash,json_extract(y.value,'$') AS at ${yesAfter} WHERE NOT EXISTS(SELECT 1 ${known})`,rows),
  tidy,
  stmt(db,'DELETE FROM buoy_assertions'),
  // A stop for somebody Buoy does not know, kept before a relay was connected, is only a mark. Given once more, it can be told.
  ...relay?[stmt(db,`UPDATE buoy_mail_optouts SET reason=json_set(${document},'$.tell',g.email)
   FROM (SELECT json_extract(value,'$.key') AS hash,json_extract(value,'$.reason.tell') AS email FROM json_each(?)) g
   WHERE buoy_mail_optouts.rowid=(SELECT rowid FROM buoy_mail_optouts WHERE address_hash=g.hash ${LAST}) AND ${STOP_KIND} IN ('taken','moved-in','told') AND json_extract(${document},'$.seq') IS NULL AND json_extract(${document},'$.told') IS NULL`,rows)]:[],
 ])
 await tellStops(env)
 const yesAt=new Map(yes.results.map(row=>[row.hash,row.at])),taken=added.results.length
 const newer_yes=stops.flatMap(({email})=>{const yes_at=yesAt.get(addressKey(email));return yes_at?[{email,yes_at}]:[]})
 return {taken,already:stops.length-taken-newer_yes.length,newer_yes,unreadable,
  ...(input.since===undefined?{}:await since(db,input.since,new Map(stops.map(({email,at})=>[email,at]))))}
}

/** The owner recorded that this person asked for mail again. Kept by the same one-way hash, in both its forms. */
export const recordYes=(db:D1Database,actor:Actor,email:string)=>stmt(db,`INSERT INTO buoy_settings(key,value,updated_by,updated_at) SELECT DISTINCT '${YES}'||k.value,json_quote(?),?,? FROM json_each(?) k WHERE true
 ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,now(),`person:${actor.id}`,now(),JSON.stringify(ownKeys(email)))
/** The one-way form of every address whose owner-recorded yes stands here. */
export const YES_SQL=`SELECT substr(key,${YES.length+1}) AS hash FROM buoy_settings WHERE key>='${YES}' AND key<'${YES.slice(0,-1)};'`
export const yesHashes=async(db:D1Database):Promise<ReadonlySet<string>>=>new Set((await db.prepare(YES_SQL).all<{hash:string}>()).results.map(row=>row.hash))
/** Whether the person behind this field asked for mail again: a yes for one of several addresses is none for the others. Either form of an address will do. */
export const saidYes=(yes:ReadonlySet<string>,field:unknown)=>{
 const held=yes.size?addresses(field):[]
 return held.length>0&&held.every(email=>ownKeys(email).some(key=>yes.has(key)))
}

/** Tell the company's relay every stop it does not know from Buoy yet. This never fails its caller: the hourly job tries again. */
export async function tellStops(env:Bindings){
 try{
  const db=env.DB,relay=relayStops(env),{stops,untold,...state}=await stopBook(db)
  if(!relay)return
  const url=env.MAIL_RELAY_URL!,known=state.relay===url?state.told:0
  const due=stops.filter(({seq,from})=>seq>known&&from!=='relay'&&words[from]!==RELAY)
  for(let start=0;start<due.length;start+=STOPS_AT_ONCE){
   const batch=due.slice(start,start+STOPS_AT_ONCE),answer=await relay.tell(batch)
   if('problem' in answer){console.error('Stops not told to the mail relay yet',answer.problem);return}
   await saveState(db,`json_set(value,'$.told',max(iif(json_extract(value,'$.relay')=?,coalesce(json_extract(value,'$.told'),0),0),?),'$.relay',?)`,url,batch.at(-1)!.seq,url).run()
  }
  for(let start=0;start<untold.length;start+=STOPS_AT_ONCE){
   const batch=untold.slice(start,start+STOPS_AT_ONCE),answer=await relay.tell(batch)
   if('problem' in answer){console.error('Stops not told to the mail relay yet',answer.problem);return}
   await forgetAddress(db,batch.map(({id})=>id),true).run()
  }
 }catch(error){console.error('Stops not told to the mail relay yet',error instanceof Error?error.name:'Error')}
}

/** Ask the relay before a letter. 'stopped' is recorded here as well. Words mean that the relay holds a stop which a later yes here cannot undo.
 * Without an answer the letter goes on: the relay refuses it itself, and that refusal is recorded. */
export async function askRelay(env:Bindings,field:string):Promise<string|null>{
 const relay=relayStops(env),email=stopAddress(field)
 if(!relay||!email)return null
 const answer=await relay.ask([email])
 if('problem' in answer||!answer.stopped.has(email))return null
 const db=env.DB,key=addressKey(email),said=answer.stopped.get(email)??null
 const yes=await stmt(db,"SELECT json_extract(value,'$') AS at FROM buoy_settings WHERE key=?",YES+key).first<string>('at')
 if(yes&&(!said||yes>said))return 'The company’s mail relay holds a stop'+(said?' this person gave on '+said.slice(0,10):' from this person')+
  '. It cannot be taken back there, so the relay refuses this message. Nothing was sent. Their later request for mail stays recorded here.'
 const {keep,tidy}=keepStops(db,'relay',[{key,sure:!!said,reason:{at:said,said_to:RELAY}}])
 await db.batch([keep,tidy])
 return 'stopped'
}

/** For letters that go to one known address, such as a notice to a colleague. */
export async function mailStopped(env:Bindings,email:string){
 return !!await stopWords(env.DB,stopKeys(email))||!!await askRelay(env,email)
}
