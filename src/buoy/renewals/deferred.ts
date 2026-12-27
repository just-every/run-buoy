import {insist,stmt} from '../core'
import type {Account} from '../health'
import {recordedTerms} from '../revenue/change'
import {annualTotals,type PricedLine} from '../revenue/model'
import type {ConfirmedContract} from '../revenue/types'
import type {Renewal} from './index'
import {renewalNoticeDeadline} from './paperwork'
import {periodKey} from './replaced'
import {termBook} from './term-book'

type PricedTerm=Pick<ConfirmedContract,'contractStart'|'contractEnd'|'currency'>&{lines:PricedLine[]}

/** The worklist and the decision must use the same paper and yearly rate.
 * A prior agreement to use the billed sum still applies. */
export function deferredTerms(renewal:Renewal,{id,contract}:{id:string;contract:PricedTerm},account:Pick<Account,'renewalDate'|'noticeDays'>,noticeDays?:number){
 const {contractStart,contractEnd:renewalDate}=contract
 const {currency,expectedArrMinor}=renewal.agreement?.sum==='stripe'?renewal:{currency:contract.currency,expectedArrMinor:annualTotals(contract).arrMinor}
 return {contractStart,renewalDate,currency,expectedArrMinor,sourceVersionId:id,noticeDeadline:renewalNoticeDeadline(renewalDate,account,noticeDays)}
}

// Use the same term groups for the correction receipt and the final answer.
// A billing subscription can have exactly these dates on a different key.
async function nativeBook(db:D1Database,accountId:string){
 const {results}=await stmt(db,`SELECT id,period_key AS period,json_extract(document,'$.contractStart') AS contractStart,
  json_extract(document,'$.sourceVersionId') AS sourceVersionId,json_extract(document,'$.outcome') AS outcome
  FROM buoy_renewals WHERE account_id=? AND json_extract(document,'$.sourceKind') IS NULL`,accountId)
  .all<Pick<Renewal,'id'|'contractStart'|'sourceVersionId'|'outcome'>&{period:string}>()
 const rows=new Map(results.map(row=>[row.period,row]))
 const groups=rows.size>1||results[0]?.outcome==='deferred'
  ?termBook(await recordedTerms(db,accountId),rows,r=>r.contractStart):[]
 return {rows,groups}
}

export async function contractRenewalId(db:D1Database,accountId:string,contract:ConfirmedContract){
 const {rows,groups}=await nativeBook(db,accountId),key=periodKey(contract)
 const group=groups.find(g=>g.key===key)
 if(group?.duplicate||group?.renewal?.outcome==='deferred')return group.current?.id??null
 return rows.get(key)?.id??null
}

/** Re-read the source at approval under the account and renewal revision
 * fences, including a correction back to the same dates. */
export async function resumeDeferred(db:D1Database,renewalId:string,renewal:Renewal,noticeDays:number|undefined,outcome:string){
 if(!renewal.outcome&&(outcome!=='deferred'||renewal.sourceKind))return null
 insist(!renewal.outcome||renewal.outcome==='deferred'&&!renewal.sourceKind,'This renewal already has an approved outcome.',409)
 const {groups}=await nativeBook(db,renewal.accountId)
 const group=groups.find(g=>g.current?.id===renewalId)
 if(outcome==='deferred'){
  insist(!renewal.outcome&&group?.renewal?.outcome!=='deferred','This renewal was already deferred. Prepare a final answer.',409)
  return null
 }
 insist(group,'Check which recorded terms this deferral belongs to before preparing an answer.',409)
 const account=await stmt(db,'SELECT document FROM buoy_accounts WHERE id=?',renewal.accountId).first<string>('document')
 insist(account,'The account changed.',409)
 return {terms:deferredTerms(renewal,group.standing,JSON.parse(account),noticeDays),sourceReference:group.standing.contract.source.reference}
}

// Only a server-prepared continuation carries this snapshot. Review and
// policy classification use it while the approved deferral remains intact.
export function reviewedRenewal(renewal:Renewal,payload:Record<string,string>):Renewal{
 if(renewal.outcome!=='deferred'||!payload.resumedTerms)return renewal
 const terms:ReturnType<typeof deferredTerms>=JSON.parse(payload.resumedTerms)
 return {...renewal,...terms,outcome:null}
}

// The final approval owns the live row. Its before-image keeps the earlier
// date, amount, evidence and approver even for proposals made by older Workers.
export const PRIOR_DEFERRALS=`SELECT record_id,old_value AS document FROM buoy_renewal_history
 WHERE field_key='outcome' AND json_extract(old_value,'$.outcome')='deferred'`
export const DECISION_DATE=`COALESCE(json_extract(wait.document,'$.renewalDate'),
 json_extract(r.document,'$.renewalDate'),d.renewal_date)`
