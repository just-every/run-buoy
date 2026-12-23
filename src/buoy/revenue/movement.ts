export type Movement='new'|'expansion'|'contraction'|'churn'|'between-terms'|'resumed'|'reactivation'|'unchanged'|'zero'
/**
 * The one rule for how a customer's revenue moved between two days, for the
 * account page, the month and every report period. A day without revenue is a
 * loss only when no next terms were agreed by then. With them agreed, the
 * customer is between terms, and their start is a resumption, not a return.
 */
export function movement(startMinor:number,endMinor:number,{earlier,startsBetween=false,endsBetween=false}:{earlier:boolean;startsBetween?:boolean;endsBetween?:boolean}):Movement {
 if(startMinor>0)return endMinor>startMinor?'expansion':endMinor===startMinor?'unchanged':endMinor>0?'contraction':endsBetween?'between-terms':'churn'
 if(endMinor>0)return startsBetween?'resumed':earlier?'reactivation':'new'
 return endsBetween?'between-terms':startsBetween?'churn':'zero'
}
export const BETWEEN_TERMS_RULE='A customer whose terms ended while the next ones were already agreed is between terms: no revenue counts on those days, but it is neither churn nor, when the next terms begin, new or reactivated revenue. When nothing was agreed by the measured day it is churn, and terms agreed later are a reactivation.'
