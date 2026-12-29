import type {Account} from '../health'
import {annualTotals,signedTerm,type PricedLine} from '../revenue/model'
import type {Stated} from '../revenue/recorded'
import {lastSql} from '../revenue/terms'
import {renewalBasis} from './agreements'
import {deferredTerms} from './deferred'
import type {Renewal} from './index'
import {periodKey} from './replaced'
import {duePeriod,termBook} from './term-book'
import {missingSource,sourceIssue,type SourceIssue} from './comparison'

// Resolve whole agreements before filtering by date. Even a single native
// renewal can keep an older paper after an answer. Include the prices of
// those accounts in the same fenced read. Stripe periods have their own identity.
export const nativeTermsSql=(scoped=false)=>`SELECT json_group_array(json_object(
 'accountId',a.account_id,'renewalDate',json_extract(c.document,'$.renewalDate'),'noticeDays',json_extract(c.document,'$.noticeDays'),
 'terms',json((SELECT json_group_array(json_object('id',v.id,'recordedAt',v.recorded_at,'last',${lastSql('v')},
  'contract',json_object(
   'contractStart',json_extract(v.document,'$.contractStart'),'contractEnd',json_extract(v.document,'$.contractEnd'),
   'corrects',json_extract(v.document,'$.corrects'),'source',json_extract(v.document,'$.source'),
   'currency',json_extract(v.document,'$.currency'),'lines',json(CASE WHEN a.answered THEN (
    SELECT json_group_array(json_object('amountMinor',json_extract(l.value,'$.amountMinor'),
     'frequency',json_extract(l.value,'$.frequency'),'quantity',json_extract(l.value,'$.quantity')))
    FROM json_each(v.document,'$.lines') l) END))))
  FROM buoy_recurring_contract_versions v WHERE v.account_id=a.account_id AND v.source_kind='person-confirmed')),
 'renewals',json(a.renewals))) FROM (
  SELECT account_id,max(json_type(document,'$.outcome')='text') AS answered,
   json_group_array(json_object('id',id,'period',period_key,'sourceVersionId',json_extract(document,'$.sourceVersionId'),
    'currency',json_extract(document,'$.currency'),'expectedArrMinor',json_extract(document,'$.expectedArrMinor'),
    'agreement',json_object('sum',json_extract(document,'$.agreement.sum')),
    'noticeDays',json_extract(paperwork,'$.noticeDays.value'),'outcome',json_extract(document,'$.outcome'))) AS renewals
  FROM buoy_renewals WHERE ${scoped?'account_id IN (SELECT value FROM json_each(?1)) AND ':''}json_extract(document,'$.sourceKind') IS NULL
  GROUP BY account_id HAVING count(*)>1 OR answered ORDER BY account_id) a JOIN buoy_accounts c ON c.id=a.account_id`

type Notice=Pick<Account,'renewalDate'|'noticeDays'>
type Opportunity=Pick<Renewal,'id'|'sourceVersionId'|'outcome'|'currency'|'expectedArrMinor'>&{
 period:string;noticeDays:number|null;agreement:{sum:string|null}
}
type Version=Stated&{contract:{currency:string;lines:PricedLine[]|null}}
export type NativeTerms=(Notice&{accountId:string;terms:Version[];renewals:Opportunity[]})[]
export const disputed='Conflicting decisions on corrected terms. Check the original approvals.'
const duplicate='Another opportunity represents these corrected terms.'

function price({id,recordedAt,contract:{source,currency,lines}}:Version){
 if(!lines)throw new Error('Missing prices for recorded terms.')
 return {id,on:source.confirmedOn,recordedAt,currency,arrMinor:annualTotals({lines}).arrMinor}
}

// Old forecast items have a source version but no start date or record
// of this check. Use only versions already recorded when the week was
// captured. Never borrow today's outcome, price or agreement membership.
type Captured={id:string;accountId:string;sourceVersionId:string;outcome:string|null}
export function capturedSourceIssues(accounts:NativeTerms,rows:Captured[],at:string){
 const issues=new Map<string,SourceIssue>(rows.map(row=>[row.id,missingSource]))
 const bySource=new Map(rows.map(row=>[row.sourceVersionId,row]))
 for(const {accountId,terms} of accounts){
  const prior=terms.filter(v=>v.recordedAt<=at&&v.contract.source.confirmedOn<=at.slice(0,10))
  const named=new Map<string,Captured>()
  for(const v of prior){
   const row=bySource.get(v.id)
   if(row?.accountId===accountId)named.set(periodKey(v.contract),row)
  }
  if(!named.size)continue
  for(const group of termBook(prior,named)){
   if(!group.renewal)continue
   const {renewal,source,latest}=duePeriod(group)
   if(!renewal||!source)continue
   const issue=sourceIssue(undefined,price(source),price(latest))
   if(issue)issues.set(renewal.id,issue)
   else issues.delete(renewal.id)
  }
 }
 return issues
}

/** Keep every decision on its own paper. Only the current opportunity can
 * carry the revised terms, even if the correction changed just the price. */
export function resolveRenewals(accounts:NativeTerms){
 const reasons=new Map<string,string>()
 const sourceIssues=new Map<string,SourceIssue>()
 const waiting=new Map<string,{account:Notice;standing:Version;noticeDays?:number}>()
 for(const account of accounts){
  const {terms,renewals}=account
  // Keep a final answer with no matching paper out of comparisons too.
  for(const r of renewals)if(r.outcome&&r.outcome!=='deferred')sourceIssues.set(r.id,missingSource)
  for(const group of termBook(terms,new Map(renewals.map(r=>[r.period,r])))){
   const {current,standing}=group
   if(group.duplicate)for(const r of group.opportunities.values()){
    if(r!==current){
     reasons.set(r.id,group.conflict?disputed:duplicate)
     sourceIssues.delete(r.id)
    }
   }
   if(current?.outcome&&current.outcome!=='deferred'){
    const {source,latest}=duePeriod(group)
    const issue=sourceIssue(current,source?price(source):null,price(latest))
    if(issue)sourceIssues.set(current.id,issue)
    else sourceIssues.delete(current.id)
   }
   if(group.renewal?.outcome!=='deferred'||!current)continue
   waiting.set(current.id,{account,standing,noticeDays:current.noticeDays??undefined})
  }
 }
 const correction=(id:string,renewal:Renewal)=>{
  const pending=waiting.get(id)
  // A separate open copy already carries its own terms and paperwork.
  if(!pending||renewal.outcome!=='deferred'||pending.standing.id===renewal.sourceVersionId)return
  const {standing,account,noticeDays}=pending,{contract}=standing
  if(!contract.lines)throw new Error('Missing prices for deferred terms.')
  const terms=deferredTerms(renewal,{id:standing.id,contract:{...contract,lines:contract.lines}},account,noticeDays)
  return {...terms,...signedTerm(terms),sourceReference:contract.source.reference,sourceRecordedAt:standing.recordedAt}
 }
 // Renewal records are evidence of the original decision. Expose the
 // current work beside it without silently changing that evidence.
 const details=(id:string,renewal:Renewal)=>{
  const reason=reasons.get(id),currentTerms=correction(id,renewal),issue=sourceIssues.get(id)
  return {...renewalBasis(renewal),...(reason?{counted:false,basis:reason}:{}),...(currentTerms?{currentTerms}:{}),
   ...(issue?{sourceIssue:issue}:{})}
 }
 return {reasons,waiting,correction,details,sourceIssues}
}

export async function accountRenewals(db:D1Database,accountId:string){
 const raw=await db.prepare(`SELECT (${nativeTermsSql(true)}) AS accounts`).bind(JSON.stringify([accountId])).first<string>('accounts')
 return resolveRenewals(JSON.parse(raw!))
}

export async function duplicateReason(db:D1Database,accountId:string,id:string){
 return (await accountRenewals(db,accountId)).reasons.get(id)
}
