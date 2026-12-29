import {offerView,signedTerm} from '../revenue/model'
import type {RenewalPaperwork} from '../revenue/types'
import type {Renewal} from './index'

/** A generated renewal has no forecast until somebody gives it one. */
export const NOT_JUDGED='not-judged'
export type Forecast='commit'|'likely'|'at-risk'|typeof NOT_JUDGED

/** When each renewal first got a forecast from a person or an agent. A move that hands it to a colleague judges nothing. */
export const JUDGED_SQL=`SELECT record_id,min(recorded_at) AS judgedAt FROM buoy_renewal_history
 WHERE field_key IN ('pipeline','forecast-override') AND actor<>'system:move-in' AND json_extract(new_value,'$.forecast')<>'${NOT_JUDGED}' GROUP BY record_id`

// Renewals were once generated as likely. The history shows which of those
// anybody judged, so the stored record stays as it is and only its reading changes.
export const judgedForecast=<Stored extends string>(stored:Stored,judgedAt:string|null|undefined,at?:string)=>
 stored==='likely'&&(!judgedAt||at!==undefined&&judgedAt>at)?NOT_JUDGED:stored

/** One stored renewal as every reader shows it: who judged it, what its signed term is worth and what the company offers. */
export function readRenewal<Stored extends Renewal>(renewal:Stored,paperwork:string|null,judgedAt:string|null){
 return {...renewal,forecast:judgedForecast(renewal.forecast,judgedAt),...signedTerm(renewal),offer:offerView(paperwork?JSON.parse(paperwork) as RenewalPaperwork:{})}
}
/** Where an owner or administrator decides whether to offer another term. */
export const offerHref=(renewalId:string)=>'/app/renewals?renewal='+encodeURIComponent(renewalId)+'#renewal-offer'
/** The same form with an offer filled in, for an agent to complete. A changed renewal ends the suggestion. */
export const suggestOfferHref=(renewalId:string,revision:string)=>'/app/renewals?renewal='+encodeURIComponent(renewalId)+'&revision='+encodeURIComponent(revision)
 +'&amountMinor={amountMinor}&frequency={monthly|annual|term}&months={months}&reference={reference}#renewal-offer-editor'
/** A final approval still has an offer record, but no editable offer. */
export function offerLinks(id:string,revision:string,outcome:string|null){
 return {offerHref:offerHref(id),...(!outcome||outcome==='deferred'?{suggestOfferHref:suggestOfferHref(id,revision)}:{})}
}
/** Where an owner or administrator reads several prepared outcomes or offers and answers those they tick. */
export const TOGETHER_PATH='/app/renewals/together'
/** One page for the offer, the person, the sum and every word, with one answer. It shows what is true when it opens. */
export const letterLink=(renewalId:string)=>'/app/renewals/letter?renewal='+encodeURIComponent(renewalId)
 +'&amountMinor={amountMinor}&frequency={monthly|annual|term}&months={months}&reference={reference}&name={name}&email={email}&template={check-in|review}&source={how you know they want it}'
