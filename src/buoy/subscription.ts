import {usDay} from './core'
import {majorAmount} from './currencies'

/** What the company's billing tool shows about one subscription, carried in as
 * dated manual evidence. Buoy never reads or assumes a particular tool. */
export interface Subscription {
 observedAt:string;reference:string;currency:string
 /** Annual recurring amount after any reported change. */
 arrMinor:number
 termStart:string;termEnd:string
 change?:{on:string;fromArrMinor:number}
 /** The day a recorded cancellation ends the subscription. */
 endsOn?:string
}
const annual=(sub:Subscription,minor:number)=>`${sub.currency} ${majorAmount(minor,sub.currency)} a year`

export function subscriptionRisks(sub:Subscription|undefined){
 const reasons:string[]=[]
 if(sub?.endsOn)reasons.push(`Subscription cancelled: ${annual(sub,sub.arrMinor)} ends ${usDay(sub.endsOn)}, in ${sub.reference}.`)
 if(sub?.change&&sub.change.fromArrMinor>sub.arrMinor)reasons.push(`Subscription reduced from ${annual(sub,sub.change.fromArrMinor)} to ${annual(sub,sub.arrMinor)} on ${usDay(sub.change.on)}, in ${sub.reference}.`)
 return reasons
}

export type BillingConfirmation={status:'confirmed'|'awaiting'|'contradicted'|'not-reported';observedAt?:string;reference?:string}
/** An approved renewal is a person's decision. Billing confirms it once a new
 * term, starting on or after the renewal date, has begun by the observation. */
export function billingConfirmation(outcome:string,renewalDate:string,sub:Subscription|undefined):BillingConfirmation|null{
 if(!outcome.startsWith('renewed'))return null
 if(!sub)return {status:'not-reported'}
 const source={observedAt:sub.observedAt,reference:sub.reference}
 if(sub.termStart>=renewalDate&&sub.termStart<=sub.observedAt)return {status:'confirmed',...source}
 return {status:sub.endsOn?'contradicted':'awaiting',...source}
}
/** Reports count a renewal once reported billing shows it. Without a reported
 * subscription they keep counting the approved decision. */
export function awaitsBilling(outcome:string|null|undefined,renewalDate:string,sub:Subscription|null|undefined){
 return !!sub&&!!outcome&&['awaiting','contradicted'].includes(billingConfirmation(outcome,renewalDate,sub)?.status??'')
}
/** Stripe renewals wait for their own provider observation instead. */
export const heldByBilling=(r:{sourceKind?:string;outcome?:string|null;renewalDate:string},sub:Subscription|null|undefined)=>
 r.sourceKind!=='stripe-test'&&awaitsBilling(r.outcome,r.renewalDate,sub)
