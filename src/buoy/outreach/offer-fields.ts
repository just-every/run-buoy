import {spokenAmount} from '../currencies'
import type {EmailTemplate} from '../play/email-drafts'
import {offerWorth} from '../revenue/model'
import type {RenewalPaperwork} from '../revenue/types'

/** What a renewal message can say about the offer the company saved for that renewal. */
export const offerFields=['offer.price','offer.start','offer.end']
export const NO_OFFER='This text names the offer. The owner or an administrator saves the offer for this renewal first, and again when its terms were corrected since.'
export const OFFER_LEFT='This message carried the saved offer. Record that with buoy.renewal.offer_sent, or ask staff to: the day of this message, and its delivery ID as the reference.'

export const namesOffer=({subject,body}:EmailTemplate)=>/\{\{\s*offer\./.test(subject+body)

const DAY=86400000,day=(time:number)=>new Date(time).toISOString().slice(0,10)
/** The last covered day of a term. A month without the first day's number ends the term on its last day. */
function lastDay(start:string,months:number){
 const [year,month,date]=start.split('-').map(Number),index=month-1+months
 const next=Date.UTC(year,index,date),limit=Date.UTC(year,index+1,1)
 return day(Math.min(next,limit)-DAY)
}

/** Null until another term is offered. The price is for the whole term, not a yearly rate. */
export function offerValues(offer:RenewalPaperwork['offer'],renewalDate:string):Record<string,string>|null{
 const worth=offer?.decision==='offer'?offerWorth(offer):null
 if(offer?.decision!=='offer'||!worth)return null
 const start=offer.firstDay??day(Date.parse(renewalDate)+DAY)
 return {'offer.price':spokenAmount(worth.termMinor,offer.currency),'offer.start':start,'offer.end':lastDay(start,offer.months)}
}
