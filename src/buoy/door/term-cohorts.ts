import {replacedRenewals} from '../renewals/replaced'
import {APPROVER_SQL} from '../renewals/outcomes'
import type {TermQuery} from './cohorts'
import {awaitsBilling} from '../subscription'
import {corrections} from '../revenue/corrections'
import {lastSql,standingTerms,termsOn} from '../revenue/terms'

type Term={
 accountId:string;start:string;end:string;lossDay:string;confirmedOn:string;reference:string;corrects:string|null;versionId:string;recordedAt:string;last:number
 positive:number;outcome:string|null;forecast:number;subscription:string|null
}

// The native period key survives contract revisions. Project only dates,
// activity and decision facts, without invoice, amount or evidence prose.
async function history(db:D1Database,asOf:string){
 const {results}=await db.prepare(`SELECT a.id AS accountId,
  json_extract(v.document,'$.contractStart') AS start,json_extract(v.document,'$.contractEnd') AS end,
  date(json_extract(v.document,'$.contractEnd'),'+1 day') AS lossDay,
  json_extract(v.document,'$.source.confirmedOn') AS confirmedOn,json_extract(v.document,'$.source.reference') AS reference,json_extract(v.document,'$.corrects') AS corrects,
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
// Between terms is not a loss either when the next ones were agreed before it.
function loss(opening:Term,terms:Term[],agreedOn:(term:Term)=>string,to:string,today:string){
 let current=opening
 while(current.lossDay && current.lossDay<to && current.lossDay<=today){
  const continuation=terms.find(term=>term.positive&&term.start<=current.lossDay&&term.end>=current.lossDay)
   ??terms.filter(term=>term.positive&&term.start>current.lossDay&&agreedOn(term)<=current.lossDay).sort((a,b)=>a.start.localeCompare(b.start))[0]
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
  const stated=versions.map(term=>({id:term.versionId,recordedAt:term.recordedAt,last:term.last,term,
   contract:{contractStart:term.start,contractEnd:term.end,...(term.corrects?{corrects:term.corrects}:{}),source:{reference:term.reference,confirmedOn:term.confirmedOn}}}))
  const periodKey=(term:Term)=>term.start+'/'+term.end,standing=new Set(standingTerms(stated).map(version=>periodKey(version.term))),periods=new Map<string,Term>()
  // Dates that were corrected are no renewal of their own, unless one was answered on them.
  for(const term of versions){
   const key=periodKey(term)
   if(!periods.has(key)&&(standing.has(key)||term.outcome))periods.set(key,term)
  }
  if(metric==='renewals'){
   // An answered opportunity stays in its original due window. Its corrected
   // terms have no second opportunity and must not add an unknown to the total.
   const answered=replacedRenewals(stated,stated.filter(v=>v.term.outcome),v=>v.contract)
   for(const term of periods.values()){
    if(!term.outcome&&!term.forecast&&answered.has(term.versionId))continue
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
  const opening=termsOn(stated,dayBefore).current?.term
  if(!opening){missingAccounts++;continue}
  if(!opening.positive||opening.lossDay<from)continue
  denominator++
  const agreed=corrections(stated).agreedOn,versionOf=new Map(stated.map(version=>[version.term,version]))
  const result=loss(opening,[...periods.values()],term=>agreed(versionOf.get(term)!),to,today)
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
