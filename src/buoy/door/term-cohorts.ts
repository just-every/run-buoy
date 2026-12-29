import {periodKey} from '../renewals/replaced'
import {termBook} from '../renewals/term-book'
import {decisionBook,decisionSql} from '../renewals/decisions'
import {APPROVER_SQL} from '../renewals/outcomes'
import type {TermQuery} from './cohorts'
import {awaitsBilling} from '../subscription'
import {corrections} from '../revenue/corrections'
import {lastSql,termsOn} from '../revenue/terms'

type Term={
 accountId:string;start:string;end:string;lossDay:string;confirmedOn:string;reference:string;corrects:string|null;versionId:string;recordedAt:string;last:number
 renewalId:string|null;sourceVersionId:string;recordedOutcome:string|null
 positive:number;outcome:string|null;forecast:number;subscription:string|null;disputed?:boolean
}

// The native period key survives contract revisions. Project only dates,
// activity and decision facts, without invoice, amount or evidence prose.
async function history(db:D1Database,asOf:string){
 const [{results},decisions]=await db.batch<Term&{image:string}>([db.prepare(`SELECT a.id AS accountId,
  json_extract(v.document,'$.contractStart') AS start,json_extract(v.document,'$.contractEnd') AS end,
  date(json_extract(v.document,'$.contractEnd'),'+1 day') AS lossDay,
  json_extract(v.document,'$.source.confirmedOn') AS confirmedOn,json_extract(v.document,'$.source.reference') AS reference,json_extract(v.document,'$.corrects') AS corrects,
  v.id AS versionId,v.recorded_at AS recordedAt,${lastSql('v')} AS last,
  EXISTS(SELECT 1 FROM json_each(v.document,'$.lines') WHERE json_extract(value,'$.amountMinor')>0) AS positive,
  r.id AS renewalId,json_extract(r.document,'$.sourceVersionId') AS sourceVersionId,json_extract(r.document,'$.outcome') AS recordedOutcome,
  CASE WHEN json_extract(r.document,'$.approvedAt')<=? AND ${APPROVER_SQL}
   AND length(json_extract(r.document,'$.evidence'))>0 AND length(json_extract(r.document,'$.reason'))>0
   THEN json_extract(r.document,'$.outcome') END AS outcome,
  json_extract(r.document,'$.outcome') IS NULL AND json_extract(r.document,'$.forecast') IS NOT NULL AS forecast,
  json_extract(a.document,'$.subscription') AS subscription
  FROM buoy_accounts a
  LEFT JOIN buoy_recurring_contract_versions v ON v.account_id=a.id AND v.source_kind='person-confirmed' AND v.recorded_at<=?
  LEFT JOIN buoy_renewals r ON r.account_id=a.id AND r.period_key=json_array(json_extract(v.document,'$.contractStart'),json_extract(v.document,'$.contractEnd'))
   AND json_extract(r.document,'$.sourceKind') IS NULL AND r.created_at<=?
  ORDER BY confirmedOn DESC,v.recorded_at DESC,v.id DESC`).bind(asOf,asOf,asOf),
  db.prepare(decisionSql()+' AS image')])
 const {disputedIds}=decisionBook(JSON.parse(decisions.results[0].image),asOf)
 const accounts=new Map<string,Term[]>()
 for(const row of results){
  const terms=accounts.get(row.accountId)??[]
  accounts.set(row.accountId,terms)
  // Keep the recorded answer to anchor the period, even when it cannot
  // establish a result. A separate successor can still continue coverage.
  row.disputed=!!row.renewalId&&disputedIds.has(row.renewalId)
  if(row.disputed||row.subscription&&awaitsBilling(row.outcome,row.end,JSON.parse(row.subscription)))row.outcome=null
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
   if(current.disputed)return 'disputed'
   if(current.outcome==='churned')return 'lost'
   return renewed(current)?'retained':'unknown'
  }
  current=continuation
 }
 return 'retained'
}

export async function termCounts(db:D1Database,{metric,from,to,asOf}:TermQuery){
 const accounts=await history(db,asOf),today=asOf.slice(0,10)
 let numerator=0,denominator=0,forecasts=0,unknown=0,missingAccounts=0,duplicates=false,conflict=false
 for(const versions of accounts.values()){
  if(!versions.length){missingAccounts++;continue}
  const stated=versions.map(term=>({id:term.versionId,recordedAt:term.recordedAt,last:term.last,term,
   contract:{contractStart:term.start,contractEnd:term.end,...(term.corrects?{corrects:term.corrects}:{}),source:{reference:term.reference,confirmedOn:term.confirmedOn}}}))
  const opportunities=new Map(stated.flatMap(({term,contract})=>term.renewalId?[[periodKey(contract),{
   sourceVersionId:term.sourceVersionId,outcome:term.recordedOutcome,term,
  }] as const]:[]))
  const groups=termBook(stated,opportunities)
  if(metric==='renewals'){
   for(const {standing,renewal,duplicate} of groups){
    // A final answer fixes the window. A deferral follows the corrected term.
    const end=renewal?.outcome&&renewal.outcome!=='deferred'?renewal.term.end:standing.term.end
    if(end<from||end>=to)continue
    duplicates||=duplicate
    denominator++
    if(renewal?.term.disputed){unknown++;conflict=true}
    else if(renewal&&renewed(renewal.term))numerator++
    else if(renewal?.term.forecast)forecasts++
    else if(renewal?.term.outcome!=='churned')unknown++
   }
   continue
  }
  // REPORT-001 uses the terms in force on the day before the opening boundary.
  const dayBefore=new Date(Date.parse(from)-86400000).toISOString().slice(0,10)
  const opening=termsOn(stated,dayBefore).current?.term
  if(!opening){missingAccounts++;continue}
  if(!opening.positive||opening.lossDay<from)continue
  denominator++
  const agreed=corrections(stated).agreedOn,versionOf=new Map(stated.map(version=>[version.id,version]))
  // Only standing dates can continue coverage. Leaving a corrected-away
  // version here would let the expired term continue itself.
  const coverage=groups.map(({standing,renewal,conflict})=>({...standing.term,outcome:renewal?.term.outcome??null,disputed:conflict||renewal?.term.disputed}))
  const atStart=coverage.find(term=>term.versionId===opening.versionId)??opening
  const result=loss(atStart,coverage,term=>agreed(versionOf.get(term.versionId)!),to,today)
  if(result==='lost')numerator++
  if(result==='disputed')conflict=true
  if(result==='unknown'||result==='disputed')unknown++
 }
 if(missingAccounts===accounts.size)return {coverage:'no_source',reason:metric==='renewals'?'No recorded contract history.':'No confirmed opening account history.',numerator:null,denominator:null}
 if(metric==='churn'&&from>today)return {coverage:'partial',reason:'The opening boundary has not been observed.',numerator:null,denominator:null}
 const partial=duplicates||missingAccounts>0||unknown>0||forecasts>0||to>today
 return {numerator,denominator,unknown,missingAccounts,...(metric==='renewals'?{forecasts}:{}),
  coverage:partial?'partial':'complete',
  reason:conflict?'Conflicting decisions leave outcomes unknown. Review the original approvals.':duplicates?'Multiple opportunities for corrected terms. Check the original decisions.':partial?'Missing terms, unresolved outcomes or an unfinished window limit coverage.':'All applicable retained native terms assessed.'}
}
