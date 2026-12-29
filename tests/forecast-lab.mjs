import assert from 'node:assert/strict'
import {code,content,rpc} from './retention-fixture.mjs'

export const scope='renewals.forecast',name='buoy.'+scope
export const unconfirmed={contracts:1,unresolvedSources:0,renewed:0,churned:0,comparable:0,resolvedDueArrMinor:null,resultArrMinor:null,
 retainedArrMinor:null,expansionArrMinor:null,contractionArrMinor:null,lostArrMinor:null}
export const january={period:'month',start:'2054-01-01'}
export const forecast=(app,token,args=january,requestState)=>rpc(app,token,'tools/call',{name,arguments:args,requestState})
export const staff=async(app,args=january,cookie=app.cookie)=>{
 const response=await app.request('/api/buoy/renewals/forecast?'+new URLSearchParams(args),{cookie})
 assert.equal(response.status,200)
 return response.json()
}
export function refused(answer,expected){
 assert.equal(code(answer),expected)
 assert.equal(answer.result?.structuredContent,undefined)
 assert.doesNotMatch(JSON.stringify(answer),/expectedUsdMinor|atRiskUsdMinor|errorUsdMinor|resource_link/)
}

export async function holdForecast(app,token,args=january,cookie=app.cookie){
 const pending=await forecast(app,token,args)
 refused(pending,'approval_required')
 const id=pending.result._meta['com.runeditrun/error'].approval.id,path='/agents/api/approvals/'+id
 const {approval}=await (await app.request(path,{cookie})).json()
 assert.equal(approval.state,'pending')
 assert.deepEqual(approval.summary.arguments,args)
 assert.equal(approval.summary.nativeTarget.kind,'renewal-forecast')
 assert.match(approval.summary.nativeTarget.id,/^[a-f0-9]{64}$/)
 const {revision,summary_sha256}=approval,requestState=pending.result.requestState
 const approve=async()=>(await app.request(path+'/approve',{method:'POST',cookie,body:{revision,summary_sha256}})).json()
 const retry=(grant=token,input=args)=>forecast(app,grant,input,requestState)
 return {id,approval,approve,retry,requestState}
}

function staffGaps(rows){
 const gaps=rows.flatMap(r=>r.gaps)
 return [
  ['missing_fx',/reporting rate/],['stale_billing',/source stale/],
  ['billing_unavailable',/source (reconnect|binding|failed)/],
  ['missing_actual',/no later provider actual|Conflicting contract rates|original contract is missing|Conflicting decisions|not yet shown by reported billing|Missing approval evidence/],['deferred',/Deferred outcome/],
 ].filter(([,pattern])=>gaps.some(gap=>pattern.test(gap))).map(([key])=>key)
}

// Compare with the same person's staff session. Exact key checks also cover
// empty arrays, accidental resource links and new fields on the staff model.
export async function compare(app,token,args=january,cookie=app.cookie){
 const before=await staff(app,args,cookie),answer=await forecast(app,token,args),result=content(answer)
 const rows=before.window.closed?[...before.records,...before.baseline]:before.records
 const decision=answer.result._meta['com.runeditrun/decision']
 assert.deepEqual(decision.classes.map(({class:kind,facts})=>[kind,facts]),[
  ['standard',{measure:new Set(rows.map(r=>r.id)).size}],
 ])
 assert.equal(answer.result.content.length,1)
 assert.doesNotMatch(JSON.stringify(answer),/private|example\.test|customerId|subscriptionId|accountId|riskReasons|sourceVersion|buoy:\/\//i)
 assert.deepEqual(Object.keys(result).sort(),['accuracy','comparison','definition','retained','summary','window'])
 assert.deepEqual(result.window,before.window)
 const {count,currencies,actualCount,signedTermCount,notJudgedCount,notOfferedCount,notOfferedUsdMinor,endedCount,endedUsdMinor,inQuestionCount,inQuestionUsdMinor}=before.summary
 const expected={count,currencies,actualCount,signedTermCount,notJudgedCount,notOfferedCount,notOfferedUsdMinor,endedCount,endedUsdMinor,inQuestionCount,inQuestionUsdMinor,gaps:staffGaps(before.records)}
 for(const field of ['expectedUsdMinor','worstUsdMinor','atRiskUsdMinor','actualUsdMinor','signedTermUsdMinor'])
  expected[field]=count?before.summary[field]:null
 assert.deepEqual(result.summary,expected)
 if(before.window.closed&&before.snapshot&&(count||before.previous.count)){
  assert.deepEqual(result.retained,{on:before.snapshot.evaluationDay,count:before.previous.count,
   expectedUsdMinor:before.previous.count?before.previous.expectedUsdMinor:null,gaps:staffGaps(before.baseline)})
 }else assert.equal(result.retained,null)
 assert.deepEqual(result.accuracy,before.accuracy?{
  errorUsdMinor:before.accuracy.errorUsdMinor,absoluteErrorUsdMinor:before.accuracy.absoluteErrorUsdMinor,
 }:null)
 assert.deepEqual(await staff(app,args,cookie),before)
 return result
}
