import {conflicting} from '../renewals/decisions'
import {outcomeName} from '../renewals/outcome-names'
import {date,escape,money,section} from './html'
import {personName,type State} from './types'
import type {RenewalPage} from './renewals'

type Renewal=RenewalPage['records'][number]
export const months=(count:number)=>count+(count===1?' month':' months')
/** ARR is a yearly rate, so every renewal also says what its own signed term brings. */
export function termText({termMonths,termMinor,currency,sourceKind}:{termMonths?:number|null;termMinor?:number|null;currency:string;sourceKind?:string}){
 if(termMonths!=null&&termMinor!=null)return `Signed for ${months(termMonths)}, ${money(termMinor,currency)} in all`
 return sourceKind==='stripe-test'?'Signed term not known from billing':'Signed term worth unavailable: not a whole number of months. Check that the contract end is the last covered day'
}
export const forecastName=(forecast:string)=>forecast==='not-judged'?'Forecast not judged':forecast

const notCounted=({counted,questions}:Renewal)=>(counted?'':' · Not counted')+(questions.length?' · Open question about its sum':'')
/** Where a renewal stands: its outcome, or what is known while nobody has recorded one. */
function standing({outcome,offer,renewalDate,decisionTerm,decisionConflict,sourceIssue}:Renewal){
 if(decisionConflict||decisionTerm&&conflicting(decisionTerm))return 'Conflicting decisions'
 if(sourceIssue)return 'Recorded outcome · '+outcomeName(outcome)+' · yearly change unresolved'
 if(decisionTerm?.accountOutcomes.length&&(!outcome||outcome==='deferred'))return outcomeName(decisionTerm.accountOutcomes[0])+' on the account only'
 if(outcome)return outcomeName(outcome)
 const sent=offer?.sent?'Offer sent, no answer recorded yet':''
 return renewalDate<new Date().toISOString().slice(0,10)?(sent||'No decision recorded')+', term ended':sent||'Open'
}

// A saved stage is useful history after the decision. A deferral still
// needs an answer and stays with the other work in its pipeline stage.
export const recorded=({decisionConflict,outcome}:Pick<Renewal,'decisionConflict'|'outcome'>)=>
 !!decisionConflict||!!outcome&&outcome!=='deferred'

const link=(r:Renewal)=>'<a href="/app/renewals?renewal='+encodeURIComponent(r.id)+'#renewal-record">'+escape(r.name)+'</a>'
function summary(r:Renewal,board:boolean){
 const rate=money(r.expectedArrMinor,r.currency)
 if(recorded(r))return '<strong>'+escape(standing(r))+'</strong>'+notCounted(r)+
  '<br>'+escape(r.quarter)+' · '+(r.sourceIssue?'Rate at approval':'Original rate')+' · '+rate+' a year'
 return escape(r.quarter)+' · '+(board?rate+' expected ARR, a yearly rate · '+escape(forecastName(r.forecast)):
  escape(r.stage)+' · '+rate+' a year · '+escape(standing(r)))+notCounted(r)
}

export function renewalBoard(records:Renewal[],stages:string[],state:State){
 const group=(title:string,rows:Renewal[])=>'<h3>'+escape(title)+'</h3><ul class="journal">'+rows.map(r=>
  '<li class="record"><h4>'+link(r)+'</h4><p>'+summary(r,true)+'</p><p>'+
  (r.sourceIssue?'At approval · ':'')+escape(termText(r))+'.</p><p>'+
  (r.sourceKind==='stripe-test'?'Billing period ends ':'Last covered day ')+date(r.renewalDate)+' · Notice '+
  (r.noticeDeadline?date(r.noticeDeadline):'not confirmed; the deadline may be earlier than the renewal date')+
  '</p><p>Owner '+escape(personName(state,r.ownerId))+(recorded(r)?'':' · '+escape(standing(r)))+'</p></li>').join('')+'</ul>'
 const active=records.filter(r=>!recorded(r)),history=records.filter(recorded)
 const pipeline=active.length||!history.length?stages.map(stage=>group(stage,active.filter(r=>r.stage===stage))).join(''):''
 const list=records.map(r=>'<li class="record">'+link(r)+'<p>'+summary(r,false)+'</p></li>').join('')
 return section('Renewal board',pipeline+(history.length?group('Recorded decisions',history):''),'renewal-board')+
  section('Renewal list',list?'<ul class="journal">'+list+'</ul>':'<p>No confirmed contract is inside the configured lead window. <a href="/app">Record recurring terms on an account</a>.</p>','renewal-list')
}
