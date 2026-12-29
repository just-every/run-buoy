import type {Account} from '../health'
import {signedTerm,type PricedLine} from '../revenue/model'
import type {Stated} from '../revenue/recorded'
import {lastSql} from '../revenue/terms'
import {renewalBasis} from './agreements'
import {deferredTerms} from './deferred'
import type {Renewal} from './index'
import {termBook} from './term-book'

// Resolve whole agreements before filtering by date. Even a single native
// renewal can keep an older paper after a deferral. Only those accounts need
// priced lines in the fenced image. Stripe periods have their own identity.
export const nativeTermsSql=(scoped=false)=>`SELECT json_group_array(json_object(
 'renewalDate',json_extract(c.document,'$.renewalDate'),'noticeDays',json_extract(c.document,'$.noticeDays'),
 'terms',json((SELECT json_group_array(json_object('id',v.id,'recordedAt',v.recorded_at,'last',${lastSql('v')},
  'contract',json_object(
   'contractStart',json_extract(v.document,'$.contractStart'),'contractEnd',json_extract(v.document,'$.contractEnd'),
   'corrects',json_extract(v.document,'$.corrects'),'source',json_extract(v.document,'$.source'),
   'currency',json_extract(v.document,'$.currency'),'lines',json(CASE WHEN a.deferred THEN (
    SELECT json_group_array(json_object('amountMinor',json_extract(l.value,'$.amountMinor'),
     'frequency',json_extract(l.value,'$.frequency'),'quantity',json_extract(l.value,'$.quantity')))
    FROM json_each(v.document,'$.lines') l) END))))
  FROM buoy_recurring_contract_versions v WHERE v.account_id=a.account_id)),
 'renewals',json(a.renewals))) FROM (
  SELECT account_id,max(json_extract(document,'$.outcome')='deferred') AS deferred,
   json_group_array(json_object('id',id,'period',period_key,'sourceVersionId',json_extract(document,'$.sourceVersionId'),
    'noticeDays',json_extract(paperwork,'$.noticeDays.value'),'outcome',json_extract(document,'$.outcome'))) AS renewals
  FROM buoy_renewals WHERE ${scoped?'account_id IN (SELECT value FROM json_each(?1)) AND ':''}json_extract(document,'$.sourceKind') IS NULL
  GROUP BY account_id HAVING count(*)>1 OR deferred ORDER BY account_id) a JOIN buoy_accounts c ON c.id=a.account_id`

type Notice=Pick<Account,'renewalDate'|'noticeDays'>
type Opportunity=Pick<Renewal,'id'|'sourceVersionId'|'outcome'>&{period:string;noticeDays:number|null}
type Version=Stated&{contract:{currency:string;lines:PricedLine[]|null}}
export type NativeTerms=(Notice&{terms:Version[];renewals:Opportunity[]})[]
export const disputed='Conflicting decisions on corrected terms. Check the original approvals.'
const duplicate='Another opportunity represents these corrected terms.'

/** Keep every decision on its own paper. Only the current opportunity can
 * carry the revised terms, even if the correction changed just the price. */
export function resolveRenewals(accounts:NativeTerms){
 const reasons=new Map<string,string>()
 const waiting=new Map<string,{account:Notice;standing:Version;noticeDays?:number}>()
 for(const account of accounts){
  const {terms,renewals}=account
  for(const group of termBook(terms,new Map(renewals.map(r=>[r.period,r])))){
   const {current,standing}=group
   if(group.duplicate)for(const r of group.opportunities.values()){
    if(r!==current)reasons.set(r.id,group.conflict?disputed:duplicate)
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
  const reason=reasons.get(id),currentTerms=correction(id,renewal)
  return {...renewalBasis(renewal),...(reason?{counted:false,basis:reason}:{}),...(currentTerms?{currentTerms}:{})}
 }
 return {reasons,waiting,correction,details}
}

export async function accountRenewals(db:D1Database,accountId:string){
 const raw=await db.prepare(`SELECT (${nativeTermsSql(true)}) AS accounts`).bind(JSON.stringify([accountId])).first<string>('accounts')
 return resolveRenewals(JSON.parse(raw!))
}

export async function duplicateReason(db:D1Database,accountId:string,id:string){
 return (await accountRenewals(db,accountId)).reasons.get(id)
}
