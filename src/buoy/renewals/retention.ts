import {RENEWAL_OUTCOMES,namedApprover} from './outcomes'
import {awaitsBilling,type Subscription} from '../subscription'
import {inPlaceOf,standingTerms} from '../revenue/terms'
import {replacementObservation,subscriptionEvidence,type BookAccount,type Opportunity,type Source,type Window} from './retention-sources'

type Bucket='retained'|'expanded'|'contracted'|'lost'|'unresolved'
const movement=new Map<string,Bucket>([
 ['renewed','retained'],['renewed-with-expansion','expanded'],['renewed-with-contraction','contracted'],['churned','lost'],
])
type Evidence={
 start:string;end:string;currency:string;renewal?:Opportunity
 due:Source|null;opening:Source|null;billing:Source|null;conflict?:Source;subscription:Subscription|null
}
type Exclusion={accountId:string;dueOn:string;reason:string;renewalId:string|null;sourceId:string|null;replacementId:string|null}

function decision(r:Opportunity|undefined,window:Window,gaps:string[]){
 const outcome=r?.outcome&&RENEWAL_OUTCOMES.includes(r.outcome)?r.outcome:null
 const approvedAt=r?.approvedAt&&Number.isFinite(Date.parse(r.approvedAt))&&r.approvedAt<=window.asOf?r.approvedAt:null
 let bucket:Bucket='unresolved'
 if(!r)gaps.push('no_opportunity')
 else if(!r.outcome)gaps.push('open_forecast')
 else if(!outcome||!approvedAt||!namedApprover(r.approvedBy)||!r.reason?.trim()||!r.evidence?.trim())gaps.push('unverified_decision')
 else if(outcome==='deferred')gaps.push('deferred')
 else bucket=movement.get(outcome)??'unresolved'
 const timing=!outcome?'open':!approvedAt?'current_only':approvedAt.slice(0,10)<window.to?'by_end':'after_end'
 return {outcome,approvedAt,bucket,timing}
}
function consistent(bucket:Bucket,before:number,after:number){
 switch(bucket){
  case 'retained':return after===before
  case 'expanded':return after>before
  case 'contracted':return after<before
  case 'lost':return after===0
  case 'unresolved':return false
 }
}

function detail(accountId:string,term:Evidence,window:Window){
 const {renewal:r,start,end,currency,due,billing,conflict}=term
 const future=window.from>window.asOf.slice(0,10)
 const opening=future?null:term.opening
 const gaps:string[]=[]
 const status=decision(r,window,gaps)
 // The owner said that this agreement goes by the sum Stripe bills.
 const answered=r?.agreement?.sum==='stripe'
 const disputed=!!conflict||!!r&&!!due&&!answered&&(r.expectedArrMinor!==due.arrMinor||r.currency!==due.currency)
 if(!due)gaps.push('missing_source')
 if(disputed)gaps.push('conflicting_source')
 if(future)gaps.push('opening_not_yet_observed')
 else if(!opening)gaps.push(start>=window.from?'started_in_window':'no_opening_history')
 else if(opening.currency!==currency)gaps.push('opening_currency_changed')
 const dueArrMinor=due&&!disputed?answered?r.expectedArrMinor:due.arrMinor:null
 const proposed=r?.resultArrMinor
 const approvedArrMinor=proposed!==undefined&&Number.isSafeInteger(proposed)&&proposed>=0&&status.bucket!=='unresolved'?proposed:null
 if(status.bucket!=='unresolved'&&approvedArrMinor===null)gaps.push('missing_result')
 if(dueArrMinor===null||approvedArrMinor===null)status.bucket='unresolved'
 else if(!consistent(status.bucket,dueArrMinor,approvedArrMinor)){
  gaps.push('inconsistent_result')
  status.bucket='unresolved'
 }
 // A person approved the renewal, but reported billing does not show the new term yet.
 if(r&&r.sourceKind!=='stripe-test'&&awaitsBilling(status.outcome,end,term.subscription)){
  gaps.push('billing_not_confirmed')
  status.bucket='unresolved'
 }
 const resultArrMinor=status.bucket==='unresolved'?null:approvedArrMinor
 const differenceMinor=billing&&approvedArrMinor!==null?billing.arrMinor-approvedArrMinor:null
 if(r?.sourceKind==='stripe-test'&&approvedArrMinor!==null){
  if(!billing)gaps.push('no_later_observation')
  else if(differenceMinor!==0)gaps.push('billing_variance')
 }
 // Project just the source coordinates and money. Contract lines, staff,
 // decision prose, provider customer identities and contacts stay private.
 const source=(s:Source|null)=>s&&({id:s.id,on:s.on,recordedAt:s.recordedAt,currency:s.currency,arrMinor:s.arrMinor})
 return {
  accountId,href:r?'/app/forecast?period=month&start='+end.slice(0,7)+'-01#forecast-'+encodeURIComponent(r.id):'/app/accounts/'+encodeURIComponent(accountId),
  renewalId:r?.id??null,revision:r?.revision??null,
  sourceKind:r?.sourceKind??due?.statedBy??'person-confirmed',contractStart:start,dueOn:end,currency,...status,
  source:source(due),opening:source(opening),conflictingSource:source(conflict??null),billing:source(billing),differenceMinor,
  dueArrMinor,approvedArrMinor,resultArrMinor,gaps,
 }
}
export type DueRow=ReturnType<typeof detail>

// A refreshed date on the same contract start replaces the previous due
// date. Resolve before slicing the window, including moves out of the book.
// A new, successive contract on the same account is a separate commitment.
export function dueBook(book:Map<string,BookAccount>,window:Window){
 const rows:DueRow[]=[],excluded:Exclusion[]=[]
 const inWindow=(day:string)=>day>=window.from&&day<window.to
 let missingHistoryAccounts=0
 for(const account of book.values()){
  const {accountId,contracts,renewals,subscription}=account
  const exclude=(dueOn:string,reason:string,r?:Opportunity,sourceId=r?.sourceVersionId,replacementId?:string)=>{
   excluded.push({accountId,dueOn,reason,renewalId:r?.id??null,sourceId:sourceId??null,replacementId:replacementId??null})
  }
  const periods=new Map<string,typeof contracts>()
  for(const v of contracts){
   const key=JSON.stringify([v.start,v.end])
   const versions=periods.get(key)??[]
   versions.push(v)
   periods.set(key,versions)
  }
  const current=new Map<string,typeof contracts[number]>(),stated=contracts.map(v=>v.terms),standing=new Set(standingTerms(stated).map(v=>v.id))
  for(const [key,versions] of periods){
   const latest=versions[0],{start,end}=latest,r=renewals.get(key)
   const previous=current.get(start)
   if(!previous)current.set(start,latest)
   if(!inWindow(end))continue
   if(previous){exclude(end,'superseded_date',r,latest.id,previous.id);continue}
   // Dates that were corrected, also their first day, are due on the terms in their place, unless this renewal was answered.
   const corrected=!r?.outcome&&!versions.some(v=>standing.has(v.id))?inPlaceOf(stated,latest.terms.contract):null
   if(corrected){exclude(end,'superseded_date',r,latest.id,corrected.id);continue}
   const due=r?versions.find(v=>v.id===r.sourceVersionId)??null:latest
   const opening=start<window.from?versions.find(v=>v.on<window.from)??null:null
   // A closed opportunity keeps its own version even if a subsequent
   // confirmation changes that period. Do not quietly reprice the decision.
   const conflict=due&&(due.currency!==latest.currency||due.arrMinor!==latest.arrMinor)?latest:undefined
   rows.push(detail(accountId,{start,end,currency:r?.agreement?.sum==='stripe'?r.currency:due?.currency??latest.currency,renewal:r,due,opening,billing:null,conflict,subscription},window))
  }
  for(const [key,r] of renewals){
   const end=r.renewalDate,start=r.contractStart
   if(!inWindow(end)||periods.has(key))continue
   if(!r.sourceKind){
    rows.push(detail(accountId,{start,end,currency:r.currency,renewal:r,due:null,opening:null,billing:null,subscription},window))
    continue
   }
   // REPORT-001 gives a confirmed account contract precedence. A parallel
   // subscription is not evidence of another sale on top of that contract,
   // unless a person said that the two are separate agreements.
   const replacement=replacementObservation(account,r)
   if(replacement){exclude(end,'superseded_date',r,r.sourceVersionId,replacement);continue}
   const manual=[...current.values()].find(v=>v.start<=end&&v.end>=start)
   if(manual&&!r.separate||r.apart==='question'||r.apart==='same'){exclude(end,'parallel_billing',r,r.sourceVersionId,manual?.id);continue}
   rows.push(detail(accountId,{start,end,currency:r.currency,renewal:r,...subscriptionEvidence(account,r,window.from),subscription},window))
  }
  if(!contracts.length&&!renewals.size)missingHistoryAccounts++
  if(inWindow(account.renewalDate)&&!contracts.some(v=>v.end===account.renewalDate)&&
   ![...renewals.values()].some(r=>r.renewalDate===account.renewalDate))exclude(account.renewalDate,'account_date_only')
 }
 rows.sort((a,b)=>a.dueOn.localeCompare(b.dueOn)||a.accountId.localeCompare(b.accountId)||a.contractStart.localeCompare(b.contractStart)||a.currency.localeCompare(b.currency))
 return {rows,excluded,missingHistoryAccounts}
}
