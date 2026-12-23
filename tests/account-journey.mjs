import assert from 'node:assert/strict'
import surface from '../agent-surface.json' with {type:'json'}
import {rm} from 'node:fs/promises'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {restartedWorker} from './restarted-worker.mjs'

const key=()=>crypto.randomUUID()
const code=r=>r.error?.data?.code??r.result?._meta?.['com.runeditrun/error']?.code
const content=(r,disposition)=>{
 assert.equal(code(r),undefined)
 assert.equal(r.result._meta['com.runeditrun/decision'].disposition,disposition)
 return r.result.structuredContent
}
const accountId='dock-1',other='dock-10',on=new Date().toISOString().slice(0,10)
async function setup(api,id,role){
 await api('/accounts','POST',{id,name:id,renewalDate:on,noticeDays:10,renewalEvidence:'Order '+id,billing:null,
  support:{observedAt:on,reference:'Incident '+id,openTickets:2,urgentTickets:1}})
 const {id:contact}=await api('/customer-people','POST',{kind:'contact',name:'Private '+id,accountIds:[id],source:'Directory'})
 const path='/accounts/'+id+'/hierarchy',{account}=await api(path)
 await api(path,'PUT',{revision:account.revision,kind:'account',parentId:null,accountExecutiveId:null,executiveSponsorId:null,
  supportOwnerId:null,stakeholders:[{personId:contact,roles:[role]}],source:'Reviewed customer roles'})
 return contact
}

async function discovery(app){
 let token=await app.signed(surface.tools.map(t=>t.scope).join(' '))
 const rpc=async method=>(await (await app.request('/mcp',{method:'POST',token,
  headers:{'MCP-Protocol-Version':'2025-11-25','Mcp-Method':method},body:{jsonrpc:'2.0',id:1,method,params:{}}})).json()).result
 const {tools}=await rpc('tools/list')
 assert.deepEqual(tools.map(t=>t.name).sort(),surface.tools.map(t=>t.name).sort())
 for(const tool of tools){
  const declared=surface.tools.find(t=>t.name===tool.name)
  assert.equal(tool._meta['com.runeditrun/scope'],declared.scope)
  assert.deepEqual(tool._meta['com.runeditrun/classes'],declared.classes)
  assert.equal(tool.annotations.readOnlyHint,declared.readOnly)
  token=await app.signed(declared.scope)
  // One consent shows exactly the tools declared for it. Recording an answer and that its offer went out share one.
  assert.deepEqual((await rpc('tools/list')).tools.map(t=>t.name).sort(),surface.tools.filter(t=>t.scope===declared.scope).map(t=>t.name).sort())
 }
}

export async function accountJourney(policy){
 let app=await pairedWorker({keepPersistence:true,clock:Date.now,initialPolicy:policy==='review'?heldPolicy():autonomousPolicy()})
 const {api,call,refresh,origin,trust,directory,signed,consent}=app
 const run=async(name,args)=>content(await call('buoy.'+name,args),policy)
 const inspect=(id=accountId)=>run('account.inspect',{accountId:id})
 const owner=async(path,options={})=>(await app.request('/agents/api/'+path,{cookie:app.cookie,...options})).json()
 try{
  await discovery(app)
  const contact=await setup(api,accountId,'champion'),foreign=await setup(api,other,'executive-sponsor')
  // Only the similarly named neighbour has a confirmed term and a forecast.
  const {accounts}=await run('renewals.list',{})
  const termRevision=accounts.find(a=>a.id===other).revision
  const day=offset=>new Date(Date.parse(on)+offset*86400000).toISOString().slice(0,10)
  await api('/accounts/'+other+'/contract','POST',{revision:termRevision,contract:{currency:'USD',contractStart:day(-30),contractEnd:day(7),
   lines:[{product:'Seats',quantity:1,amountMinor:120000,frequency:'annual',entitlements:'One'}],
   source:{reference:'Synthetic order '+other,confirmedOn:on}}})
  const before=await inspect(),neighbour=await inspect(other)
  assert.equal(neighbour.arrMinor,120000)
  assert.equal(neighbour.renewals.length,1)
  assert.equal(neighbour.renewals[0].outcome,null)
  assert.equal(neighbour.renewals[0].forecast,'not-judged')
  assert.equal(before.health.status,'at-risk')
  assert.equal(before.arrMinor,null)
  assert.doesNotMatch(JSON.stringify(before),/dock-10/)
  assert.equal(code(await call('buoy.sponsor.read',{accountId:'dock'})),'resource_unavailable')
  const sponsor=await run('sponsor.read',{accountId})
  assert.deepEqual(sponsor,{id:accountId,revision:before.revision,status:'missing'})
  assert.equal((await run('sponsor.read',{accountId:other})).status,'sponsored')
  assert.equal(code(await call('buoy.account.inspect',{accountId},'sponsor.read')),'insufficient_scope')
  assert.equal(code(await call('buoy.sponsor.read',{accountId},'renewals.list')),'insufficient_scope')
  const base={accountId,accountRevision:before.revision}
  const start={...base,name:'Private implementation',templateId:'implementation',targetOn:on,customerOwnerId:contact,idempotency_key:key()}
  assert.equal(code(await call('buoy.onboarding.start',{...start,customerOwnerId:foreign,idempotency_key:key()})),'invalid_arguments')
  const project=await run('onboarding.start',start)
  const move={...base,projectId:project.id,projectRevision:project.revision,taskId:'prepare',dueOn:on,idempotency_key:key()}
  const moved=await run('onboarding.reschedule',move)
  const task={...base,projectId:project.id,projectRevision:moved.revision,taskId:'prepare',idempotency_key:key()}
  assert.equal(code(await call('buoy.onboarding.complete',{...task,projectRevision:project.revision,idempotency_key:key()})),'native_conflict')
  assert.equal(code(await call('buoy.onboarding.complete',{...task,accountId:other,accountRevision:neighbour.revision,idempotency_key:key()})),'resource_unavailable')
  const completed=await run('onboarding.complete',task)
  assert.equal(code(await call('buoy.onboarding.complete',{...task,projectRevision:completed.revision,taskId:'configure',idempotency_key:key()})),'native_authority_refused')
  const plan={...base,customerOwnerId:contact,name:'Support recovery',objective:'Confirm feature access',action:'Review diagnostic evidence',dueOn:on,idempotency_key:key()}
  assert.equal(code(await call('buoy.recovery.plan',plan,'playbook.prepare')),'insufficient_scope')
  const draft=await run('recovery.plan',plan)
  const current=await inspect()
  assert.equal(current.projects[0].completed,1)
  assert.equal(current.projects[0].tasks[0].dueOn,on)
  const record={accountId,accountRevision:current.revision,planId:draft.id,planRevision:draft.revision,
   outcome:'Reviewed logs',evidence:'Synthetic incident trace',idempotency_key:key()}
  assert.equal(code(await call('buoy.recovery.record',{...record,accountRevision:before.revision,idempotency_key:key()})),'revision_conflict')
  assert.equal(code(await call('buoy.recovery.record',{...record,accountId:other,accountRevision:neighbour.revision,idempotency_key:key()})),'resource_unavailable')
  const receipt=await run('recovery.record',record)
  assert.deepEqual(await run('recovery.record',record),receipt)
  assert.equal(code(await call('buoy.recovery.record',{...record,outcome:'Changed'})),'idempotency_conflict')
  const after=await inspect()
  assert.equal(after.plans[0].recovery.result.evidence,record.evidence)
  assert.equal(after.plans[0].objectives[0].status,'awaiting-customer-confirmation')
  assert.equal(code(await call('buoy.recovery.record',{...record,accountRevision:after.revision,planRevision:receipt.revision,
   outcome:'Overwrite',idempotency_key:key()})),'native_conflict')
  assert.equal(after.arrMinor,null)
  assert.deepEqual(after.renewals,[])
  assert.deepEqual(after.decisions,[])
  assert.deepEqual(await inspect(other),neighbour)
  assert.deepEqual((await api('/accounts/'+accountId+'/plans')).plans[0].recovery,after.plans[0].recovery)
  assert.match((await api('/audit?action=plan.recovery-recorded')).entries[0].actor,/^agent:fixture-reader for person:/)
  const reviews=(await owner('reviews')).reviews
  if(policy==='review'){
   for(const scope of ['onboarding.start','onboarding.reschedule','onboarding.complete','recovery.plan','recovery.record']){
    assert.equal(reviews.filter(r=>r.tool==='buoy.'+scope&&r.state==='open').length,1)
   }
   assert.deepEqual(app.outbound,[])
   return
  }
  assert.equal(reviews.length,0)
  const held={...start,accountRevision:after.revision,idempotency_key:key()}
  await refresh({...autonomousPolicy(),rules:[{id:'hold',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]})
  const pending=await call('buoy.onboarding.start',held)
  assert.equal(code(pending),'approval_required')
  assert.equal(pending.result._meta['com.runeditrun/error'].approval.id,(await owner('approvals')).approvals[0].id)
  const [{id,revision,summary_sha256}]=(await owner('approvals')).approvals
  const approve={method:'POST',body:{revision,summary_sha256}}
  const path='approvals/'+id+'/approve'
  const self=await app.request('/agents/api/'+path,{...approve,token:await signed('onboarding.start'),cookie:app.cookie})
  assert.ok([401,403].includes(self.status))
  assert.equal((await api('/accounts/'+accountId+'/onboarding')).projects.length,1)
  assert.equal((await owner(path,approve)).approval.state,'executed')
  assert.equal((await api('/accounts/'+accountId+'/onboarding')).projects.length,2)
  await refresh({...autonomousPolicy(),rules:[{id:'stop',class:'*',do:'blocked'}]})
  assert.equal(code(await call('buoy.recovery.record',record)),'policy_blocked')
  assert.equal(code(await call('buoy.account.inspect',{accountId})),'policy_blocked')
  assert.equal(code(await call('buoy.onboarding.start',{...held,idempotency_key:key()})),'policy_blocked')
  assert.equal((await api('/accounts/'+accountId+'/onboarding')).projects.length,2)
  await refresh(autonomousPolicy(),{paused:true})
  assert.equal(code(await call('buoy.account.inspect',{accountId})),'agents_paused')
  await refresh()
  await api('/agents/settings','PUT',{disabled:true})
  assert.equal(code(await call('buoy.sponsor.read',{accountId})),'agents_paused')
  await api('/agents/settings','PUT',{disabled:false})
  const retained=await inspect()
  assert.deepEqual(app.outbound,[])
  await app.close();app=null
  await restartedWorker(directory,origin,trust,async mf=>{
   const rpc=async(name,args)=>{
    const token=await signed(name),method='tools/call'
    return (await mf.dispatchFetch(origin+'/mcp',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json',
     'MCP-Protocol-Version':'2025-11-25','Mcp-Method':method,'Mcp-Name':'buoy.'+name},
     body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:{name:'buoy.'+name,arguments:args}})})).json()
   }
   assert.deepEqual(content(await rpc('recovery.record',record),'autonomous'),receipt)
   assert.deepEqual(content(await rpc('account.inspect',{accountId}),'autonomous'),retained)
   await refresh(autonomousPolicy(),{revoked:{agents:[],consents:[consent]}},mf)
   assert.equal(code(await rpc('account.inspect',{accountId})),'unauthenticated')
   assert.equal(code(await rpc('recovery.record',record)),'unauthenticated')
  })
 }finally{await app?.close();await rm(directory,{recursive:true,force:true})}
}
