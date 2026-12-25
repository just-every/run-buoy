import {spokenAmount} from '../currencies'
import type {EmailTemplate} from '../play/email-drafts'
import type {Renewal} from '../renewals'
import {months,quantityText} from '../renewals/offer-match'
import {offerWorth,signedTerm} from '../revenue/model'
import type {RenewalOffer} from '../revenue/types'

/** What a renewal message can say about the offer the company saved for that renewal, and about the terms it follows. */
export const offerFields=['offer.price','offer.start','offer.end','offer.quantities','offer.priceBefore']
export const NO_OFFER='This text names the offer. The owner or an administrator saves the offer for this renewal first, and again when its terms were corrected since.'
export const OFFER_LEFT='This message carried the saved offer. Record that with buoy.renewal.offer_sent, or ask staff to: the day of this message, and its delivery ID as the reference.'

const named=({subject,body}:EmailTemplate)=>[...(subject+' '+body).matchAll(/\{\{\s*(offer\.\w+)/g)].map(match=>match[1])
/** Whether a text states what is offered. The price until now alone offers nothing. */
export const namesOffer=(text:EmailTemplate)=>named(text).some(field=>field!=='offer.priceBefore')

const DAY=86400000,day=(time:number)=>new Date(time).toISOString().slice(0,10)
/** The last covered day of a term. A month without the first day's number ends the term on its last day. */
export function lastDay(start:string,months:number){
 const [year,month,date]=start.split('-').map(Number),index=month-1+months
 const next=Date.UTC(year,index,date),limit=Date.UTC(year,index+1,1)
 return day(Math.min(next,limit)-DAY)
}

type Terms=Pick<Renewal,'contractStart'|'renewalDate'|'expectedArrMinor'|'currency'|'sourceKind'|'questions'>
/** The price of the running term with its length, or why a customer cannot be told one. */
function priceBefore(terms:Terms):{words:string}|{missing:string}{
 const {termMonths,termMinor}=signedTerm(terms),cannot=(why:string)=>({missing:'This text names the price until now, and '+why})
 if(terms.sourceKind)return cannot('this renewal comes from Stripe alone, which states no signed term. Record the contract first.')
 if(terms.questions?.length)return cannot('Buoy still asks whether the contract and a Stripe subscription are one agreement. Answer that on the renewal first.')
 if(termMonths===null)return cannot(`the recorded terms, ${terms.contractStart} through ${terms.renewalDate}, are not a whole number of months. Correct them first.`)
 if(!termMinor)return cannot('the recorded contract states no price. Correct it first.')
 return {words:`${spokenAmount(termMinor,terms.currency)} for ${months(termMonths)}`}
}

/** What the fields of one text say, or the first reason why it cannot be filled in. A field is never left out, blank or guessed.
 * The offered price is for the whole term, not a yearly rate. */
export function offerValues(text:EmailTemplate,offer:RenewalOffer|undefined,terms:Terms):{values:Record<string,string>}|{missing:string}{
 const fields=named(text),worth=offer?.decision==='offer'?offerWorth(offer):null
 if(!fields.length)return {values:{}}
 if(offer?.decision!=='offer'||!worth)return {missing:NO_OFFER}
 const unknown=fields.find(field=>!offerFields.includes(field))
 if(unknown)return {missing:`This text names ${unknown}, which this version of Buoy cannot fill in. The owner takes it out under Customer messages.`}
 const start=offer.firstDay??day(Date.parse(terms.renewalDate)+DAY)
 const values:Record<string,string>={'offer.price':spokenAmount(worth.termMinor,offer.currency),'offer.start':start,'offer.end':lastDay(start,offer.months)}
 if(fields.includes('offer.quantities')){
  if(!offer.quantities?.length)return {missing:'This text names the offered quantities, and the offer states none. Save the offer again with its products and quantities.'}
  values['offer.quantities']=quantityText(offer.quantities)
 }
 if(fields.includes('offer.priceBefore')){
  const before=priceBefore(terms)
  if('missing' in before)return before
  values['offer.priceBefore']=before.words
 }
 return {values}
}
