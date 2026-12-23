import assert from 'node:assert/strict'
import {pairedWorker} from './cohort-journey.mjs'
import {code,content,rpc} from './retention-fixture.mjs'
import {fromResource,hold,read} from './pipeline-lab.mjs'

const scopes='renewals.list renewals.update account.inspect account.save account.contract'
const likely={stage:'Discovery',forecast:'likely',riskReasons:[]}

// One person, one agent, no staff data entry: the agent brings customers in
// for that person and can then say what it knows about their renewals.
export async function accountOwnershipJourney(){
 const app=await pairedWorker({mailSink:true}),{api,refresh}=app
 try{
  const token=await app.signed(scopes),owner=(await api('/state')).operator.id
  const day=offset=>new Date(Date.parse('2054-01-01T12:00:00Z')+offset*86400000).toISOString().slice(0,10)
  const call=(name,args)=>rpc(app,token,'tools/call',{name:'buoy.'+name,arguments:args})
  const write=(name,args)=>call(name,{...args,idempotency_key:crypto.randomUUID()})
  const inspect=async accountId=>content(await call('account.inspect',{accountId}))
  const customer=(accountId,extra={})=>({accountId,name:'Customer '+accountId,renewalDate:day(20),noticeDays:null,renewalEvidence:'Order '+accountId,...extra})
  const signed=async(accountId,extra)=>{
   const {revision}=content(await write('account.save',customer(accountId,extra)))
   const {renewalId}=content(await write('account.contract',{accountId,accountRevision:revision,contract:{currency:'USD',contractStart:day(-344),contractEnd:day(20),
    source:{reference:'Order '+accountId,confirmedOn:day(-344)},lines:[{product:'Studio',quantity:1,amountMinor:9000,frequency:'monthly',entitlements:'Studio plan'}]}}))
   assert.ok(renewalId)
   return 'buoy://renewals/'+renewalId
  }
  const judge=async uri=>{
   content(await rpc(app,token,'tools/call',{name:'buoy.renewals.update',arguments:fromResource(await read(app,token,uri),likely)}))
   assert.equal((await read(app,token,uri)).forecast,'likely')
  }

  // Brought in for the sponsor, a renewal can be judged at once.
  await judge(await signed('harbor',{owner:'sponsor'}))
  assert.equal((await inspect('harbor')).owner,'sponsor')
  const {ownerId,handovers}=(await api('/state')).accounts.find(a=>a.id==='harbor')
  assert.equal(ownerId,owner)
  assert.deepEqual(handovers.map(h=>[h.fromId,h.toId,h.note]),[[null,owner,'Assigned by an agent working for this person.']])

  // Without an owner it stays with nobody, until the agent names its sponsor.
  const uri=await signed('meadow'),before=await inspect('meadow')
  assert.equal(before.owner,null)
  assert.equal((await read(app,token,uri)).pipelineUpdate,undefined)
  const args={accountId:'meadow',accountRevision:before.revision,owner:'sponsor',idempotency_key:crypto.randomUUID()}
  await refresh(hold)
  const held=await call('account.save',args)
  assert.equal(code(held),'approval_required')
  const native=async(path,options={})=>(await app.request('/agents/api/'+path,{cookie:app.cookie,...options})).json()
  const {approval}=await native('approvals/'+held.result._meta['com.runeditrun/error'].approval.id)
  assert.deepEqual(approval.summary.items.slice(1).map(item=>item.replace(/: .*?, /,': ')),['Account owner: was nobody','Renewal owner: on 1 open renewal without one'])
  assert.equal((await api('/state')).accounts.find(a=>a.id==='meadow').ownerId,null,'Nothing changes before the yes')
  const {revision,summary_sha256}=approval
  assert.equal((await native('approvals/'+approval.id+'/approve',{method:'POST',body:{revision,summary_sha256}})).approval.state,'executed')
  await refresh()
  assert.equal((await inspect('meadow')).owner,'sponsor')
  await judge(uri)

  // Another person's customer stays theirs.
  const colleague={id:'colleague',role:'admin',name:'Second lead',email:'second@example.test',invite:1}
  await app.setTeam([colleague])
  const lead=(await (await app.request('/api/buoy/state',{cookie:await app.signIn(colleague.email)})).json()).operator
  await signed('orchard')
  await api('/accounts/orchard/owner','PUT',{ownerId:lead.id})
  const theirs=await inspect('orchard')
  assert.equal(theirs.owner,'another-person')
  const refused=await write('account.save',{accountId:'orchard',accountRevision:theirs.revision,noticeDays:5,owner:'sponsor'})
  assert.equal(code(refused),'native_conflict')
  assert.match(refused.result.content[0].text,/belongs to another person/)
  const kept=(await api('/state')).accounts.find(a=>a.id==='orchard')
  assert.deepEqual([kept.ownerId,kept.revision,kept.noticeDays],[lead.id,theirs.revision,null])
  assert.equal((await api('/renewals')).records.find(r=>r.accountId==='orchard').ownerId,null)
 }finally{await app.close()}
}
