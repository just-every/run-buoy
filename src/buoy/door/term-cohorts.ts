import {APPROVER_SQL} from '../renewals/outcomes'
import type {TermQuery} from './cohorts'
import {awaitsBilling} from '../subscription'
import {lastSql,termsOn} from '../revenue/terms'

type Term={
 accountId:string;start:string;end:string;lossDay:string;confirmedOn:string;reference:string;versionId:string;recordedAt:string;last:number
 positive:number;outcome:string|null;forecast:number;subscription:string|null
}

// The native period key survives contract revisions. Project only dates,
// activity and decision facts, without invoice, amount or evidence prose.
async function history(db:D1Database,asOf:string){
 const {results}=await db.prepare(`SELECT a.id AS accountId,
  json_extract(v.document,'$.contractStart') AS start,json_extract(v.document,'$.contractEnd') AS end,
  date(json_extract(v.document,'$.contractEnd'),'+1 day') AS lossDay,
  json_extract(v.document,'$.source.confirmedOn') AS confirmedOn,json_extract(v.document,'$.source.reference') AS reference,
  v.id AS versionId,v.recorded_at AS recordedAt,${lastSql('v')} AS last,
  EXISTS(SELECT 1 FROM json_each(v.document,'$.lines') WHERE json_extract(value,'$.amountMinor')>0) AS positive,
  CASE WHEN json_extract(r.document,'$.approvedAt')<=? AND ${APPROVER_SQL}
   AND length(json_extract(r.document,'$.evidence'))>0 AND length(json_extract(r.document,'$.reason'))>0
   THEN json_extract(r.document,'$.outcome') END AS outcome,
  json_extract(r.document,'$.outcome') IS NULL AND json_extract(r.document,'$.forecast') IS NOT NULL AS forecast,
  json_extract(a.document,'$.subscription') AS subscription
  FROM buoy_accounts a
  LEFT JOIN buoy_recurring_contract_versions v ON v.account_id=a.id AND v.source_kind='person-confirmed' AND v.recorded_at<=?
  LEFT JOIN buoy_renewals r ON r.account_id=a.id AND r.period_key=json_array(json_extract(v.document,'$.contractStart'),json_extract(v.document,'$.contractEnd'))
   AND json_extract(r.document,'$.sourceKind') IS NULL AND r.created_at<=?
  ORDER BY confirmedOn DESC,v.recorded_at DESC,v.id DESC`).bind(asOf,asOf,asOf).all<Term>()
 const accounts=new Map<string,Term[]>()
 for(const row of results){
  const terms=accounts.get(row.accountId)??[]
  accounts.set(row.accountId,terms)
  // Reported billing that does not show the new term leaves the renewal unresolved.
  if(row.subscription&&awaitsBilling(row.outcome,row.end,JSON.parse(row.subscription)))row.outcome=null
  if(row.start)terms.push(row)
 }
 return accounts
}

const renewed=(term:Term)=>['renewed','renewed-with-contraction','renewed-with-expansion'].includes(term.outcome??'')

// Follow contiguous positive terms only. A renewal ending while the account
// is still covered is not a logo loss. A later reactivation cannot erase a loss.
function loss(opening:Term,terms:Term[],to:string,today:string){
 let current=opening
 while(current.lossDay && current.lossDay<to && current.lossDay<=today){
  const continuation=terms.find(term=>term.positive&&term.start<=current.lossDay&&term.end>=current.lossDay)
  if(!continuation){
   if(current.outcome==='churned')return 'lost'
   return renewed(current)?'retained':'unknown'
  }
  current=continuation
 }
 return 'retained'
}

export async function termCounts(db:D1Database,{metric,from,to,asOf}:TermQuery){
 const accounts=await history(db,asOf),today=asOf.slice(0,10)
 let numerator=0,denominator=0,forecasts=0,unknown=0,missingAccounts=0
 for(const versions of accounts.values()){
  if(!versions.length){missingAccounts++;continue}
  const periods=new Map<string,Term>()
  for(const term of versions){
   const key=term.start+'/'+term.end
   if(!periods.has(key))periods.set(key,term)
  }
  if(metric==='renewals'){
   for(const term of periods.values()){
    if(term.end<from||term.end>=to)continue
    denominator++
    if(renewed(term))numerator++
    else if(term.forecast)forecasts++
    else if(term.outcome!=='churned')unknown++
   }
   continue
  }
  // REPORT-001 uses the terms in force on the day before the opening boundary.
  const dayBefore=new Date(Date.parse(from)-86400000).toISOString().slice(0,10)
  const opening=termsOn(versions.map(term=>({id:term.versionId,recordedAt:term.recordedAt,last:term.last,term,
   contract:{contractStart:term.start,contractEnd:term.end,source:{reference:term.reference,confirmedOn:term.confirmedOn}}})),dayBefore).current?.term
  if(!opening){missingAccounts++;continue}
  if(!opening.positive||opening.lossDay<from)continue
  denominator++
  const result=loss(opening,[...periods.values()],to,today)
  if(result==='lost')numerator++
  if(result==='unknown')unknown++
 }
 if(missingAccounts===accounts.size)return {coverage:'no_source',reason:metric==='renewals'?'No recorded contract history.':'No confirmed opening account history.',numerator:null,denominator:null}
 if(metric==='churn'&&from>today)return {coverage:'partial',reason:'The opening boundary has not been observed.',numerator:null,denominator:null}
 const partial=missingAccounts>0||unknown>0||forecasts>0||to>today
 return {numerator,denominator,unknown,missingAccounts,...(metric==='renewals'?{forecasts}:{}),
  coverage:partial?'partial':'complete',
  reason:partial?'Missing terms, unresolved outcomes or an unfinished window limit coverage.':'All applicable retained native terms assessed.'}
}
