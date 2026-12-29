import assert from 'node:assert/strict'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {contractComparisonJourney} from './contract-comparisons.mjs'
import {retentionBilling} from './retention-billing.mjs'
import {code,content,fixture,managerBook,mixedBook,name,report,rpc,scope,window} from './retention-fixture.mjs'

function denied(response,expected){
 assert.equal(code(response),expected)
 assert.doesNotMatch(JSON.stringify(response),/dueArrMinor|commitments|resource_link|887766|repeat-term/)
}

function reconcile(result,{prior,revised,growth}){
 assert.equal(result.asOf,'2054-01-20T12:00:00.000Z')
 assert.equal(result.timezone,'UTC')
 assert.equal(result.coverage,'partial')
 assert.equal(result.unfinished,false)
 assert.equal(result.scopeAccounts,8)
 assert.equal(result.missingHistoryAccounts,1)
 const group=(commitments,accounts=commitments)=>({commitments,accounts})
 assert.deepEqual(result.counts,{
  due:group(7,6),retained:group(1),expanded:group(2),contracted:group(1),lost:group(1),
  unresolved:group(2),renewed:group(4),decidedByEnd:0,decidedLater:5,
 })
 const [eur,usd]=result.native
 assert.deepEqual([eur.currency,usd.currency],['EUR','USD'])
 assert.deepEqual([eur.knownOpening,eur.openingArrMinor,eur.dueArrMinor,eur.resultArrMinor,eur.expansionArrMinor],[0,null,800,900,100])
 assert.deepEqual(usd.counts.due,group(6,5))
 const {counts,...amounts}=usd
 assert.deepEqual(amounts,{
  currency:'USD',knownDue:6,dueArrMinor:6300,knownOpening:5,openingArrMinor:5500,
  comparable:4,resolvedDueArrMinor:5100,retainedArrMinor:4100,expansionArrMinor:600,
  contractionArrMinor:600,lostArrMinor:400,resultArrMinor:4700,unresolvedArrMinor:1200,
 })
 assert.deepEqual(result.rows.map(row=>[row.dueOn,row.bucket]),[
  ['2053-12-01','retained'],['2053-12-10','expanded'],['2053-12-11','contracted'],
  ['2053-12-12','unresolved'],['2053-12-13','unresolved'],['2053-12-16','expanded'],['2053-12-31','lost'],
 ])
 const [,grown,,open,wait,euro,lost]=result.rows
 assert.deepEqual([grown.opening.id,grown.source.id,grown.renewalId],[prior.versionId,revised.versionId,growth.id])
 assert.deepEqual([grown.opening.arrMinor,grown.source.arrMinor,grown.resultArrMinor],[1600,2000,2600])
 assert.equal(grown.approvedAt,result.asOf)
 assert.equal(grown.timing,'after_end')
 assert.deepEqual([lost.accountId,lost.opening,lost.resultArrMinor],['repeat-term',null,0])
 assert.deepEqual([open.gaps,wait.gaps,euro.gaps],[['open_forecast'],['deferred'],['no_opening_history']])
 assert.equal(wait.resultArrMinor,null)
 assert.deepEqual(result.excluded.map(e=>[e.accountId,e.reason]),[['date-only','account_date_only']])
}

async function checkPolicy(app,managerToken){
 const {api,call,refresh,signed}=app
 const owner=async(path,options={})=>(await app.request('/agents/api/'+path,{cookie:app.cookie,...options})).json()
 const local=await api('/agent-tokens','POST',{label:'Local full reader',scopes:['renewals.list'],dataClasses:['account','billing','sentiment','support']})
 for(const token of [local.token,await signed('renewals.list workspace.snapshot account.inspect')]){
  denied(await report(app,token),'insufficient_scope')
  assert.ok(!(await rpc(app,token,'tools/list',{})).result.tools.some(t=>t.name===name))
 }
 const mint=await app.request('/api/buoy/agent-tokens',{method:'POST',cookie:app.cookie,body:{label:'No local grant',scopes:[scope]}})
 assert.equal(mint.status,400)
 for(const args of [{from:'2053-02-29',to:window.to},{...window,to:window.from},{to:window.to},{...window,from:'2054-01-02'}])
  denied(await call(name,args),'invalid_arguments')
 await refresh({...autonomousPolicy(),rules:[{id:'no',class:'standard',do:'blocked'}]})
 denied(await report(app,managerToken),'policy_blocked')
 await refresh(autonomousPolicy(),{paused:true})
 denied(await report(app,managerToken),'agents_paused')
 await refresh()
 await api('/agents/settings','PUT',{disabled:true})
 denied(await report(app,managerToken),'agents_paused')
 await api('/agents/settings','PUT',{disabled:false})
 const audit=await owner('audit?agent=manager-agent')
 assert.ok(audit.rows.some(r=>r.tool===name&&r.code==='policy_blocked'))
 assert.ok(audit.rows.some(r=>r.tool===name&&r.outcome==='done'))
 assert.doesNotMatch(JSON.stringify(audit.rows),/887766|Private order|dueArrMinor/)
 await refresh(heldPolicy())
 content(await call(name,window),'review')
 assert.ok((await owner('reviews')).reviews.some(r=>r.tool===name&&r.state==='open'))
 // A retained approval conveys permission to read again, never a frozen payload.
 await refresh({...autonomousPolicy(),rules:[{id:'hold',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]})
 const ownerToken=await signed(scope)
 const pending=await report(app,ownerToken)
 denied(pending,'approval_required')
 const retry=()=>report(app,ownerToken,window,pending.result.requestState)
 const [request]=(await owner('approvals')).approvals
 const approve=await owner('approvals/'+request.id+'/approve',{method:'POST',body:{revision:request.revision,summary_sha256:request.summary_sha256}})
 assert.equal(approve.approval.state,'executed')
 const before=content(await retry(),'approval')
 assert.equal(before.rows.find(r=>r.accountId==='open').bucket,'unresolved')
 await fixture(api).close('open','2053-12-12','renewed',500)
 const after=content(await retry(),'approval')
 assert.equal(after.rows.find(r=>r.accountId==='open').bucket,'retained')
 assert.equal(after.counts.renewed.commitments,before.counts.renewed.commitments+1)
 // Inspect only this signed read's stored projection, independent of the
 // fresh response returned through MCP on approved replay.
 const saved=()=>app.db.prepare("SELECT json_type(result,'$.result.rows') AS kind FROM agent_door_approvals WHERE id=?").bind(request.id).first()
 assert.deepEqual(await saved(),{kind:'array'})
 await api('/accounts/open','DELETE',{confirmation:'Lab open'})
 assert.deepEqual(await saved(),{kind:null})
 const erased=content(await retry(),'approval')
 assert.ok(!erased.rows.some(r=>r.accountId==='open'))
 assert.equal(erased.counts.due.commitments,before.counts.due.commitments-1)
 await refresh(autonomousPolicy(),{revoked:{agents:[],consents:[app.consent]}})
 denied(await retry(),'unauthenticated')
 denied(await report(app,managerToken),'unauthenticated')
 const fresh=await signed(scope,undefined,{consent:crypto.randomUUID()})
 content(await report(app,fresh))
 await app.stopBusiness()
 denied(await report(app,fresh),'unauthenticated')
}

export async function renewalRetentionJourney(){
 const app=await pairedWorker({mailSink:true})
 const {api,call}=app
 try{
  const empty=content(await call(name,window))
  assert.equal(empty.coverage,'no_source')
  assert.deepEqual(empty.native,[])
  const {rep,assign,signed,session}=await managerBook(app)
  const evidence=await mixedBook(api,rep)
  const token=await signed()
  const [tool]=(await rpc(app,token,'tools/list',{})).result.tools
  assert.equal(tool.name,name)
  assert.equal(tool.annotations.readOnlyHint,true)
  const state=async()=>{
   const {tasks,decisions,accounts,proposals}=await api('/state')
   return {tasks,decisions,accounts,proposals,network:app.outbound.length}
  }
  const before=await state()
  const answer=await report(app,token)
  const result=content(answer)
  assert.equal(answer.result._meta['com.runeditrun/decision'].classes[0].facts.measure,8)
  assert.doesNotMatch(JSON.stringify(answer),/resource_link|outside|887766|999999|Private|right|example\.test/)
  reconcile(result,evidence)
  const {_notice,...noticed}=content(await report(app,token,{...window,resultArrMinor:1,classes:['money'],approved:true}))
  assert.deepEqual(noticed,result)
  assert.match(_notice,/does not take approved, classes, resultArrMinor/)
  assert.deepEqual(content(await report(app,token,{...window,ownerId:rep})),{...result,ownerId:rep})
  denied(await report(app,token,{...window,ownerId:'nonexistent'}),'resource_unavailable')
  assert.deepEqual(await state(),before)
  const link=result.rows[1].href.split('#')
  const page=await app.request(link[0],{cookie:session})
  assert.equal(page.status,200)
  assert.ok((await page.text()).includes('id="'+link[1]+'"'))
  const uri='buoy://renewals/'+evidence.growth.id
  const both=scope+' renewals.list'
  assert.equal(code(await rpc(app,await signed(both),'resources/read',{uri})),'resource_unavailable')
  const owner=await app.signed(both),full=await report(app,owner)
  assert.ok(full.result.content.some(r=>r.uri===uri))
  assert.equal(content(full).counts.due.commitments,8)
  assert.equal(result.accountEvidence,null)
  assert.equal(content(await call(name,window)).accountEvidence,null)
  const extra=content(full).accountEvidence
  assert.equal(extra.length,1)
  assert.equal(extra[0].accountId,'date-only')
  assert.deepEqual(extra[0].billed,{currency:'USD',observedAt:'2053-12-01',totalMinor:999999})
  assert.deepEqual(extra[0].unlinkedDecisions.map(d=>[d.dueOn,d.outcome]),[['2053-12-14','renewed']])
  const resource=JSON.parse((await rpc(app,owner,'resources/read',{uri})).result.contents[0].text)
  assert.equal(resource.confirmedContract.id,evidence.revised.versionId)
  assert.equal(resource.resultArrMinor,2600)
  const {term}=fixture(api)
  // A confirmed free term outside the lead window has no opportunity yet.
  // A known future commitment cannot establish a future opening balance.
  await term('right','2054-09-30',0,{start:'2054-01-02'})
  const future=content(await report(app,token,{from:'2054-09-01',to:'2054-10-01'}))
  assert.equal(future.unfinished,true)
  assert.deepEqual(future.counts.unresolved,{commitments:1,accounts:1})
  assert.deepEqual(future.rows[0].gaps,['no_opportunity','opening_not_yet_observed'])
  assert.equal(future.rows[0].renewalId,null)
  assert.equal(future.rows[0].opening,null)
  assert.equal(future.native[0].openingArrMinor,null)
  assert.equal(future.native[0].dueArrMinor,0)
  assert.equal(future.native[0].resultArrMinor,null)
  await term('grow','2053-12-10',2200,{confirmedOn:'2053-12-09'})
  await term('wait','2054-01-30',700,{confirmedOn:'2053-12-14'})
  const changed=content(await report(app,token))
  const grow=changed.rows.find(row=>row.accountId==='grow')
  assert.deepEqual([grow.bucket,grow.source.arrMinor,grow.conflictingSource.arrMinor,grow.approvedArrMinor,grow.dueArrMinor],
   ['unresolved',2000,2200,2600,null])
  assert.deepEqual(grow.gaps,['conflicting_source'])
  assert.ok(changed.excluded.some(row=>row.accountId==='wait'&&row.reason==='superseded_date'))
  assert.equal(changed.native[1].expansionArrMinor,0)
  assert.equal(changed.native[1].dueArrMinor,3600)
  await assign('cs-manager','band')
  denied(await report(app,token),'insufficient_scope')
  await assign('support')
  denied(await report(app,token),'insufficient_scope')
  await assign('cs-manager','full',{kind:'own'})
  const restricted=content(await report(app,token))
  assert.equal(restricted.scopeAccounts,0)
  assert.deepEqual(restricted.rows,[])
  assert.deepEqual(restricted.native,[])
  denied(await report(app,token,{...window,ownerId:rep}),'resource_unavailable')
  await assign()
  await api('/accounts/grow/owner','PUT',{ownerId:(await api('/state')).operator.id})
  // Every figure is read as a number: a random ID may hold the same digits.
  const figures=[],without=JSON.stringify(content(await report(app,token)),(_,value)=>{if(typeof value==='number')figures.push(value);return value})
  assert.doesNotMatch(without,/grow/)
  assert.ok(figures.length&&!figures.includes(2600))
  await checkPolicy(app,token)
 }finally{await app.close()}
 await retentionBilling()
 await contractComparisonJourney()
}
