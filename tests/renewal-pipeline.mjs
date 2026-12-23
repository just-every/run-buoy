import assert from 'node:assert/strict'
import {heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {code,content,report,rpc,scope as retention} from './retention-fixture.mjs'
import {change,fromResource,grants,key,name,pipelineLab,read,risk,scope,update} from './pipeline-lab.mjs'

function atRisk(before,changes,revision){
 const readiness=structuredClone(before.readiness)
 const check=readiness.checklist.find(c=>c.key==='open-risks')
 assert.equal(check.status,'ready')
 check.status='needs-attention'
 check.message='1 recorded renewal risks and 0 open linked tasks.'
 return {...before,...changes,revision,readiness}
}

async function grantBoundary(app,token,uri,args){
 const {api,signed}=app
 const tools=async t=>(await rpc(app,t,'tools/list',{})).result.tools
 const list=await tools(token)
 assert.deepEqual(list.map(t=>t.name).sort(),['buoy.renewals.list',name])
 const tool=list.find(t=>t.name===name)
 assert.deepEqual(tool.annotations,{readOnlyHint:false,destructiveHint:false,openWorldHint:false})
 assert.equal(tool._meta['com.runeditrun/scope'],scope)
 assert.deepEqual(Object.keys(tool.inputSchema.properties.pipeline.properties).sort(),['forecast','riskReasons','stage'])
 const local=await api('/agent-tokens','POST',{label:'Lab reader'})
 const reader=await signed('renewals.list')
 for(const credential of [local.token,reader,await signed(retention),await signed('renewals.list renewals.retention renewal.prepare')]){
  assert.ok(!(await tools(credential)).some(t=>t.name===name))
  assert.equal(code(await update(app,credential,args)),'insufficient_scope')
 }
 for(const credential of [local.token,reader])assert.equal((await read(app,credential,uri)).pipelineUpdate,undefined)
 const writer=await signed(scope)
 assert.equal(code(await rpc(app,writer,'resources/read',{uri})),'insufficient_scope')
 assert.equal(code(await report(app,token)),'insufficient_scope')
 assert.equal(code(await app.call('buoy.renewal.prepare',{},scope)),'insufficient_scope')
 const http=(path,method,body,token)=>app.request('/api/buoy'+path,{method,body,token,cookie:app.cookie})
 assert.equal((await http('/agent-tokens','POST',{label:'Cannot mint',scopes:[scope]})).status,400)
 assert.equal((await http('/commands','POST',{command:scope,input:args},local.token)).status,400)
 assert.equal((await http('/renewals/'+args.renewalId,'PUT',{...risk,revision:args.renewalRevision,ownerId:null},local.token)).status,403)
 assert.equal(code(await update(app,token,{...args,idempotency_key:undefined})),'idempotency_key_required')
 for(const field of ['ownerId','outcome','approvedBy','paperwork','terms','arrangement','resultArrMinor','billing','contact','experimentId','expectedArrMinor']){
  const invalid=change(args,{pipeline:{...risk,[field]:'forbidden'}})
  assert.equal(code(await update(app,token,invalid)),'invalid_arguments',field)
 }
 for(const invalid of [{stage:'Unknown'},{forecast:'renewed'},{riskReasons:[]},{riskReasons:['  ']},
  {riskReasons:Array(21).fill('Over limit')},{riskReasons:['x'.repeat(1001)]}]){
  assert.equal(code(await update(app,token,change(args,{pipeline:{...risk,...invalid}}))),'invalid_arguments')
 }
 for(const field of ['accountId','renewalId','accountRevision','renewalRevision','settingsRevision','sourceVersionId']){
  assert.equal(code(await update(app,token,change(args,{[field]:key()}))),'native_conflict',field)
 }
}

export async function renewalPipelineJourney(){
 const app=await pairedWorker(),{api,signed}=app
 try{
  const {owner,accountId,account,term,close,row,native}=await pipelineLab(app)
  const closed='2054-01-18'
  await account('approved',closed,owner)
  await term('approved',closed,56000)
  await close('approved',closed,'renewed-with-contraction',51000)
  const token=await signed(grants)
  const listed=await rpc(app,token,'tools/call',{name:'buoy.renewals.list',arguments:{}})
  const accountView=content(listed).accounts.find(a=>a.id===accountId)
  const links=listed.result.content.filter(c=>c.type==='resource_link')
  const views=await Promise.all(links.map(link=>read(app,token,link.uri)))
  const view=views.find(r=>r.accountId===accountId),uri=links[views.indexOf(view)].uri
  assert.equal(view.pipelineUpdate.accountRevision,accountView.revision)
  assert.equal(view.confirmedContract.id,view.sourceVersionId)
  assert.equal(views.find(r=>r.accountId==='approved').pipelineUpdate,undefined)
  const args=fromResource(view)
  const pending=await api('/proposals','POST',{accountId,kind:'renewal',payload:{
   renewalId:view.id,outcome:'renewed',resultArrMinor:73000,reason:'Proposed',evidence:'Synthetic order'}})
  const before=await row(),book=await api('/renewals'),state=await api('/state')
  assert.equal(before.ownerId,owner)
  assert.equal(before.forecast,'not-judged')
  await grantBoundary(app,token,uri,args)
  assert.deepEqual(await api('/renewals'),book)
  const reader=await signed(retention)
  const retentionRead=async()=>content(await report(app,reader,{from:'2054-01-01',to:'2054-02-01'}))
  const initial=await retentionRead()
  assert.equal(initial.counts.unresolved.commitments,1)
  assert.equal(initial.counts.contracted.commitments,1)
  assert.equal(initial.native[0].resultArrMinor,51000)
  assert.equal(code(await update(app,token,{...args,ownerId:null,classes:['money'],measure:500,outcome:'renewed',resultArrMinor:1})),'undeclared_arguments')
  assert.deepEqual(await api('/renewals'),book)
  const request=()=>update(app,token,args)
  const answer=await request(),receipt=content(answer)
  const decision=answer.result._meta['com.runeditrun/decision']
  assert.deepEqual(decision.classes.map(({class:c,facts})=>[c,facts]),[['standard',{measure:1}]])
  assert.deepEqual(content(await request()),receipt)
  assert.equal(code(await update(app,token,{...args,pipeline:{...risk,stage:view.stage}})),'idempotency_conflict')
  assert.equal(code(await update(app,token,change(args))),'native_conflict')
  const returned=answer.result.content.filter(c=>c.type==='resource_link')
  assert.deepEqual(returned.map(c=>c.uri),[uri])
  const reread=await read(app,token,returned[0].uri)
  assert.deepEqual(receipt,{renewalId:view.id,renewalRevision:reread.revision,accountRevision:reread.pipelineUpdate.accountRevision})
  assert.notEqual(receipt.renewalRevision,view.revision)
  assert.notEqual(receipt.accountRevision,accountView.revision)
  assert.deepEqual(reread,{...view,...risk,revision:receipt.renewalRevision,suggestOfferHref:view.suggestOfferHref.replace(view.revision,receipt.renewalRevision),pipelineUpdate:{...view.pipelineUpdate,accountRevision:receipt.accountRevision}})
  const after=await row()
  assert.deepEqual(after,atRisk(before,risk,receipt.renewalRevision))
  const agent='agent:fixture-reader for person:'+owner
  const history=(await api('/renewals')).fields.history.filter(h=>h.key==='pipeline')
  assert.equal(history.length,1)
  assert.equal(history[0].actor,agent)
  assert.equal(history[0].oldValue.forecast,'not-judged')
  assert.deepEqual(history[0].newValue,{...history[0].oldValue,...risk})
  const audit=await api('/audit?action=renewal.pipeline-changed')
  assert.deepEqual(audit.entries.map(e=>e.actor),[agent])
  const rows=(await native('audit')).rows.filter(r=>r.tool===name)
  const done=rows.filter(r=>r.outcome==='done')
  assert.equal(done.length,1)
  assert.deepEqual(done[0].resource,{kind:'renewal',id:view.id})
  assert.ok(history[0].source.endsWith(done[0].operation_id))
  assert.ok(rows.some(r=>r.outcome==='replayed'&&r.replay_of===done[0].id))
  const approved=await app.request('/api/buoy/proposals/'+pending.id+'/approve',{method:'POST',body:{},cookie:app.cookie})
  assert.equal(approved.status,409)
  const current=await api('/state')
  for(const field of ['decisions','tasks','notifications'])assert.deepEqual(current[field],state[field])
  // The draft itself is untouched. Only its words for the approver go, because it is outdated now.
  const outdated=current.proposals.find(p=>p.id===pending.id)
  assert.ok(state.proposals.find(p=>p.id===pending.id).approval.length&&outdated.approval===null)
  assert.deepEqual(current.proposals,state.proposals.map(p=>p.id===pending.id?{...p,approval:null}:p))
  assert.deepEqual((await api('/renewals')).records.find(r=>r.accountId==='approved'),book.records.find(r=>r.accountId==='approved'))
  assert.deepEqual(await retentionRead(),{...initial,rows:initial.rows.map(r=>r.accountId===accountId?{...r,revision:after.revision}:r)})
  const forecast=await api('/renewals/forecast?period=month&start=2054-01-01')
  assert.equal(forecast.summary.atRiskUsdMinor,73000)
  assert.equal(forecast.records.find(r=>r.id===view.id).nativeArrMinor,73000)

  // The agent records that the owner's offer went out. Everyone then reads that no answer has come yet.
  const offerSent={sentOn:'2054-01-19',reference:'Message 81'}
  assert.equal(code(await update(app,token,{...fromResource(reread),offerSent})),'native_conflict')
  await api('/renewals/'+view.id+'/paperwork','PUT',{revision:reread.revision,item:'offer',value:{decision:'offer',amountMinor:73000,frequency:'annual',months:12},reference:'Price review'})
  const offered=await read(app,token,uri)
  assert.equal(offered.offer.sent,null)
  assert.equal(code(await update(app,token,{...fromResource(offered),offerSent:{...offerSent,sentOn:'2054-01-21'}})),'invalid_arguments')
  content(await update(app,token,{...fromResource(offered),offerSent}))
  const waiting=(await read(app,token,uri)).offer
  assert.deepEqual([waiting.sent.sentOn,waiting.sent.reference,waiting.termMinor,waiting.decidedAt],[offerSent.sentOn,offerSent.reference,73000,offered.offer.decidedAt])
  assert.match(await (await app.request('/app/renewals?renewal='+view.id,{cookie:app.cookie})).text(),/Offer sent, no answer recorded yet/)
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}

export async function pipelineReviewJourney(){
 const app=await pairedWorker({initialPolicy:heldPolicy()})
 try{
  const {row,native,owner}=await pipelineLab(app)
  const token=await app.signed(grants),before=await row(),uri='buoy://renewals/'+before.id
  const args=fromResource(await read(app,token,uri))
  const second=change(args,{pipeline:{...risk,riskReasons:['New evidence']}})
  const results=await Promise.all([args,second].map(input=>update(app,token,input)))
  const winner=results.findIndex(result=>!code(result))
  assert.ok(winner>=0)
  assert.equal(code(results[1-winner]),'native_conflict')
  const saved=winner===0?args:second
  const receipt=content(results[winner],'review')
  assert.deepEqual(content(await update(app,token,saved),'review'),receipt)
  const reviews=(await native('reviews')).reviews.filter(r=>r.tool===name)
  assert.equal(reviews.length,1)
  const [review]=reviews
  assert.equal(review.state,'open')
  assert.equal(review.classes[0].facts.measure,1)
  assert.deepEqual(review.summary.nativeTarget,{kind:'renewal',id:before.id})
  for(const item of [saved.pipeline.stage,saved.pipeline.forecast,...saved.pipeline.riskReasons,args.renewalRevision])
   assert.ok(review.summary.items.some(s=>s.endsWith(item)))
  assert.equal((await native('reviews/'+review.id+'/reviewed',{method:'POST',body:{}})).review.state,'reviewed')
  assert.equal(before.ownerId,owner)
  assert.deepEqual(await row(),atRisk(before,saved.pipeline,receipt.renewalRevision))
  assert.equal((await app.api('/renewals')).fields.history.filter(r=>r.key==='pipeline').length,1)
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}
