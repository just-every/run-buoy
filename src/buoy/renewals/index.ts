import {generateBillingRenewals} from './billing'
import {saveRenewal} from './pipeline'
import {Hono} from 'hono'
import type {Bindings} from '../../auth.server'
import {jsonBody} from '../access'
import {auditRecord} from '../audit-records'
import {authority,guard,id,insist,now,requirePerson,stmt,text,type Actor} from '../core'
import {annualTotals} from '../revenue/model'
import {recordedTermsSql,standingTerms} from '../revenue/terms'
import type {ConfirmedContract,RenewalPaperwork} from '../revenue/types'
import {asOfferedSetting,saveAsOffered,type AsOffered} from './as-offered'
import {JUDGED_SQL,NOT_JUDGED,readRenewal,type Forecast} from './judged'
import type {Account} from '../health'
import {previewRenewalField,refreshRenewalFields,renewalFieldsState,saveRenewalField,saveRenewalValues} from './fields'
import {RENEWAL_READINESS_DAYS,renewalReadinessState} from './readiness'
import {joinRenewals,periodKey,replacedRenewals} from './replaced'
import {contractNoticeRisk,noticeRisks,renewalNoticeDeadline,renewalPeriods,saveRenewalPaperwork,UNANSWERED,type RenewalPeriod} from './paperwork'

export {saveRenewal}
export interface Renewal {id:string;accountId:string;name:string;ownerId:string|null;renewalDate:string;noticeDeadline:string|null;expectedArrMinor:number;currency:string;stage:string;forecast:Forecast;riskReasons:string[];contractStart:string;sourceVersionId:string;sourceReference:string;outcome:string|null;approvedAt?:string;sourceKind?:'stripe-test';sourceCustomerId?:string;sourceSubscriptionId?:string;billingBaselineSnapshotId?:string;billingReconciliation?:string;billingActual?:{snapshotId:string;sourceReference:string;observedAt:string;arrMinor:number;expectedArrMinor:number;differenceMinor:number};reason?:string;evidence?:string;resultArrMinor?:number;/** Recorded without a yes of its own, because it was signed exactly as offered. */asOffered?:AsOffered;revision:string;createdAt:string}
export const SETTINGS_SQL='SELECT json_object(\'document\',document,\'revision\',revision) FROM buoy_renewal_settings WHERE singleton=1'
export const GENERATION_SQL=`SELECT json_group_array(json_object('id',a.id,'document',a.document,'revision',a.revision,'ownerId',o.owner_id,'terms',json((SELECT json_group_array(json_object('id',t.id,'recordedAt',t.recorded_at,'last',t.last,'contract',json(t.document))) FROM (${recordedTermsSql('a.id')}) t)))) FROM(SELECT * FROM buoy_accounts ORDER BY id) a JOIN buoy_recurring_contract_current c ON c.account_id=a.id LEFT JOIN buoy_account_owners o ON o.account_id=a.id`
export async function renewalSettings(db:D1Database){
 const row=await db.prepare('SELECT document,revision FROM buoy_renewal_settings WHERE singleton=1').first<{document:string;revision:string}>()
 insist(row,'Renewal configuration unavailable.',503)
 const settings=JSON.parse(row.document) as {leadDays:number;stages:string[]}
 // Saved settings have a new revision. Resolve the old seed default at read time to preserve archive compatibility.
 return {...settings,leadDays:row.revision==='initial'?RENEWAL_READINESS_DAYS:settings.leadDays,revision:row.revision}
}
export async function saveRenewalSettings(db:D1Database,actor:Actor,input:Record<string,unknown>){
 requirePerson(actor);insist(Object.keys(input).every(k=>['revision','leadDays','stages'].includes(k)),'Unsupported renewal configuration property.');insist(Number.isInteger(input.leadDays)&&Number(input.leadDays)>=0&&Number(input.leadDays)<=730,'Renewal lead time must be 0–730 whole UTC days.');insist(Array.isArray(input.stages)&&input.stages.length>0&&input.stages.length<=20,'Configure 1–20 stages.');const stages=input.stages.map(v=>text(v,'Stage',100));insist(new Set(stages).size===stages.length,'Stages must be unique.');const current=await renewalSettings(db);insist(input.revision===current.revision,'Renewal configuration changed. Reload.',409)
 const used=(await db.prepare("SELECT DISTINCT json_extract(document,'$.stage') AS stage FROM buoy_renewals").all<{stage:string}>()).results;insist(used.every(row=>stages.includes(row.stage)),'A renewal still uses a removed stage. Move it first.',409)
 await db.batch([authority(db,actor,true),guard(db,'EXISTS(SELECT 1 FROM buoy_renewal_settings WHERE revision=?)',current.revision),guard(db,"NOT EXISTS(SELECT 1 FROM buoy_renewals WHERE json_extract(document,'$.stage') NOT IN(SELECT value FROM json_each(?)))",JSON.stringify(stages)),stmt(db,'UPDATE buoy_renewal_settings SET document=?,revision=? WHERE singleton=1',JSON.stringify({leadDays:input.leadDays,stages}),id()),auditRecord(db,actor,'renewal.settings-changed','renewal-settings'),stmt(db,'DELETE FROM buoy_assertions')]);return {status:'saved'}
}
const daysBefore=(day:string,days:number)=>new Date(Date.parse(day)-days*86400000).toISOString().slice(0,10)
/** A last notice day that comes before the lead time opens its renewal a month ahead of it, while an offer can still be made. */
function isOpen(on:string,end:string,noticeDeadline:string|null,leadDays:number){
 const opensOn=daysBefore(end,leadDays)
 return on>=opensOn||noticeDeadline!==null&&noticeDeadline<opensOn&&noticeDeadline>=on&&on>=daysBefore(noticeDeadline,30)
}
/** Declared hourly Cron and successful source writes use the same idempotent door. */
export async function generateRenewals(db:D1Database,at=new Date()){
 const on=at.toISOString().slice(0,10),settings=await renewalSettings(db),source=await db.prepare('SELECT ('+GENERATION_SQL+') AS snapshot').first<{snapshot:string}>();insist(source,'Recurring source image unavailable.',503)
 const rows=JSON.parse(source.snapshot) as {id:string;document:string;revision:string;ownerId:string|null;terms:{id:string;recordedAt:string;last:number;contract:ConfirmedContract}[]}[]
 const byAccount=new Map<string,RenewalPeriod[]>()
 for(const renewal of await renewalPeriods(db))byAccount.set(renewal.accountId,[...byAccount.get(renewal.accountId)??[],renewal])
 const statements:D1PreparedStatement[]=[],joins:D1PreparedStatement[]=[]
 for(const {row,versionId,contract,followed,left} of rows.flatMap(row=>{
  const replaced=replacedRenewals(row.terms,byAccount.get(row.id)??[])
  return standingTerms(row.terms).map(({id:versionId,contract},index,all)=>({row,versionId,contract,followed:index<all.length-1,left:replaced.get(versionId)??[]}))
 })){
  const account=JSON.parse(row.document) as Account
  const key=periodKey(contract),period=(key:string)=>byAccount.get(row.id)?.find(r=>r.periodKey===key),exact=period(key)
  const [first,second]=exact?[exact,...left]:left
  if(second){
   const join=await joinRenewals(db,row.id,first,second)
   if(join){joins.push(...join);continue}
  }
  // The renewal of terms that were corrected goes with the ones in their place, whatever the lead time.
  const prior=first,moved=!!prior&&!exact,previous=prior?JSON.parse(prior.document) as Omit<Renewal,'id'|'revision'|'createdAt'>:null
  // An end recorded as the day after the last covered day and answered since keeps that answer, and gets no second renewal beside it.
  const lateEnd=new Date(Date.parse(contract.contractEnd)+86400000).toISOString().slice(0,10)
  if(!prior&&period(periodKey({...contract,contractEnd:lateEnd})))continue
  // Terms already followed by the next ones open no renewal. One that is open keeps its own terms' corrections.
  const noticeDeadline=renewalNoticeDeadline(contract.contractEnd,account,prior?.confirmedNoticeDays)
  if(prior?followed&&previous?.sourceVersionId===versionId:followed||!isOpen(on,contract.contractEnd,noticeDeadline,settings.leadDays))continue
  const sourceData={name:account.name+' renewal',accountId:row.id,renewalDate:contract.contractEnd,noticeDeadline,expectedArrMinor:annualTotals(contract).arrMinor,currency:contract.currency,contractStart:contract.contractStart,sourceVersionId:versionId,sourceReference:contract.source.reference}
  // An answered renewal keeps its dates.
  if(previous?.outcome)continue
  const risks=noticeRisks(previous?.riskReasons,sourceData.noticeDeadline,account,contractNoticeRisk)
  const next={...previous,...sourceData,ownerId:previous?previous.ownerId:row.ownerId,stage:previous?.stage??settings.stages[0],forecast:previous?.forecast??NOT_JUDGED,riskReasons:moved&&previous?.noticeDeadline&&!sourceData.noticeDeadline?[...new Set([...risks,contractNoticeRisk])]:risks,outcome:previous?.outcome??null}
  if(previous&&JSON.stringify(next)===JSON.stringify(previous))continue
  const recordId=prior?.id??id(),stamp=now()
  statements.push(stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',id(),row.id),guard(db,'(SELECT revision FROM buoy_renewals WHERE account_id=? AND period_key=?) IS ?',row.id,prior?.periodKey??key,prior?.revision??null),...(moved?[guard(db,UNANSWERED,row.id,previous!.renewalDate),stmt(db,'UPDATE buoy_renewals SET period_key=? WHERE id=?',key,prior.id)]:[]),stmt(db,'INSERT INTO buoy_renewals(id,account_id,period_key,document,revision,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(account_id,period_key) DO UPDATE SET document=excluded.document,revision=excluded.revision',recordId,row.id,key,JSON.stringify(next),id(),stamp),stmt(db,"INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at) VALUES(?,?,?, ?,?,'system:renewals',?,?)",id(),recordId,'source',JSON.stringify(previous),JSON.stringify(next),contract.source.reference,stamp),stmt(db,"INSERT INTO buoy_audit(id,actor,action,subject,detail,occurred_at) VALUES(?,'system:renewals',?,?,?,?)",id(),prior?'renewal.source-refreshed':'renewal.created','renewal:'+recordId,'',stamp))
 }
 const fences=[guard(db,'EXISTS(SELECT 1 FROM buoy_renewal_settings WHERE revision=?)',settings.revision),guard(db,`(${GENERATION_SQL})=?`,source.snapshot)]
 if(joins.length){
  await db.batch([...fences,...joins,stmt(db,'DELETE FROM buoy_assertions')])
  return generateRenewals(db,at)
 }
 if(statements.length)await db.batch([...fences,...statements,stmt(db,'DELETE FROM buoy_assertions')])
 await generateBillingRenewals(db,on,settings)
 await refreshRenewalFields(db,'system:renewals')
}
export async function renewalsState(db:D1Database,actor:Actor,query=new URLSearchParams()){
 insist(actor.kind==='person','Renewals require a staff session.',403)
 const quarter=query.get('quarter');insist(!quarter||/^\d{4}-Q[1-4]$/.test(quarter),'Choose a quarter such as 2027-Q1.')
 const records=(await db.prepare(`SELECT id,document,paperwork,revision,created_at AS createdAt,judgedAt FROM buoy_renewals LEFT JOIN (${JUDGED_SQL}) j ON j.record_id=id ORDER BY json_extract(document,'$.renewalDate'),id`)
  .all<{id:string;document:string;paperwork:string|null;revision:string;createdAt:string;judgedAt:string|null}>()).results
  .map(({document,paperwork,judgedAt,...row})=>({...readRenewal({...JSON.parse(document),...row} as Renewal,paperwork,judgedAt),paperwork:(paperwork?JSON.parse(paperwork):{}) as RenewalPaperwork}))
 const all=records.map(r=>({...r,quarter:r.renewalDate.slice(0,4)+'-Q'+Math.ceil(Number(r.renewalDate.slice(5,7))/3)}))
 const visible=all.filter(r=>!quarter||r.quarter===quarter)
 const evidence=visible.length&&['owner','admin'].includes(actor.role)?await renewalReadinessState(db,actor,visible,now().slice(0,10)):null
 return {settings:await renewalSettings(db),asOffered:await asOfferedSetting(db),recordedAsOffered:all.filter(r=>r.asOffered).sort((a,b)=>b.approvedAt!.localeCompare(a.approvedAt!)).map(({id,name,outcome,approvedAt,resultArrMinor,currency})=>({id,name,outcome,approvedAt,resultArrMinor,currency})),quarters:[...new Set(all.map(r=>r.quarter))].sort(),records:visible.map(r=>({...r,goalReadiness:evidence?.plans.get(r.accountId)?.summary,readiness:evidence?.readiness.get(r.id)})),fields:await renewalFieldsState(db),interpretation:'Expected ARR is a yearly rate in native-currency minor units: the recorded contract counted over twelve months, also when it was signed for fewer. The signed term shows what the contract brings in all, and what renewing it on the same terms would bring again. A forecast is not judged until a person or an agent sets one. Renewal outcomes do not change billing. Provider-backed approved outcomes compare expected ARR with the next successful subscription snapshot, retaining matches and differences separately; no provider write occurs. Dates and quarters use UTC. Each term has one renewal. When recorded terms are corrected, their unanswered renewal takes the corrected dates and keeps its history; answered ones stay as they were answered.'}
}
export const renewalsApi=new Hono<{Bindings:Bindings;Variables:{actor:Actor}}>()
renewalsApi.get('/api/buoy/renewals',async c=>c.json(await renewalsState(c.env.DB,c.get('actor'),new URL(c.req.url).searchParams)))
renewalsApi.put('/api/buoy/renewals/settings',async c=>c.json(await saveRenewalSettings(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
renewalsApi.put('/api/buoy/renewals/as-offered',async c=>c.json(await saveAsOffered(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
renewalsApi.put('/api/buoy/renewals/:id',async c=>c.json(await saveRenewal(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))))
renewalsApi.put('/api/buoy/renewals/:id/paperwork',async c=>c.json(await saveRenewalPaperwork(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))))
renewalsApi.post('/api/buoy/renewal-fields/preview',async c=>c.json(await previewRenewalField(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
renewalsApi.post('/api/buoy/renewal-fields',async c=>c.json(await saveRenewalField(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
renewalsApi.put('/api/buoy/renewals/:id/fields',async c=>c.json(await saveRenewalValues(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))))
