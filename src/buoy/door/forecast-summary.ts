import type {JsonSchema} from '../../modules/agent-door/index.ts'
import {billingGaps,counted,type ForecastRecord,type prepareForecast} from '../renewals/forecast'
import {objectSchema} from './schema'
import {confirmedSchema} from './retention-schema'

const fields=(properties:Record<string,JsonSchema>)=>objectSchema(properties,Object.keys(properties))
const period={enum:['month','quarter']}
const day={type:'string',format:'date'}
const count={type:'integer',minimum:0}
const money={type:['integer','null'],minimum:0,maximum:Number.MAX_SAFE_INTEGER}
const issues=['missing_fx','stale_billing','billing_unavailable','missing_actual','deferred'] as const
const gaps={type:'array',uniqueItems:true,items:{enum:issues}}
const basis={count,expectedUsdMinor:money,gaps}
const currencies={type:'array',items:fields({currency:{type:'string'},count,confirmed:confirmedSchema,expectedMinor:money,worstMinor:money,atRiskMinor:money,actualCount:count,actualMinor:money,
 signedTermCount:count,signedTermMinor:money,inQuestionCount:count,inQuestionMinor:money,notOfferedMinor:money,endedMinor:money})}
export const forecastInput=fields({period,start:{...day,description:'First UTC day of the month or calendar quarter.'}})
export const forecastOutput=fields({
 window:fields({period,start:day,end:day,on:day,closed:{type:'boolean'}}),
 definition:{type:'string'},
 summary:fields({...basis,currencies,worstUsdMinor:money,atRiskUsdMinor:money,actualCount:count,actualUsdMinor:money,signedTermCount:count,signedTermUsdMinor:money,notJudgedCount:count,inQuestionCount:count,inQuestionUsdMinor:money,notOfferedCount:count,notOfferedUsdMinor:money,endedCount:count,endedUsdMinor:money}),
 retained:{oneOf:[{type:'null'},fields({on:day,...basis})]},
 comparison:{enum:['open','empty','no_snapshot','cohort_changed','forecast_unavailable','incomplete_actuals','comparable']},
 accuracy:{oneOf:[{type:'null'},fields({errorUsdMinor:{type:'integer'},absoluteErrorUsdMinor:count})]},
})

const definition='The currencies list gives the same figures in minor units of each currency the customers pay in, and needs no exchange rate. In each currency, confirmed covers recorded contracts only. Compare resolvedDueArrMinor before with resultArrMinor after for exactly the comparable pairs. Unresolved sources stay in contracts and out of both sums. A missing pair total is null. Fields named Usd are USD cents. Expected, worst, at-risk, actual and error are ARR: yearly rates, so a three-month contract counts four times its worth. signedTermUsdMinor is what the same contracts bring over their own signed terms, and what renewing them all on the same terms would bring again. It is null unless signedTermCount equals count and every exchange rate it needs is recorded. notJudgedCount is open renewals nobody has given a forecast; they are in expected and not in worst. One agreement counts once, also when both a recorded contract and billing show it. inQuestionCount is where nobody has said yet whether the two are one agreement: the contract counts, and what billing shows beside it, inQuestionMinor in its own currency and inQuestionUsdMinor, is in no other figure here. Tell the owner both sums. The worklist of buoy.renewals.list names each question and how to answer it, and one answer settles it. notOffered is unanswered renewals the owner decided not to offer another term, and ended is unanswered ones whose recorded term ended before window.on; a renewal read from billing never counts as ended, because a billing period is no signed term. Both are in count and in the signed terms, at zero in expected, worst and at-risk, with their yearly rate given apart, and still need the customer’s answer recorded.'
function flags(rows:ForecastRecord[]){
 const found=new Set<typeof issues[number]>()
 for(const row of rows){
  if(!row.rate)found.add('missing_fx')
  if(row.gaps.includes(billingGaps.stale))found.add('stale_billing')
  if([billingGaps.disconnected,billingGaps.changed,billingGaps.failed].some(g=>row.gaps.includes(g)))found.add('billing_unavailable')
  if(row.outcome==='deferred'||row.correctedDeferral)found.add('deferred')
  else if(row.decisionConflict||row.outcome&&row.actualNativeMinor===null)found.add('missing_actual')
 }
 return issues.filter(issue=>found.has(issue))
}

// Allow-list the numbers. A real book with no commitments can have zero
// downside, but an empty book supplies no ARR evidence at all.
export function forecastSummary({book,sameCohort}:Awaited<ReturnType<typeof prepareForecast>>){
 const {window,summary,records,snapshot,previous,baseline,accuracy}=book
 const {count,actualCount}=summary
 const retained=window.closed&&snapshot&&previous&&(count||previous.count)?{
  on:snapshot.evaluationDay,count:previous.count,expectedUsdMinor:previous.count?previous.expectedUsdMinor:null,gaps:flags(counted(baseline)),
 }:null
 const comparison=!count?'empty':!window.closed?'open':!retained?'no_snapshot':!sameCohort?'cohort_changed':
  retained.expectedUsdMinor===null?'forecast_unavailable':!accuracy?'incomplete_actuals':'comparable'
 const currentConflict=records.some(r=>r.decisionConflict),priorConflict=retained&&baseline.some(r=>r.decisionConflict)
 const currentSource=counted(records).some(r=>r.sourceIssue),priorSource=retained&&counted(baseline).some(r=>r.sourceIssue)
 const sources=currentSource||priorSource?' Missing or conflicting contract rates in '+(currentSource&&priorSource?'both periods':currentSource?'the current results':'the retained week')+'. Check the approved and corrected sources for the same dates on the staff forecast.':''
 const warning=currentConflict||priorConflict?' Conflicting decisions in '+(currentConflict&&priorConflict?'both periods':currentConflict?'the current results':'the retained week')+'. Review the original approvals on the account.':''
 return {
  definition:definition+warning+sources,window:{period:window.period,start:window.start,end:window.end,on:window.on,closed:window.closed},
  summary:{count,currencies:summary.currencies,expectedUsdMinor:count?summary.expectedUsdMinor:null,worstUsdMinor:count?summary.worstUsdMinor:null,
   atRiskUsdMinor:count?summary.atRiskUsdMinor:null,actualCount,actualUsdMinor:count?summary.actualUsdMinor:null,
   signedTermCount:summary.signedTermCount,signedTermUsdMinor:count?summary.signedTermUsdMinor:null,notJudgedCount:summary.notJudgedCount,
   inQuestionCount:summary.inQuestionCount,inQuestionUsdMinor:summary.inQuestionUsdMinor,
   notOfferedCount:summary.notOfferedCount,notOfferedUsdMinor:summary.notOfferedUsdMinor,endedCount:summary.endedCount,endedUsdMinor:summary.endedUsdMinor,gaps:flags(counted(records))},
  retained,comparison,accuracy:accuracy?{errorUsdMinor:accuracy.errorUsdMinor,absoluteErrorUsdMinor:accuracy.absoluteErrorUsdMinor}:null,
 }
}
