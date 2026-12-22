import assert from 'node:assert/strict'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {code,content,rpc} from './retention-fixture.mjs'
import {change,fromResource,grants,hold,key,name,pipelineLab,read,risk,scope,update} from './pipeline-lab.mjs'

const block={...autonomousPolicy(),rules:[{id:'deny',class:'*',do:'blocked'}]}
export async function pipelinePolicyJourney(){
 const app=await pairedWorker(),{api,signed,refresh}=app
 try{
  const {row,approve}=await pipelineLab(app)
  const token=await signed(grants),uri='buoy://renewals/'+(await row()).id
  const input=fromResource(await read(app,token,uri)),before=await api('/renewals')
  await refresh(block)
  const denied=await update(app,token,input)
  assert.equal(code(denied),'policy_blocked')
  // A refused agent call sees only class, rule and disposition. The owner audit keeps the counted measure.
  const decision=denied.result._meta['com.runeditrun/decision']
  assert.deepEqual(decision.classes[0].facts,{})
  const audit=await (await app.request('/agents/api/audit',{cookie:app.cookie})).json()
  assert.equal(audit.rows.find(r=>r.id===decision.id).classes[0].facts.measure,1)
  await refresh(hold)
  // The yes is decided under the policy in force when it is given.
  const forbidden=await approve(await update(app,token,input))
  await refresh(block)
  assert.equal(await forbidden(),'refused')
  assert.deepEqual(await api('/renewals'),before)
  await refresh(hold)
  const writer=await signed(scope)
  const args=change(input),decide=await approve(await update(app,writer,args))
  assert.deepEqual(await api('/renewals'),before)
  assert.equal(await decide(),'executed')
  const replay=await update(app,writer,args),receipt=content(replay,'approval')
  assert.ok(!replay.result.content.some(item=>item.type==='resource_link'))
  assert.equal((await row()).revision,receipt.renewalRevision)
  await refresh()
  const after=await api('/renewals'),fresh=fromResource(await read(app,token,uri))
  const other=await signed(grants,undefined,{consent:key()})
  assert.equal(code(await update(app,other,args)),'native_authority_refused')
  await api('/agents/settings','PUT',{disabled:true})
  for(const input of [args,fresh])assert.equal(code(await update(app,token,input)),'agents_paused')
  await api('/agents/settings','PUT',{disabled:false})
  await refresh(autonomousPolicy(),{paused:true})
  for(const input of [args,fresh])assert.equal(code(await update(app,token,input)),'agents_paused')
  await refresh(hold)
  const request=await update(app,token,fresh),withdrawn=await approve(request)
  const id=request.result._meta['com.runeditrun/error'].approval.id
  const revoked={agents:[],consents:[app.consent]}
  await refresh(autonomousPolicy(),{revoked})
  // Base 53aaf018 closes the exact consent's hold in the adoption itself (refused, approval_authority_lost).
  const closed=(await (await app.request('/agents/api/approvals/'+id,{cookie:app.cookie})).json()).approval
  assert.deepEqual([closed.state,closed.code],['refused','approval_authority_lost'])
  assert.equal(await withdrawn(),'refused')
  for(const input of [args,fresh])assert.equal(code(await update(app,token,input)),'unauthenticated')
  await refresh(hold,{revoked})
  const next=change(fresh),stopped=await approve(await update(app,other,next))
  await app.stopBusiness()
  assert.equal(code(await update(app,other,next)),'unauthenticated')
  assert.equal(await stopped(),'refused')
  assert.deepEqual(await api('/renewals'),after)
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}

export async function pipelineErasureJourney(){
 const app=await pairedWorker({initialPolicy:heldPolicy()}),{api,refresh}=app
 try{
  const {row,native,approve,accountId}=await pipelineLab(app)
  const token=await app.signed(grants),uri='buoy://renewals/'+(await row()).id
  const args=fromResource(await read(app,token,uri))
  content(await update(app,token,args),'review')
  const next=fromResource(await read(app,token,uri))
  await refresh(hold)
  const readRequest=await rpc(app,token,'resources/read',{uri})
  const readId=readRequest.error.data.approval.id
  const {approval}=await native('approvals/'+readId)
  const {revision,summary_sha256}=approval
  assert.equal((await native('approvals/'+readId+'/approve',{method:'POST',body:{revision,summary_sha256}})).approval.state,'executed')
  const decide=await approve(await update(app,token,next))
  const saved=async()=>(await app.db.prepare(`SELECT saved,result FROM agent_door_approvals
   UNION ALL SELECT saved,NULL FROM agent_door_reviews`).all()).results
  const copies=async()=>(await saved()).filter(r=>JSON.stringify(r).includes(risk.riskReasons[0]))
  assert.equal((await copies()).length,3)
  await api('/accounts/'+accountId,'DELETE',{confirmation:'Lab '+accountId})
  assert.equal(await decide(),'approval_expired')
  assert.deepEqual(await copies(),[])
  await refresh(heldPolicy())
  for(const input of [args,next]){
   const answer=await update(app,token,input)
   assert.equal(code(answer),'native_conflict')
   assert.ok(!JSON.stringify(answer).includes(risk.riskReasons[0]))
  }
  assert.equal(code(await rpc(app,token,'resources/read',{uri})),'resource_unavailable')
  assert.equal((await api('/renewals')).fields.history.length,0)
  assert.ok((await native('reviews')).reviews.some(r=>r.tool===name&&!r.summary.items))
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}
