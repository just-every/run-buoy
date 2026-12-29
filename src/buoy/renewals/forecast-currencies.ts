import type {ForecastRecord} from './forecast'
import {confirmedTotals,sumMinor as sum} from './comparison'

export const rateGap=(currency:string,day:string)=>'No '+currency+' reporting rate for '+day
export const deferredGap='Deferred outcome has no closed actual'
type Row=Pick<ForecastRecord,'currency'|'renewalDate'|'nativeArrMinor'|'termMinor'|'category'|'outcome'|'setAside'|'actualNativeMinor'|'gaps'|'correctedDeferral'|'decisionConflict'>
type InDoubt={billed:{arrMinor:number;currency:string}}
const closed=(row:Row)=>!!row.outcome&&row.outcome!=='deferred'
export const atRisk=(row:Row)=>!row.decisionConflict&&(!row.outcome||row.correctedDeferral)&&row.category==='at-risk'

/** What one renewal brings in its own currency, by the rules of the USD forecast. A missing exchange rate takes nothing from it. */
export function expected(row:Row){
 if(row.setAside)return 0
 if(closed(row))return row.actualNativeMinor
 // A correction supplies an open price. The earlier decision to wait
 // still explains the missing actual, and supplies no money of its own.
 return row.gaps.some(gap=>gap!==rateGap(row.currency,row.renewalDate)&&!(row.correctedDeferral&&gap===deferredGap))?null:row.nativeArrMinor
}

// A provider observation can be a forecast actual, but it isn't the
// before/after pair of a recorded contract. Keep that subset explicit.
const recordedContract=(r:ForecastRecord)=>!r.apart&&r.sourceKind!=='stripe-test'
export const confirmedContract=<T extends ForecastRecord>(r:T):r is T&{actualNativeMinor:number}=>
 recordedContract(r)&&!r.sourceIssue&&!r.decisionConflict&&r.actualNativeMinor!==null
function confirmed(rows:ForecastRecord[]){
 return confirmedTotals(rows.filter(recordedContract).map(r=>({
  before:r.nativeArrMinor,after:confirmedContract(r)?r.actualNativeMinor:null,lost:r.outcome==='churned',sourceGap:!!r.sourceIssue,
 })))
}

/** The forecast in the currencies the customers pay in, for a company that keeps no exchange rates. A sum in doubt is in no other figure. */
export const currencyTotals=(rows:readonly ForecastRecord[],questions:readonly InDoubt[])=>[...new Set([...rows.map(row=>row.currency),...questions.map(({billed})=>billed.currency)])].sort().map(currency=>{
 const own=rows.filter(row=>row.currency===currency),aside=(why:Row['setAside'])=>sum(own.filter(row=>row.setAside===why).map(row=>row.nativeArrMinor))
 const asked=questions.filter(({billed})=>billed.currency===currency)
 return {currency,count:own.length,confirmed:confirmed(own),expectedMinor:sum(own.map(expected)),
  worstMinor:sum(own.filter(row=>closed(row)||row.category==='commit').map(expected)),
  atRiskMinor:sum(own.filter(atRisk).map(expected)),
  actualCount:own.filter(row=>row.actualNativeMinor!==null).length,actualMinor:sum(own.map(row=>row.actualNativeMinor)),
  signedTermCount:own.filter(row=>row.termMinor!=null).length,signedTermMinor:sum(own.map(row=>row.termMinor??null)),
  inQuestionCount:asked.length,inQuestionMinor:sum(asked.map(({billed})=>billed.arrMinor)),
  notOfferedMinor:aside('not-offered'),endedMinor:aside('ended')}
})
