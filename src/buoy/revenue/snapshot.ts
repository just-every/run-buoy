import {BILLING_EVIDENCE_SQL,providerRevenue} from './provider'
import type {StripeEvidence} from '../billing-evidence'
import {reportingRevenue,type RateTable} from './fx'
import {date,insist} from '../core'
import {calculateRevenue,revenueValues,statedBy} from './model'
import {ANY_CONFIRMATION,recordedTermsSql,statedTerms,termsOn} from './terms'
import type {ConfirmedContract,RevenueAccount,RevenueSourceKind,UpcomingTerms} from './types'

// The raw ordered SQL image is also a transaction fence. Include every account
// revision and its recorded terms, so consumers cannot publish from stale inputs.
// `terms` is present only where more than one version can still count.
export function revenueImageSql(on?:string){
 if(on!==undefined)date(on,'Revenue measurement date')
 const billingSql=on===undefined?BILLING_EVIDENCE_SQL:BILLING_EVIDENCE_SQL.replace('LEFT JOIN buoy_billing_current p ON p.account_id=b.account_id LEFT JOIN buoy_billing_snapshots s ON s.id=p.snapshot_id',`LEFT JOIN buoy_billing_snapshots s ON s.id=(SELECT h.id FROM buoy_billing_snapshots h WHERE h.account_id=b.account_id AND h.connection_id=b.connection_id AND h.customer_id=b.customer_id AND substr(h.observed_at,1,10)<='${on}' ORDER BY h.observed_at DESC,h.received_at DESC,h.id DESC LIMIT 1)`)
 return `SELECT json_object('billing',json((${billingSql})),'rateDocument',(SELECT v.document FROM buoy_fx_current c JOIN buoy_fx_versions v ON v.id=c.version_id WHERE c.singleton=1),
  'rateVersionId',(SELECT version_id FROM buoy_fx_current WHERE singleton=1),
  'accounts',json((SELECT json_group_array(json_object('accountId',accountId,'name',name,'revision',revision,'versionId',versionId,
  'contractRevision',contractRevision,'sourceKind',sourceKind,'contract',json(contract),'recordedBy',recordedBy,'recordedAt',recordedAt,'terms',json(terms))) FROM (
  SELECT a.id AS accountId,json_extract(a.document,'$.name') AS name,a.revision,v.id AS versionId,v.revision AS contractRevision,
   v.source_kind AS sourceKind,v.document AS contract,v.recorded_by AS recordedBy,v.recorded_at AS recordedAt,
   (SELECT CASE WHEN count(*)>1 THEN json_group_array(json_object('versionId',t.id,'contractRevision',t.revision,'sourceKind',t.source_kind,
    'contract',json(t.document),'recordedBy',t.recorded_by,'recordedAt',t.recorded_at,'last',t.last)) END FROM (${recordedTermsSql('a.id')}) t) AS terms
  FROM buoy_accounts a LEFT JOIN buoy_recurring_contract_current c ON c.account_id=a.id
  LEFT JOIN buoy_recurring_contract_versions v ON v.id=c.version_id AND v.account_id=a.id ORDER BY a.id)))) AS snapshot`
}
export interface RevenueImageRow {
 accountId:string;name:string;revision:string;versionId:string|null;contractRevision:string|null;
 sourceKind:RevenueSourceKind|null;contract:ConfirmedContract|null;recordedBy:string|null;recordedAt:string|null;
 terms?:(UpcomingTerms&{last:number})[]|null
}
/** The version last recorded is only the write fence. What counts is what the terms say about the day. */
function onDay({terms,...stored}:RevenueImageRow,on:string){
 if(!terms)return {...stored,upcoming:[]}
 const picked=termsOn(terms.map(row=>({...row,id:row.versionId})),on,ANY_CONFIRMATION),stated=statedTerms(picked)
 const plain=({id:_id,last:_last,...row}:UpcomingTerms&{id:string;last:number})=>({...row,sourceKind:statedBy(row.sourceKind,row.recordedBy)})
 return {...stored,...(stated&&plain(stated)),upcoming:picked.upcoming.filter(row=>row!==stated).map(plain)}
}
// Retained scorecard inputs from before reporting have the original array shape.
export type RevenueImage=RevenueImageRow[]|{accounts:RevenueImageRow[];rateDocument:string|null;rateVersionId:string|null;billing?:StripeEvidence[]}
export function revenueRateTable(image:RevenueImage):RateTable{
 return !Array.isArray(image)&&image.rateDocument?{...JSON.parse(image.rateDocument),revision:image.rateVersionId}:
  {name:'Corporate budget rates',mode:'corporate',rates:[],revision:null}
}
export function parseRevenueImage(raw:string,on:string){
 const image=JSON.parse(raw) as RevenueImage,rows=Array.isArray(image)?image:image.accounts
 const table=revenueRateTable(image)
 return rows.map(row=>onDay(row,on)).map(stored=>{const row={...stored,sourceKind:statedBy(stored.sourceKind,stored.recordedBy)},source=Array.isArray(image)?undefined:image.billing?.find(b=>b.accountId===row.accountId),revenue=calculateRevenue(row.contract,on,row.sourceKind);return {...row,revenue:!row.contract&&source?providerRevenue(source,on,table):{...revenue,reporting:reportingRevenue(revenue,table,on)}}}) as RevenueAccount[]
}
export async function revenueInputs(db:D1Database,on=new Date().toISOString().slice(0,10)){
 const day=date(on,'Revenue measurement date'),sql=revenueImageSql(day),row=await db.prepare(sql).first<{snapshot:string}>()
 insist(row,'Recurring revenue inputs unavailable.',503)
 const value=JSON.parse(row.snapshot) as RevenueImage,accounts=parseRevenueImage(row.snapshot,day)
 return {on:day,sql,raw:row.snapshot,value,accounts,values:new Map(accounts.map(account=>[account.accountId,revenueValues(account.revenue)]))}
}
