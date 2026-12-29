import assert from 'node:assert/strict'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {content} from './retention-fixture.mjs'
import {hold,pipelineLab} from './pipeline-lab.mjs'
import {forecast,holdForecast,january,name,refused,scope,staff} from './forecast-lab.mjs'

const limited={...autonomousPolicy(),rules:[
 {id:'one',seed:'buoy',class:'standard',do:'autonomous',max_per_day:1},
 {id:'stop',class:'*',do:'blocked'},
]}

export async function forecastPolicyJourney(){
 const app=await pairedWorker({initialPolicy:hold}),{api,refresh,signed}=app
 try{
  const {owner,account,native,accountId,end,save,term,close}=await pipelineLab(app)
  const token=await signed(scope)
  const usage=async()=>(await app.db.prepare(`SELECT u.classes FROM agent_door_usage u
   JOIN agent_door_audit a ON u.decision_id=a.id WHERE json_extract(a.row,'$.tool')=? ORDER BY u.rowid`).bind(name).all())
   .results.map(r=>JSON.parse(r.classes))
  const one=[{class:'standard',facts:{measure:1}}]
  const request=async()=>{
   const held=await holdForecast(app,token)
   assert.deepEqual(held.approval.classes,one)
   return held
  }
  const first=await request()
  await save({forecast:'commit'})
  const moved=(await staff(app)).summary
  assert.deepEqual([moved.count,moved.expectedUsdMinor,moved.worstUsdMinor],[1,73000,73000])
  assert.equal((await first.approve()).approval.code,'approval_evidence_changed')
  refused(await first.retry(),'approval_evidence_changed')
  const second=await request()
  await term(accountId,end,94000)
  assert.equal((await staff(app)).summary.expectedUsdMinor,94000)
  assert.equal((await second.approve()).approval.code,'approval_evidence_changed')
  assert.deepEqual(await usage(),[])
  const live=await request()
  assert.equal((await live.approve()).approval.state,'executed')
  const approved=content(await live.retry(),'approval')
  assert.equal(approved.summary.expectedUsdMinor,94000)
  assert.deepEqual(content(await live.retry(),'approval'),approved)
  refused(await live.retry(token,{...january,period:'quarter'}),'invalid_arguments')
  // The asking bearer is gone by the time a person answers. The next one, under its own consent, collects the same read;
  // another agent gets none of it.
  assert.deepEqual(content(await live.retry(await signed(scope,undefined,{consent:crypto.randomUUID()})),'approval'),approved)
  refused(await live.retry(await signed(scope,undefined,{act:{sub:'other-reader',name:'Other reader'},consent:crypto.randomUUID()})),'invalid_arguments')
  assert.deepEqual(await usage(),[one])
  await close(accountId,end,'renewed-with-contraction',61000)
  refused(await live.retry(),'native_conflict')
  assert.deepEqual(await usage(),[one])
  const saved=()=>app.db.prepare(`SELECT state,json_extract(result,'$.result.summary.expectedUsdMinor') AS expected,
   json_type(result,'$.receipt') AS receipt FROM agent_door_approvals WHERE id=?`).bind(live.id).first()
  assert.deepEqual(await saved(),{state:'executed',expected:94000,receipt:'object'})
  // A second correction changes the evidence behind a missing actual,
  // even if every displayed aggregate and the closed revision stay put.
  await term(accountId,end,96000)
  const held=await request(),firstGap=await staff(app)
  assert.equal(firstGap.records[0].sourceIssue.latest.arrMinor,96000)
  await term(accountId,end,97000)
  const otherGap=await staff(app)
  assert.equal(otherGap.records[0].sourceIssue.latest.arrMinor,97000)
  assert.equal(otherGap.records[0].revision,firstGap.records[0].revision)
  assert.deepEqual(otherGap.summary,firstGap.summary)
  assert.equal((await held.approve()).approval.code,'approval_evidence_changed')
  const erased=await request()
  await api('/accounts/'+accountId,'DELETE',{confirmation:'Lab '+accountId})
  assert.equal((await erased.approve()).approval.code,'approval_evidence_changed')
  assert.deepEqual(await saved(),{state:'executed',expected:null,receipt:'object'})
  refused(await live.retry(),'native_conflict')
  assert.deepEqual(await usage(),[one])
  const {rows}=await native('audit')
  assert.ok(rows.some(r=>r.outcome==='replayed'&&r.tool===name&&r.replay_of))
  assert.doesNotMatch(JSON.stringify(rows),/Lab pipeline|Private order|expectedUsdMinor|riskReasons/)
  // Erasure preserves usage and prevents recreation. A second term needs
  // its own decision and cannot consume the approved read's reservation.
  assert.equal((await app.request('/api/buoy/accounts',{method:'POST',cookie:app.cookie,body:{
   id:accountId,name:'Lab pipeline',renewalDate:end,noticeDays:7,renewalEvidence:'Private terms',billing:null,support:null,
  }})).status,409)
  await account('second',end,owner)
  await term('second',end,300)
  await refresh(limited)
  refused(await forecast(app,token,{...january,measure:0}),'policy_blocked')
  await refresh(autonomousPolicy(),{paused:true})
  refused(await forecast(app,token),'agents_paused')
  await refresh()
  await api('/agents/settings','PUT',{disabled:true})
  refused(await forecast(app,token),'agents_paused')
  await api('/agents/settings','PUT',{disabled:false})
  assert.deepEqual(await usage(),[one])
  await refresh(heldPolicy())
  const review=content(await forecast(app,token),'review')
  assert.equal(review.summary.expectedUsdMinor,300)
  const {reviews}=await native('reviews')
  assert.ok(reviews.some(r=>r.tool===name&&r.state==='open'))
  assert.doesNotMatch(JSON.stringify(reviews),/expectedUsdMinor|Private order/)
  assert.deepEqual(await usage(),[one,one])
  await refresh(hold)
  const withdrawn=await request()
  await refresh(hold,{revoked:{agents:[],consents:[app.consent]}})
  // Base 53aaf018 closes the exact consent's hold in the adoption itself; a later decision only returns that view.
  const closed=(await native('approvals/'+withdrawn.id)).approval
  assert.deepEqual([closed.state,closed.code],['refused','approval_authority_lost'])
  const decided=(await withdrawn.approve()).approval
  assert.deepEqual([decided.state,decided.code],['refused','approval_authority_lost'])
  refused(await withdrawn.retry(),'unauthenticated')
  refused(await forecast(app,token),'unauthenticated')
  await refresh(autonomousPolicy(),{revoked:{agents:[],consents:[app.consent]}})
  const fresh=()=>signed(scope,undefined,{consent:crypto.randomUUID()})
  assert.deepEqual(content(await forecast(app,await fresh())),review)
  assert.equal((await native('agents/fixture-reader/revoke',{method:'POST',body:{}})).revoked,true)
  refused(await forecast(app,await fresh()),'unauthenticated')
  const other=await signed(scope,undefined,{act:{sub:'other-reader',name:'Other reader'},consent:crypto.randomUUID()})
  assert.deepEqual(content(await forecast(app,other)),review)
  await app.stopBusiness()
  refused(await forecast(app,other),'unauthenticated')
  assert.deepEqual(await usage(),[one,one,one,one])
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}
