import {recorded,type Stated} from '../revenue/recorded'
import {inPlaceOf,standingTerms} from '../revenue/terms'
import {periodKey} from './replaced'

type Opportunity={sourceVersionId:string;outcome:string|null}

/**
 * Resolve one account before slicing by due date. A recorded answer belongs
 * to its original period. The standing terms determine coverage and current
 * work. A subsequent agreement may end on that very same day.
 */
export function termBook<Version extends Stated,Row extends Opportunity>(
 versions:readonly Version[],renewals:ReadonlyMap<string,Row>,
 // The revenue image used for current work omits earlier copies of a restated paper.
 omittedStart?:(row:Row)=>string,
){
 const groups=standingTerms(versions).map(standing=>({
  standing,key:periodKey(standing.contract),explicit:false,periods:new Map<string,Version[]>(),opportunities:new Map<string,Row>(),
 }))
 // Trace named corrections backwards in recording order. A first day can
 // change more than once, return to its old value or be used again later.
 const byStart=new Map(groups.map(group=>[group.standing.contract.contractStart,group]))
 const byVersion=new Map<string,typeof groups[number]>()
 for(const version of [...versions].sort(recorded).reverse()){
  const {contractStart,corrects}=version.contract
  const group=byStart.get(contractStart)
  if(!group)continue
  byVersion.set(version.id,group)
  if(corrects){
   group.explicit=true
   byStart.set(corrects,group)
  }
 }
 // Preserve the evidence order within each period. Use the opportunity's
 // source version to disambiguate dates reused by another agreement.
 const byPeriod=new Map<string,typeof groups[number]>()
 for(const version of versions){
  const key=periodKey(version.contract)
  let group=byVersion.get(version.id)
  if(!group){
   // Legacy corrections without a named start follow the generation rule.
   const replacement=inPlaceOf(versions,version.contract)
   if(!replacement)continue
   group=byVersion.get(replacement.id)!
  }
  const history=group.periods.get(key)??[]
  history.push(version)
  group.periods.set(key,history)
  if(!byPeriod.has(key)||version.id===renewals.get(key)?.sourceVersionId)byPeriod.set(key,group)
 }
 for(const [key,row] of renewals){
  const owner=byPeriod.get(key)??(omittedStart?byStart.get(omittedStart(row)):undefined)
  owner?.opportunities.set(key,row)
 }
 return groups.map(group=>{
  const {key,opportunities}=group
  // A deferral records the decision to wait. It cannot contradict a final
  // answer on the corrected opportunity. Never rank competing final answers.
  const decisions=[...opportunities].filter(([,row])=>row.outcome)
  const finals=decisions.filter(([,row])=>row.outcome!=='deferred')
  const answers=finals.length?finals:decisions
  const conflict=finals.length>1
  const answeredKey=answers.length===1?answers[0][0]:undefined
  const only=opportunities.size===1?[...opportunities.values()][0]:undefined
  const renewal=conflict?undefined:opportunities.get(answeredKey??key)??only
  // An older Worker may already have opened the corrected period. Use its
  // own ID and revision for the next decision, keeping the deferral intact.
  const standing=opportunities.get(key)
  const current=renewal?.outcome==='deferred'&&standing&&!standing.outcome?standing:renewal
  return {...group,conflict,renewal,current,answeredKey,duplicate:opportunities.size>1}
 })
}

// An answer fixes its period, even after a date correction. Compare the
// paper it used only with the effective version of those same dates in
// this agreement. Another contract can end on the very same day.
export function duePeriod<Version extends Stated,Row extends Opportunity>(
 group:ReturnType<typeof termBook<Version,Row>>[number],
){
 const key=group.answeredKey&&group.renewal?.outcome!=='deferred'?group.answeredKey:group.key
 const renewal=group.conflict?undefined:group.opportunities.get(key)
 const versions=group.periods.get(key)!
 const latest=key===group.key?group.standing:standingTerms(versions)[0]
 const source=renewal?versions.find(v=>v.id===renewal.sourceVersionId):latest
 return {key,renewal,versions,latest,source}
}
