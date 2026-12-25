import {usDay} from '../core'
import {spokenAmount} from '../currencies'
import type {DirectedDay} from './readers'

export const inDays=(left:number)=>left<0?`${-left} ${left===-1?'day':'days'} ago`:left===0?'today':left===1?'tomorrow':`in ${left} days`

/** What the terms do by themselves. Only a confirmed paper says whether they renew. */
const alone=({autoRenew,endsOn,left}:DirectedDay)=>autoRenew===true?`If nobody acts, they renew themselves after ${usDay(endsOn)}${left<0?', and the day to stop that has gone by':''}.`
 :autoRenew===false?`If nobody acts, they end on ${usDay(endsOn)} and nothing follows.`
 :`They run until ${usDay(endsOn)}. Nobody has confirmed whether they renew themselves or end then, so read the contract.`
const offered=({offer}:DirectedDay)=>offer?.decision==='do-not-offer'?'You decided to offer no other term.'
 :offer?.sentOn?`Your offer went out on ${usDay(offer.sentOn)}. No answer is recorded.`
 :offer?'Your offer is saved. Nothing records that it was sent.':'No offer is decided yet.'
const worth=({yearly,inDoubt}:DirectedDay)=>[
 ...(yearly?[`${spokenAmount(yearly.minor,yearly.currency)} a year${yearly.confirmed?'':' by the sheet this customer came from, not confirmed'}.`]:inDoubt.length?[]:['No amount is recorded.']),
 ...inDoubt.map(({subscriptionId,currency,yearlyMinor})=>`In doubt and in no sum here: ${spokenAmount(yearlyMinor,currency)} a year, billed by Stripe subscription ${subscriptionId}. Nobody has said yet whether it is the same agreement as the recorded contract.`),
].join(' ')

/** One notice day, or one last day of terms that just end, in plain words. A colleague who may not read the money reads the days only. */
export function noticeWords(day:DirectedDay){
 if(day.justEnds)return {when:`These terms end on ${usDay(day.day)}, ${inDays(day.left)}. No day to give notice is recorded.`,
  facts:day.money?[worth(day),day.autoRenew===false?'They do not renew themselves.':'Nobody has confirmed whether they renew themselves, so read the contract.',offered(day)]:[],why:day.why}
 return {when:`Last day to give notice ${day.left<0?'was':'is'} ${usDay(day.day)}, ${inDays(day.left)}${day.assumed?' (by the notice period on the account, which is not confirmed for these terms)':''}.`,
  facts:day.money?[worth(day),alone(day),offered(day)]:[`The terms run until ${usDay(day.endsOn)}.`],why:day.why}
}
export const AFTERWARDS='After its last day to give notice, terms that renew themselves run on for another period, and the others end with nothing in their place.'
export const JUST_ENDS='A contract without a notice period that does not renew itself ends on its last day with nothing in its place, unless somebody agrees new terms before then.'

/** The money at stake, one total for each currency, of the days this person may read it for. */
export function noticeSum(days:DirectedDay[]){
 const totals=new Map<string,number>()
 for(const {money,yearly} of days)if(money&&yearly)totals.set(yearly.currency,(totals.get(yearly.currency)??0)+yearly.minor)
 return [...totals].sort(([a],[b])=>a.localeCompare(b)).map(([currency,minor])=>spokenAmount(minor,currency)).join(' + ')
}
