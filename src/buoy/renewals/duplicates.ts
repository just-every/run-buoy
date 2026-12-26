import {lastSql} from '../revenue/terms'
import type {Stated} from '../revenue/recorded'
import {termBook} from './term-book'

// Keep the period history in the forecast's fenced image. Only accounts with
// multiple native opportunities need it. A separate subscription can have
// exactly the same dates, so never key it as a native contract.
export const duplicateTermsSql=(oneAccount=false)=>`SELECT json_group_array(json_object(
 'terms',json((SELECT json_group_array(json_object('id',v.id,'recordedAt',v.recorded_at,'last',${lastSql('v')},
  'contract',json_object('contractStart',json_extract(v.document,'$.contractStart'),'contractEnd',json_extract(v.document,'$.contractEnd'),
   'corrects',json_extract(v.document,'$.corrects'),'source',json_extract(v.document,'$.source'))))
  FROM buoy_recurring_contract_versions v WHERE v.account_id=a.account_id)),
 'renewals',json(a.renewals))) FROM (
  SELECT account_id,json_group_array(json_object('id',id,'period',period_key,'sourceVersionId',json_extract(document,'$.sourceVersionId'),
   'outcome',json_extract(document,'$.outcome'))) AS renewals
  FROM buoy_renewals WHERE ${oneAccount?'account_id=? AND ':''}json_extract(document,'$.sourceKind') IS NULL
  GROUP BY account_id HAVING count(*)>1 ORDER BY account_id) a`

export type DuplicateTerms={terms:Stated[];renewals:{id:string;period:string;sourceVersionId:string;outcome:string|null}[]}[]
export const disputed='Conflicting decisions on corrected terms. Check the original approvals.'
const duplicate='Another opportunity represents these corrected terms.'

/** Keep every record. Only one can carry current work or a forecast. */
export function duplicateReasons(accounts:DuplicateTerms){
 const reasons=new Map<string,string>()
 for(const {terms,renewals} of accounts){
  for(const group of termBook(terms,new Map(renewals.map(r=>[r.period,r])))){
   if(!group.duplicate)continue
   for(const r of group.opportunities.values()){
    if(r!==group.current)reasons.set(r.id,group.conflict?disputed:duplicate)
   }
  }
 }
 return reasons
}

export async function duplicateReason(db:D1Database,accountId:string,id:string){
 const raw=await db.prepare(`SELECT (${duplicateTermsSql(true)}) AS accounts`).bind(accountId).first<string>('accounts')
 return duplicateReasons(JSON.parse(raw!)).get(id)
}
