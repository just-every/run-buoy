import assert from 'node:assert/strict'
import {pairedWorker} from './cohort-journey.mjs'
import {code,content,rpc} from './retention-fixture.mjs'
import {change,fromResource,grants,hold,name,pipelineLab,read,update} from './pipeline-lab.mjs'

export async function pipelineAssignmentJourney(){
 const app=await pairedWorker({mailSink:true}),{api,signed,refresh}=app
 try{
  const {owner,accountId,row,save,approve}=await pipelineLab(app)
  const admin={id:'pipeline-admin',role:'admin',name:'Pipeline lead',email:'pipeline-lead@example.test',invite:1}
  await app.setTeam([admin])
  const cookie=await app.signIn(admin.email)
  const lead=(await (await app.request('/api/buoy/state',{cookie})).json()).operator
  const calls=app.outbound.length
  const assign=ownerId=>api('/accounts/'+accountId+'/owner','PUT',{ownerId})
  const manager=await signed(grants,admin.id,{email:admin.email,act:{sub:'lead-agent',name:'Lead assistant'}})
  const token=await signed(grants),uri='buoy://renewals/'+(await row()).id
  const current=async()=>fromResource(await read(app,token,uri))
  const original=await current()
  assert.equal(code(await update(app,manager,original)),'native_conflict')
  await refresh(hold)
  const moved=await approve(await update(app,token,original))
  await assign(lead.id)
  assert.equal(await moved(),'refused')
  await refresh()
  const revision=async()=>(await api('/state')).accounts.find(a=>a.id===accountId).revision
  const split=change(original,{accountRevision:await revision()})
  for(const t of [token,manager]){
   assert.equal((await read(app,t,uri)).pipelineUpdate,undefined)
   assert.equal(code(await update(app,t,split)),'native_conflict')
  }
  await assign(owner)
  assert.equal(code(await update(app,token,change(original))),'native_conflict')
  const same=await current()
  assert.equal(same.renewalRevision,original.renewalRevision)
  assert.notEqual(same.accountRevision,original.accountRevision)
  await save({ownerId:null})
  assert.equal(code(await update(app,token,change(same,{accountRevision:await revision(),renewalRevision:(await row()).revision}))),'native_conflict')
  await save({ownerId:lead.id})
  await assign(lead.id)
  const input=fromResource(await read(app,manager,uri))
  assert.equal(code(await update(app,token,input)),'native_conflict','Owner role cannot take another assignment')
  content(await update(app,manager,input))
  assert.equal((await row()).ownerId,lead.id)
  const history=(await api('/renewals')).fields.history.filter(h=>h.key==='pipeline')
  assert.equal(history.filter(h=>h.actor==='person:'+owner&&h.source==='Human pipeline review').length,2)
  assert.equal(history.filter(h=>h.actor==='agent:lead-agent for person:'+lead.id).length,1)
  await assign(owner)
  assert.equal(code(await update(app,manager,input)),'native_conflict','Reassignment also ends receipt access')
  await assign(lead.id)
  const next=fromResource(await read(app,manager,uri))
  await api('/people/'+lead.id+'/away','POST',{coverId:owner,startsOn:'2054-01-20',endsOn:'2054-01-20'})
  assert.equal(code(await update(app,manager,next)),'native_conflict')
  await app.setTeam([{...admin,role:'member'}])
  const tools=(await rpc(app,manager,'tools/list',{})).result.tools
  assert.ok(!tools.some(t=>t.name===name))
  for(const args of [next,input])assert.equal(code(await update(app,manager,args)),'insufficient_scope')
  assert.equal(app.outbound.length,calls)
 }finally{await app.close()}
}

export async function pipelineSourceJourney(){
 const app=await pairedWorker(),{api,refresh}=app
 try{
  const {row,save,accountId,end,term,close,approve}=await pipelineLab(app)
  const token=await app.signed(grants),uri='buoy://renewals/'+(await row()).id
  const current=async()=>fromResource(await read(app,token,uri))
  const changeWhileHeld=async edit=>{
   const args=await current()
   await refresh(hold)
   const decide=await approve(await update(app,token,args))
   await edit()
   const edited=await api('/renewals')
   assert.equal(await decide(),'refused')
   await refresh()
   assert.equal(code(await update(app,token,change(args))),'native_conflict')
   assert.deepEqual(await api('/renewals'),edited)
   return args
  }
  const before=await changeWhileHeld(async()=>{
   const settings=(await api('/renewals')).settings
   await api('/renewals/settings','PUT',{...settings,stages:[...settings.stages,'Monitoring']})
  })
  const after=await current()
  assert.equal(before.renewalRevision,after.renewalRevision)
  assert.equal(before.accountRevision,after.accountRevision)
  assert.notEqual(before.settingsRevision,after.settingsRevision)
  await changeWhileHeld(()=>save({stage:'Monitoring',forecast:'commit',riskReasons:['Reviewed by staff']}))
  assert.equal((await row()).forecast,'commit')
  const prior=await changeWhileHeld(()=>term(accountId,end,73000))
  const fresh=await current()
  assert.notEqual(fresh.sourceVersionId,prior.sourceVersionId)
  assert.equal(code(await update(app,token,change(fresh,{sourceVersionId:prior.sourceVersionId}))),'native_conflict')
  // Another period leaves an open historic opportunity with a perfectly
  // current renewal revision. It is no longer backed by the current term.
  const other='2054-02-15'
  await changeWhileHeld(()=>term(accountId,other,85000,{start:'2054-01-26',confirmedOn:'2054-01-20'}))
  const old=await read(app,token,uri)
  assert.equal(old.pipelineUpdate,undefined)
  assert.equal(old.outcome,null)
  const latest=async()=>(await api('/state')).accounts.find(a=>a.id===accountId).revision
  assert.equal(code(await update(app,token,change(fresh,{accountRevision:await latest(),renewalRevision:old.revision}))),'native_conflict')
  const active=(await api('/renewals')).records.find(r=>r.renewalDate===other)
  const linked='buoy://renewals/'+active.id
  const args=fromResource(await read(app,token,linked))
  await refresh(hold)
  const decide=await approve(await update(app,token,args))
  await close(accountId,other,'renewed',85000)
  const approved=await api('/renewals')
  assert.equal(await decide(),'refused')
  await refresh()
  const closed=await read(app,token,linked)
  assert.equal(closed.outcome,'renewed')
  assert.equal(closed.pipelineUpdate,undefined)
  assert.equal(code(await update(app,token,change(args,{renewalRevision:closed.revision,accountRevision:await latest()}))),'native_conflict')
  assert.deepEqual(await api('/renewals'),approved)
  assert.ok(approved.fields.history.every(h=>!h.actor.startsWith('agent:')))
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}

export async function pipelineObservationJourney(){
 const {billingSource,billingFixtureKey}=await import('./billing-journey.mjs')
 const {fixture}=await import('./retention-fixture.mjs')
 const source=billingSource({now:Date.parse('2052-12-31T01:00:00Z')})
 let time=Date.parse('2053-11-30T12:00:00Z')
 const app=await pairedWorker({providerFetch:source.fetch,clock:()=>time}),{api}=app
 try{
  const accountId='subscription',owner=(await api('/state')).operator.id
  await fixture(api).account(accountId,'2053-12-31',owner)
  const connection=await api('/connections','POST',{name:'Lab subscription',key:billingFixtureKey})
  const path='/billing/'+connection.id
  const preview=await api(path+'/bindings/preview','POST',{customerId:'synthetic-buoy-101',accountId})
  await api(path+'/bindings','POST',{token:preview.token})
  assert.equal((await api(path+'/sync','POST',{})).status,'succeeded')
  const calls=source.calls.length,token=await app.signed(grants)
  const [row]=(await api('/renewals')).records,uri='buoy://renewals/'+row.id
  const before=await read(app,token,uri)
  assert.equal(before.sourceKind,'stripe-test')
  assert.equal(before.expectedArrMinor,90000)
  const record=async()=>fromResource(await read(app,token,uri),{stage:row.stage,forecast:'at-risk',riskReasons:['Internal coverage']})
  const args=await record()
  content(await update(app,token,args))
  const after=await read(app,token,uri)
  assert.equal(after.sourceObservationUri,before.sourceObservationUri)
  assert.equal(after.expectedArrMinor,90000)
  assert.equal(after.billingActual,undefined)
  const next=await record()
  time+=31*86400000
  await app.refresh()
  const fresh=await app.signed(grants)
  assert.equal((await read(app,fresh,uri)).pipelineUpdate,undefined)
  for(const input of [args,next])assert.equal(code(await update(app,fresh,input)),'native_conflict')
  assert.equal(source.calls.length,calls)
  assert.deepEqual(app.mails,[])
 }finally{await app.close()}
}
