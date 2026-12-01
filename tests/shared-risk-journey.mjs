import assert from 'node:assert/strict'
import {importClient} from './import-door-client.mjs'
import {startWorker} from './worker.mjs'

export async function sharedRiskJourney(){
 const app=await startWorker(),on=new Date().toISOString().slice(0,10)
 const olderOn=new Date(Date.parse(on)-31*86400000).toISOString().slice(0,10)
 const reportPath='/api/buoy/reports/shared-risk',pagePath='/app/reports?view=shared-risk'
 const request=(path,options={})=>app.request(path,{cookie:app.cookie,...options})
 const read=async(path,options)=>{
  const response=await request(path,options)
  assert.ok(response.ok,await response.clone().text())
  return response
 }
 const api=async(path,method='GET',body)=> (await read('/api/buoy'+path,{method,body})).json()
 const report=async options=>(await read(reportPath,options)).json()
 const accounts=Array.from({length:200},(_,i)=>{
  const suffix=String(i).padStart(3,'0'),defectIds=i<30?['BUG-42']:i===30?['BUG-71']:[]
  if(i===0)defectIds.push('BUG-42','BUG-71')
  if(i===31)defectIds.push('BUG-73')
  return {id:'risk-'+suffix,name:'Portfolio customer '+suffix,renewalDate:'2099-12-31',noticeDays:30,renewalEvidence:'Reviewed terms',billing:null,
   support:{observedAt:i===1?olderOn:on,reference:i===32?'CASE-000 <review>':'CASE-'+suffix+(i===0?' <review>':''),openTickets:2,urgentTickets:1,...(defectIds.length?{defectIds}:{})}}
 })
 const [first]=accounts
 const evidenceApi=source=>{
  const params=new URL(source.href,app.origin).searchParams
  return `/api/buoy/reports/support-evidence/${params.get('account')}/${params.get('supportEvidence')}`
 }
 const assign=async(personId,extra={})=>api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId,roleId:'csm',scope:{kind:'own'},...extra})
 try{
  const importer=importClient(app.request,app.cookie)
  for(let i=0;i<accounts.length;i+=50)await importer.apply(await importer.plan({accounts:accounts.slice(i,i+50)},i>0))
  const state=await api('/state')
  assert.equal(state.accounts.length,200)
  const revisions=new Map(state.accounts.map(account=>[account.id,account.revision]))
  for(const [i,account] of accounts.slice(0,30).entries()){
   await api(`/accounts/${account.id}/contract`,'POST',{revision:revisions.get(account.id),contract:{currency:i%2?'EUR':'USD',contractStart:on,contractEnd:'2099-12-31',lines:[{product:'Annual workspace',quantity:1,amountMinor:(i+1)*1000,frequency:'annual',entitlements:'One workspace'}],source:{reference:'Signed order for '+account.id,confirmedOn:on}}})
  }
  assert.equal((await request(reportPath,{cookie:undefined})).status,401)
  assert.match(await (await read('/app/reports')).text(),/href="\/app\/reports\?view=shared-risk">Shared causes of portfolio risk/)
  const {clusters}=await report()
  assert.deepEqual(clusters.map(row=>[row.defectId,row.accountCount]),[['BUG-42',30],['BUG-71',2]],'Overlap, repeated IDs and legacy references do not add duplicate or inferred members')
  const [cluster,overlap]=clusters
  assert.deepEqual(cluster.totals,[{currency:'EUR',arrMinor:'240000',accountCount:15},{currency:'USD',arrMinor:'225000',accountCount:15}])
  assert.equal(cluster.unavailableArrCount,0)
  assert.deepEqual(overlap.totals,[{currency:'USD',arrMinor:'1000',accountCount:1}])
  assert.equal(overlap.unavailableArrCount,1)
  assert.equal(new Set(cluster.citations.map(source=>source.href)).size,30)
  assert.deepEqual(cluster.citations.map(source=>[source.accountId,source.accountName,source.reference,source.observedAt,source.stale]),accounts.slice(0,30).map(account=>[account.id,account.name,account.support.reference,account.support.observedAt,account.support.observedAt===olderOn]))
  for(const source of cluster.citations){
   const evidence=await (await read(evidenceApi(source))).json()
   assert.equal(evidence.accountId,source.accountId)
   assert.equal(evidence.reference,source.reference)
   assert.equal(evidence.observedAt,source.observedAt)
   assert.equal(evidence.stale,source.stale)
   assert.equal(evidence.sourceSystem,'manual')
   assert.ok(evidence.defectIds.includes('BUG-42'))
  }
  const html=await (await read(pagePath)).text()
  assert.match(html,/30 affected accounts/)
  assert.match(html,/Stale support evidence for 1 account/)
  assert.match(await (await read(cluster.citations[1].href)).text(),/Stale evidence \(older than 30 days\)/)
  assert.match(html,/<th scope="row">EUR<\/th><td>15<\/td><td>2400\.00/)
  assert.match(html,/<th scope="row">USD<\/th><td>15<\/td><td>2250\.00/)
  assert.match(html,/CASE-000 &lt;review&gt;<\/a>/)
  assert.doesNotMatch(html,/Portfolio customer 032|BUG-73/)
  await api('/settings/staleness','PUT',{billingDays:30,supportDays:60})
  const [freshened]=(await report()).clusters
  assert.equal(freshened.citations[1].stale,false)
  assert.deepEqual(freshened.totals,cluster.totals)
  await api('/settings/staleness','PUT',{billingDays:30,supportDays:30})

  const email='portfolio-csm@example.test'
  await read('/auth/invite',{method:'POST',body:{email,displayName:'Scoped portfolio CSM',role:'member'}})
  const csm={cookie:await app.signIn(email)}
  assert.equal((await request(reportPath,csm)).status,403)
  const csmId=(await (await read('/api/buoy/state',csm)).json()).operator.id
  for(const account of accounts.slice(0,10))await api(`/accounts/${account.id}/owner`,'PUT',{ownerId:csmId})
  await assign(csmId)
  const scoped=(await report(csm)).clusters
  assert.deepEqual(scoped,[{defectId:'BUG-42',accountCount:10,citations:cluster.citations.slice(0,10),unavailableArrCount:0,
   totals:[{currency:'EUR',arrMinor:'30000',accountCount:5},{currency:'USD',arrMinor:'25000',accountCount:5}]}])
  const scopedPage=await (await read(pagePath,csm)).text()
  assert.match(scopedPage,/10 affected accounts/)
  assert.match(scopedPage,/Stale support evidence for 1 account/)
  assert.match(scopedPage,/<th scope="row">EUR<\/th><td>5<\/td><td>300\.00/)
  assert.match(scopedPage,/<th scope="row">USD<\/th><td>5<\/td><td>250\.00/)
  assert.doesNotMatch(scopedPage,/Portfolio customer 010|CASE-010|BUG-71|30 affected accounts/)
  const ownSource=cluster.citations[0],hiddenSource=cluster.citations[10]
  assert.ok(scopedPage.includes(`href="${ownSource.href.replaceAll('&','&amp;')}">CASE-000 &lt;review&gt;</a>`))
  const retained=await (await read(ownSource.href,csm)).text()
  assert.match(retained,/Retained support evidence/)
  assert.match(retained,/CASE-000 &lt;review&gt;/)
  assert.equal((await request(hiddenSource.href,csm)).status,404)
  const hidden=await request(evidenceApi(hiddenSource),csm),unknown=await request('/api/buoy/reports/support-evidence/risk-missing/1',csm)
  assert.equal(hidden.status,404)
  assert.equal(unknown.status,404)
  assert.equal(await hidden.text(),await unknown.text())
  const mismatched=evidenceApi(hiddenSource).replace(hiddenSource.accountId,first.id)
  assert.equal((await request(mismatched,csm)).status,404,'A permitted account ID cannot disclose another account’s observation')

  await assign(csmId,{scope:{kind:'all'},sharedAccountIds:[hiddenSource.accountId]})
  const [shared]=(await report(csm)).clusters
  assert.equal(shared.accountCount,11)
  assert.equal(shared.unavailableArrCount,1)
  assert.deepEqual(shared.totals,scoped[0].totals,'Read access to a shared account does not grant its ARR')
  await assign(csmId)

  const accountPage='/app/accounts/'+first.id
  assert.match(await (await read(accountPage)).text(),/name="support\.defectIds"[^>]+value="BUG-42, BUG-71"/)
  const {revision}=(await api('/state')).accounts.find(account=>account.id===first.id)
  const refresh=await app.dispatch(new Request(app.origin+accountPage,{method:'POST',headers:{cookie:app.cookie,origin:app.origin},body:new URLSearchParams({
   action:'account-update',revision,name:first.name,renewalDate:first.renewalDate,noticeDays:String(first.noticeDays),renewalEvidence:first.renewalEvidence,
   supportEnabled:'on','support.observedAt':on,'support.reference':'Refreshed case','support.openTickets':'0','support.urgentTickets':'0','support.defectIds':'',
  })}))
  assert.equal(refresh.status,303,await refresh.text())
  const [after]=(await report(csm)).clusters
  assert.equal(after.accountCount,9)
  assert.deepEqual(after.totals,[{currency:'EUR',arrMinor:'30000',accountCount:5},{currency:'USD',arrMinor:'24000',accountCount:4}])
  assert.match(await (await read(ownSource.href,csm)).text(),/CASE-000 &lt;review&gt;/,'Same-day refresh keeps the link bound to the cited observation')
  await api(`/accounts/${first.id}/owner`,'PUT',{ownerId:state.operator.id})
  assert.equal((await request(ownSource.href,csm)).status,404,'Ownership changes immediately withdraw historical citations')
  await api(`/accounts/${first.id}`,'DELETE',{confirmation:first.name})
  assert.equal((await request(evidenceApi(ownSource))).status,404,'Erasure withdraws the retained citation from the owner as well')
 }finally{await app.close()}
}
