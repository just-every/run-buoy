import {auditRecord} from '../audit-records'
import {authority,guard,insist,now,object,requirePerson,stmt,type Actor} from '../core'
import type {Agent,ClassAndFacts} from '../../modules/agent-door/index.ts'
import {decide} from '../../modules/agent-door/policy/decide.ts'
import type {PolicyDocument} from '../../modules/agent-door/policy/document.ts'
import {recordedTerms,termChange} from '../revenue/change'
import type {ConfirmedContract,RenewalPaperwork} from '../revenue/types'
import type {Renewal} from './index'
import {offerMatch} from './offer-match'

const KEY='renewalsAsOffered'
/** The owner who let renewals signed exactly as offered be recorded without asking, and since when. */
export interface AsOffered {by:string;name:string;since:string}
// It holds only while the person who set it is an active owner.
const STANDING=`SELECT o.id AS "by",o.display_name AS name,s.updated_at AS since FROM buoy_settings s JOIN oa_operators o ON o.id=json_extract(s.value,'$.setBy')
 WHERE s.key='${KEY}' AND json_extract(s.value,'$.enabled')=1 AND o.status='active' AND o.role='owner'`
export const asOfferedSetting=(db:D1Database)=>db.prepare(STANDING).first<AsOffered>()

export async function saveAsOffered(db:D1Database,actor:Actor,input:Record<string,unknown>){
 requirePerson(actor,true)
 const {enabled,...other}=object(input)
 insist(typeof enabled==='boolean'&&!Object.keys(other).length,'Choose whether renewals signed exactly as offered are recorded without asking.')
 await db.batch([authority(db,actor,true),
  guard(db,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role='owner')",actor.id),
  stmt(db,'INSERT INTO buoy_settings(key,value,updated_by,updated_at) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at',
   KEY,JSON.stringify({enabled,setBy:actor.id}),`person:${actor.id}:${actor.displayName}`,now()),
  auditRecord(db,actor,enabled?'renewal.as-offered-allowed':'renewal.as-offered-ended','renewals'),
  stmt(db,'DELETE FROM buoy_assertions')])
 return {asOffered:await asOfferedSetting(db)}
}

/** Where the company policy forbids these classes, leaves them open or keeps a daily limit on them, it alone decides and counts. */
function policyAllows(envelope:string|null|undefined,agent:Agent,classes:ClassAndFacts[]){
 const document=envelope?(JSON.parse(envelope) as {document:PolicyDocument|null}).document:null
 if(document?.rules.some(rule=>rule.max_per_day!==undefined&&(rule.class==='*'||rule.class==='commitment'||rule.class==='money')))return false
 const {result}=decide({document,revision:null,usageToday:()=>0,call:{seed:'buoy',specialist:agent.specialist??null,agent:agent.id,classes}})
 return result!=='blocked'&&result!=='unset'
}
/**
 * The owner's setting, when it covers this answer: the paper is the saved offer in
 * price, length, quantity and first day, it replaces nothing already agreed, and it
 * was prepared after the owner allowed this. An answer already waiting for a yes
 * keeps waiting.
 */
export async function coveredByOffer(db:D1Database,{accountId,renewal,paperwork,contract,after,preparedAt,...policy}:{
 accountId:string;renewal:Renewal;paperwork:RenewalPaperwork;contract:ConfirmedContract|null;after:number;preparedAt:string
 envelope:string|null|undefined;agent:Agent;classes:ClassAndFacts[]
}):Promise<AsOffered|null>{
 const offer=paperwork.offer
 if(!contract||offer?.decision!=='offer'||!offerMatch(offer,renewal,contract,after).exact)return null
 const setting=await asOfferedSetting(db)
 if(!setting||preparedAt<setting.since||!policyAllows(policy.envelope,policy.agent,policy.classes))return null
 const change=termChange(await recordedTerms(db,accountId),contract)
 return change.counts&&!change.unchanged&&!change.replaced.length?setting:null
}
/** The write runs on the decision it was admitted under: the owner's setting as it still stands, or the commitment the policy decided about. */
export const admittedAs=(db:D1Database,door:NonNullable<Actor['door']>,setting:AsOffered|null)=>[
 guard(db,`EXISTS(SELECT 1 FROM agent_door_audit WHERE agent=? AND json_extract(row,'$.operation_id')=? AND json_extract(row,'$.outcome')='running'
  AND json_extract(row,'$.classes[0].class')=?)`,door.agentId,door.operationId,setting?'standard':'commitment'),
 ...(setting?[guard(db,`EXISTS(SELECT 1 FROM (${STANDING}) WHERE "by"=? AND since=?)`,setting.by,setting.since)]:[]),
]
export const asOfferedWords=({name,since}:AsOffered)=>`Recorded without asking a person: it is exactly the saved offer, and ${name} allowed that on ${since.slice(0,10)}.`
