import type {Renewal} from './index'
import type {Source} from './retention-sources'

type Basis=Pick<Renewal,'currency'|'expectedArrMinor'>&{agreement?:{sum:string|null}}
export type SourceIssue=
 | {gap:'missing_source';original:null;latest:Source|null}
 | {gap:'conflicting_source';original:Source;latest:Source}
export const missingSource={gap:'missing_source',original:null,latest:null} as const

/** Keep the second paper distinct from a disagreement between an approval
 * and its own source. Only two different rates give conflicting papers. */
export function conflictingPaper(source:Source|null,latest?:Source){
 return source&&latest&&(source.currency!==latest.currency||source.arrMinor!==latest.arrMinor)?latest:null
}

/** The original yearly rate is evidence, even when it can no longer
 * establish a comparison. A different version alone changes nothing. */
export function sourceIssue(renewal:Basis|undefined,source:Source|null,latest?:Source):SourceIssue|null{
 if(!source)return {...missingSource,latest:latest??null}
 const conflict=conflictingPaper(source,latest)
 if(conflict)return {gap:'conflicting_source',original:source,latest:conflict}
 // A reviewed choice to use the subscription amount can legitimately
 // differ from the paper. Still check the paper against its correction.
 if(renewal&&renewal.agreement?.sum!=='stripe'&&
  (renewal.currency!==source.currency||renewal.expectedArrMinor!==source.arrMinor))
  return {gap:'conflicting_source',original:source,latest:latest??source}
 return null
}

export function sumMinor(values:(number|null)[]){
 let total=0
 for(const value of values){
  if(value===null)return null
  total+=value
  if(!Number.isSafeInteger(total))return null
 }
 return total
}

type RenewalPair={before:number;after:number;lost:boolean}
// Sum the same pairs on both sides. A measured zero is money, whereas
// an empty set has no measured sum. Never net one renewal against another.
export function pairTotals(pairs:RenewalPair[],total:(values:number[])=>number|null){
 return {
  comparable:pairs.length,resolvedDueArrMinor:total(pairs.map(p=>p.before)),
  retainedArrMinor:total(pairs.map(p=>Math.min(p.before,p.after))),
  expansionArrMinor:total(pairs.map(p=>Math.max(0,p.after-p.before))),
  contractionArrMinor:total(pairs.map(p=>p.lost?0:Math.max(0,p.before-p.after))),
  lostArrMinor:total(pairs.map(p=>p.lost?p.before:0)),resultArrMinor:total(pairs.map(p=>p.after)),
 }
}

export type ContractComparison={before:number;after:number|null;lost:boolean;sourceGap:boolean}
/** Only recorded contracts belong in this subset. Keep counts of
 * incomplete terms alongside what can be measured in this currency. */
export function confirmedTotals(contracts:ContractComparison[]){
 const pairs=contracts.flatMap(({before,after,lost,sourceGap})=>sourceGap||after===null?[]:[{before,after,lost}])
 const churned=pairs.filter(p=>p.lost).length
 return {contracts:contracts.length,unresolvedSources:contracts.filter(r=>r.sourceGap).length,
  renewed:pairs.length-churned,churned,...pairTotals(pairs,values=>values.length?sumMinor(values):null)}
}
