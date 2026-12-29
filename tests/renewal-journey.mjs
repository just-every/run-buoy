import assert from 'node:assert/strict'
import {createHmac,randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {billingFixtureKey,billingWebhookSecret} from './billing-fixture.mjs'
import {scan} from './a11y-checks.mjs'
import {startWorker} from './worker.mjs'

async function evidenceClient(app,dataClasses){
 const mint=await app.request('/api/buoy/agent-tokens',{cookie:app.cookie,method:'POST',body:{
  label:'Renewal evidence test reader',scopes:['renewals.list'],dataClasses,
 }})
 assert.equal(mint.status,201)
 const {token}=await mint.json()
 return async(method,params={})=>{
  const name=params.name??params.uri
  const response=await app.request('/mcp',{method:'POST',token,headers:{
   'MCP-Protocol-Version':'2025-11-25','Mcp-Method':method,...(name?{'Mcp-Name':name}:{}),
  },body:{jsonrpc:'2.0',id:1,method,params}})
  assert.equal(response.status,200)
  return response.json()
 }
}

async function listedEvidence(mcp){
 const {result}=await mcp('tools/call',{name:'buoy.renewals.list',arguments:{}})
 assert.equal(result?.isError,false)
 return new Set(result.content.filter(item=>item.type==='resource_link').map(item=>item.uri))
}

async function readEvidence(mcp,uri){
 const {result}=await mcp('resources/read',{uri})
 assert.equal(result?.contents.length,1)
 const [content]=result.contents
 assert.equal(content.uri,uri)
 assert.equal(content.mimeType,'application/json')
 assert.equal(content._meta['com.runeditrun/untrusted'],true)
 return JSON.parse(content.text)
}

async function assertUnavailableEvidence(mcp,uri){
 const unavailable=await mcp('resources/read',{uri})
 const missing=await mcp('resources/read',{uri:uri.slice(0,uri.lastIndexOf('/')+1)+randomUUID()})
 assert.equal(unavailable.error?.data.code,'resource_unavailable')
 assert.deepEqual(unavailable,missing,'Unavailable evidence has the same response as a missing record')
}

const dayMs=86400000,isoDay=time=>new Date(time).toISOString().slice(0,10)

export async function renewalPaperworkJourney(){
 const app=await startWorker(),cookie=app.cookie,apiPath='/api/buoy',pagePath='/app/renewals'
 const request=(path,method='GET',body,session=cookie)=>app.request(apiPath+path,{cookie:session,method,body})
 const api=async(path,method='GET',body,status=200,session=cookie)=>{
  const response=await request(path,method,body,session)
  assert.equal(response.status,status,await response.clone().text())
  return response.json()
 }
 const today=Date.parse(new Date().toISOString().slice(0,10))
 const day=offset=>isoDay(today+offset*dayMs)
 try{
  const invite=async(role,displayName)=>{
   const email=`paperwork-${role}@example.test`
   const response=await app.request('/auth/invite',{method:'POST',cookie,body:{email,displayName,role}})
   assert.equal(response.status,202,await response.clone().text())
   return app.signIn(email)
  }
  const admin=await invite('admin','Contract administrator'),member=await invite('member','Team member')
  const owner=(await api('/state')).operator,adminUser=(await api('/state','GET',undefined,200,admin)).operator
  const memberUser=(await api('/state','GET',undefined,200,member)).operator
  const accountId='synthetic-buoy-510',name='Paperwork customer'
  await api('/accounts','POST',{id:accountId,name,renewalDate:day(20),noticeDays:45,renewalEvidence:'Account notice reference',billing:null,support:null},201)
  const contract={currency:'USD',contractStart:day(-345),contractEnd:day(20),lines:[{id:'synthetic-buoy-511',product:'Reporting workspace',quantity:20,amountMinor:120000,frequency:'annual',entitlements:'20 reporting seats'}],source:{reference:'Original contract',confirmedOn:day(0)}}
  const refresh=async next=>{
   const revision=(await api('/state')).accounts.find(account=>account.id===accountId).revision
   await api(`/accounts/${accountId}/contract`,'POST',{revision,contract:next},201)
  }
  await refresh(contract)
  const initial=(await api('/renewals')).records.find(record=>record.accountId===accountId)
  assert.deepEqual(initial.paperwork,{})
  assert.equal(initial.noticeDeadline,day(-25))
  const recordPath=`/renewals/${initial.id}/paperwork`,row=async()=>(await api('/renewals')).records.find(record=>record.id===initial.id)
  const form=(data,session=admin)=>app.dispatch(new Request(app.origin+pagePath,{method:'POST',headers:{origin:app.origin,cookie:session},
   body:new URLSearchParams({action:'renewal-paperwork',renewalId:initial.id,...data})}))
  const saveTerm=async(item,value,reference)=>api(recordPath,'PUT',{revision:(await row()).revision,item,value,reference})
  const notice={revision:initial.revision,item:'noticeDays',value:30,reference:'Order form clause 4'}
  assert.equal((await request(recordPath,'PUT',notice,null)).status,401)
  assert.equal((await request(recordPath,'PUT',notice,member)).status,403)
  assert.equal((await request(recordPath,'PUT',{...notice,confirmedBy:'Someone else'})).status,400)
  assert.equal((await request(recordPath,'PUT',{...notice,value:1.5})).status,400)
  assert.equal((await request(recordPath,'PUT',{...notice,reference:''})).status,400)
  await api(recordPath,'PUT',notice)
  await saveTerm('priceUplift','3% annual cap','Commercial addendum section 2')
  await saveTerm('terminationRights','Terminate for uncured breach','Master agreement section 9')
  const auto=await form({revision:(await row()).revision,item:'autoRenew',value:'no',reference:'Order form clause 5'})
  assert.equal(auto.status,303,await auto.clone().text())
  assert.match(auto.headers.get('location'),new RegExp(`renewal=${initial.id}.*#renewal-paperwork$`))

  const documentUrl='https://documents.example.test/signed-order?version=4&view=customer',signedOn=day(-1)
  const attach={revision:(await row()).revision,item:'signature',value:{documentUrl,signedOn}}
  for(const link of ['javascript:alert(1)','http://documents.example.test/order','https://user@documents.example.test/order']){
   assert.equal((await request(recordPath,'PUT',{...attach,value:{documentUrl:link,signedOn}})).status,400)
  }
  for(const date of ['2026-02-30',day(1)]){
   assert.equal((await request(recordPath,'PUT',{...attach,value:{documentUrl,signedOn:date}})).status,400)
  }
  const linked=await form({revision:attach.revision,item:'signature',documentUrl,signedOn})
  assert.equal(linked.status,303,await linked.clone().text())
  const saved=await row(),paperwork=saved.paperwork
  assert.equal(saved.noticeDeadline,day(-10))
  for(const [key,value,reference] of [['noticeDays',30,notice.reference],['autoRenew',false,'Order form clause 5'],['priceUplift','3% annual cap','Commercial addendum section 2'],['terminationRights','Terminate for uncured breach','Master agreement section 9']]){
   assert.equal(paperwork[key].value,value)
   assert.equal(paperwork[key].reference,reference)
   assert.equal(paperwork[key].confirmedBy,'person:'+(key==='autoRenew'?adminUser.id:owner.id))
   assert.equal(paperwork[key].confirmedAt.slice(0,10),day(0))
  }
  assert.deepEqual(paperwork.signature,{documentUrl,signedOn,confirmedBy:`person:${adminUser.id}`,confirmedByName:'Contract administrator',confirmedAt:paperwork.signature.confirmedAt})
  assert.equal(paperwork.signature.confirmedAt.slice(0,10),day(0))
  const readPage=async(id,session=cookie)=>(await app.request(`${pagePath}?renewal=${id}`,{cookie:session})).text()
  const panel=html=>html.match(/<section[^>]+id="renewal-paperwork">([\s\S]*?)<\/section>/)?.[1]??''
  const before=await readPage(initial.id),details=panel(before)
  assert.match(before,/Record renewal paperwork/)
  assert.match(details,/Order form clause 4 · Confirmed by Harbour CS owner/)
  assert.match(details,/Order form clause 5 · Confirmed by Contract administrator/)
  assert.match(details,/Signed .*<a href="https:\/\/documents.example.test\/signed-order\?version=4&amp;view=customer" rel="noreferrer">Open signed document<\/a><br>Confirmed by Contract administrator/)
  assert.doesNotMatch(await readPage(initial.id,member),/id="renewal-paperwork-editor"/)
  await api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId:memberUser.id,roleId:'csm'})
  const scoped=await request('/renewals','GET',undefined,member)
  assert.equal(scoped.status,403)
  assert.doesNotMatch(await scoped.text(),/Order form clause 4|signed-order/)
  assert.doesNotMatch(await readPage(initial.id,member),/Order form clause 4|signed-order/)
  assert.equal((await request(recordPath,'PUT',{...notice,revision:saved.revision},member)).status,403)

  await refresh({...contract,lines:[{...contract.lines[0],amountMinor:125000}],source:{...contract.source,reference:'Amended contract source'}})
  const amended=await row()
  assert.equal(amended.expectedArrMinor,125000)
  assert.equal(amended.noticeDeadline,saved.noticeDeadline)
  assert.deepEqual(amended.paperwork,paperwork)
  const stale=await form({revision:saved.revision,item:'autoRenew',value:'yes',reference:'Stale confirmation'})
  assert.equal(stale.status,409)
  const stalePage=await stale.text()
  assert.match(stalePage,/Renewal changed\. Reload before saving paperwork\./)
  assert.ok(stalePage.includes(`${pagePath}?renewal=${initial.id}#renewal-paperwork-editor`))
  assert.deepEqual(await row(),amended)

  await refresh({...contract,contractStart:day(21),contractEnd:day(55),source:{...contract.source,reference:'Next contract period'}})
  const pipeline=await api('/renewals'),periods=pipeline.records.filter(record=>record.accountId===accountId)
  assert.equal(periods.length,2)
  assert.deepEqual(periods[0].paperwork,paperwork)
  assert.deepEqual(periods[1].paperwork,{})
  assert.match(panel(await readPage(periods[0].id)),/Open signed document/)
  assert.match(panel(await readPage(periods[1].id)),/No signed document recorded/)
  const changes=pipeline.fields.history.filter(entry=>entry.recordId===initial.id&&entry.key.startsWith('paperwork:'))
  assert.equal(changes.length,5)
  assert.deepEqual(changes.find(entry=>entry.key==='paperwork:signature').newValue,paperwork.signature)
  const next=periods[1],nextPath=`/renewals/${next.id}`
  assert.equal(next.noticeDeadline,null)
  assert.deepEqual(next.riskReasons,['Confirmed account notice terms do not match this contract end date.'])
  await api(nextPath,'PUT',{revision:next.revision,stage:next.stage,forecast:next.forecast,ownerId:null,riskReasons:[...next.riskReasons,'Customer procurement timing']})
  await api('/renewal-fields','POST',{key:'notice_window',label:'Notice window',type:'formula',formula:'days(renewalDate, noticeDeadline)'},201)
  const readNext=async()=>(await api('/renewals')).records.find(record=>record.id===next.id)
  await api(nextPath+'/paperwork','PUT',{revision:(await readNext()).revision,item:'noticeDays',value:0,reference:'Next order form'})
  const confirmed=await api('/renewals')
  const nextConfirmed=confirmed.records.find(record=>record.id===next.id)
  assert.equal(nextConfirmed.noticeDeadline,day(55))
  assert.deepEqual(nextConfirmed.riskReasons,['Customer procurement timing'])
  assert.equal(confirmed.fields.records.find(record=>record.id===next.id).values.notice_window,0)
  assert.ok(confirmed.fields.history.some(entry=>entry.recordId===next.id&&entry.key==='notice_window'&&entry.newValue===0))
  assert.deepEqual((await row()).paperwork,paperwork)

  // The company decides what to offer next. It is no confirmed term and no answer from the customer.
  const offer=async(fields,session)=>form({renewalId:next.id,revision:(await readNext()).revision,item:'offer',reference:'Pricing review',currency:next.currency,...fields},session)
  assert.equal((await offer({decision:'offer',amount:'450',frequency:'monthly',months:'0'})).status,400)
  // The form starts without a period, so a yearly price is never saved as a monthly one.
  assert.match(await readPage(next.id),/Offered price is for"><option value="" selected>/)
  assert.equal((await offer({decision:'offer',amount:'450',frequency:'',months:'3'})).status,400)
  assert.equal((await offer({decision:'offer',amount:'450.005',frequency:'monthly',months:'3'})).status,400)
  assert.equal((await offer({decision:'do-not-offer'},member)).status,403)
  assert.equal((await readNext()).offer,null)
  assert.equal((await offer({decision:'offer',amount:'1,350',frequency:'term',months:'3'})).status,303)
  assert.deepEqual([(await readNext()).offer.termMinor,(await readNext()).offer.arrMinor],[135000,540000])
  assert.match(await readPage(next.id),/Offer 3 months for \$1,350 in all/)
  assert.equal((await form({renewalId:next.id,revision:(await readNext()).revision,item:'offerSent',sentOn:day(0),reference:'Mail to the buyer'})).status,303)
  assert.match(await readPage(next.id),/no answer recorded yet<br>Mail to the buyer · Recorded by Contract administrator/)
  const offered=await offer({decision:'offer',amount:'450',frequency:'monthly',months:'3'})
  assert.equal(offered.status,303,await offered.clone().text())
  assert.match(offered.headers.get('location'),new RegExp(`renewal=${next.id}.*#renewal-offer$`))
  const decided=await readNext()
  assert.deepEqual([decided.offer.termMinor,decided.offer.arrMinor,decided.offer.decidedBy,decided.outcome],[135000,540000,`person:${adminUser.id}`,null])
  assert.match(await readPage(next.id),/Offer 3 months at \$450 per month, \$1,350 in all<br>Pricing review · Decided by Contract administrator/)

  // The administrator confirms the first term by name. The owner
  // cannot give that date the opposite answer from the account.
  const confirmedFirst=await api('/proposals','POST',{accountId,kind:'renewal',payload:{renewalId:periods[0].id,
   outcome:'renewed-with-expansion',resultArrMinor:periods[0].expectedArrMinor+10000,reason:'Extra seats',evidence:'Order 12'}},201,admin)
  await api('/proposals/'+confirmedFirst.id+'/approve','POST',{},200,admin)
  const opposite=await request('/proposals','POST',{accountId,kind:'renewal',payload:{outcome:'churned',reason:'Left',evidence:'Letter 13'}})
  assert.equal(opposite.status,409)
  assert.match((await opposite.json()).error,/already recorded/)

  // An answer recorded from the account page names no renewal. It still ends the offer.
  const current=async()=>(await api('/state')).accounts.find(a=>a.id===accountId)
  const {revision,renewalEvidence,noticeDays}=await current()
  await api('/accounts/'+accountId,'PUT',{id:accountId,revision,name,renewalDate:next.renewalDate,renewalEvidence,noticeDays,billing:null,support:null})
  const answer=await api('/proposals','POST',{accountId,kind:'renewal',payload:{outcome:'churned',reason:'customer-confirmed',evidence:'Customer letter'}},201)
  await api('/proposals/'+answer.id+'/approve','POST',{})
  const late=await offer({decision:'do-not-offer'})
  assert.equal(late.status,409,await late.clone().text())
  assert.match(await late.text(),/customer’s answer is already recorded/)
  assert.deepEqual([(await readNext()).outcome,(await readNext()).offer.decision],[null,'offer'])

  // The second colleague can confirm this answer, but cannot reverse
  // it from an old form, even with a more specific renewal outcome.
  const closedPage=await readPage(next.id,admin)
  assert.doesNotMatch(closedPage,/no answer recorded yet|Save offer decision/)
  const outcomeForm=closedPage.match(/<form id="renewal-outcome"[\s\S]*?<\/form>/)[0]
  assert.match(outcomeForm,/value="churned" selected/)
  assert.match(outcomeForm,/name="resultArrMinor" type="number" value="0"/)
  assert.doesNotMatch(outcomeForm,/value="renewed/)
  for(const [outcome,resultArrMinor] of [['renewed',next.expectedArrMinor],['renewed-with-expansion',150000],['renewed-with-contraction',100000]]){
   const refused=await request('/proposals','POST',{accountId,kind:'renewal',payload:{renewalId:next.id,outcome,resultArrMinor,reason:'Accepted',evidence:'Another letter'}},admin)
   assert.equal(refused.status,409)
   assert.match((await refused.json()).error,/already recorded/)
  }
  assert.equal((await readNext()).outcome,null)

  // Only a decision naming the opportunity can settle it, even on the same date.
  const named=await api('/proposals','POST',{accountId,kind:'renewal',payload:{renewalId:next.id,outcome:'churned',resultArrMinor:0,reason:'customer-confirmed',evidence:'Customer letter'}},201)
  assert.match(await readPage(next.id),/Approve this renewal outcome/)
  await api('/proposals/'+named.id+'/approve','POST',{},200,admin)
  assert.equal((await readNext()).outcome,'churned')

  await api(`/accounts/${accountId}`,'DELETE',{confirmation:name})
  const erased=await api('/renewals')
  assert.equal(erased.records.length,0)
  assert.equal(erased.fields.history.length,0)
  await accountDecisionHandoff({app,api,request,admin,day})
 }finally{await app.close()}
}

// A decision on the account names a date, not an opportunity. The next
// colleague can arrive with a fresh page or with an older proposal.
async function accountDecisionHandoff({app,api,request,admin,day}){
 const accountId='acorn-pier',renewalDate=day(13),path='/app/accounts/'+accountId
 const account={id:accountId,name:'Acorn Pier Studio',renewalDate,noticeDays:7,renewalEvidence:'Studio order AP-14',billing:null,support:null}
 const proposal=outcome=>({accountId,kind:'renewal',payload:{outcome,reason:'Studio decision',evidence:outcome==='renewed'?'Order AP-15':'Studio review note'}})
 const prepare=outcome=>api('/proposals','POST',proposal(outcome),201)
 const approve=id=>'/proposals/'+id+'/approve'
 const notices=async()=>(await api('/notice-days')).days.map(d=>d.accountId)
 const visit=async()=>(await app.request(path,{cookie:admin})).text()
 const submit=fields=>app.dispatch(new Request(app.origin+path,{method:'POST',headers:{origin:app.origin,cookie:admin},body:new URLSearchParams(fields)}))
 const mcp=await evidenceClient(app,['account','billing','support','sentiment'])
 const report=async()=>{
  const {result}=await mcp('tools/call',{name:'buoy.renewals.list',arguments:{cohort:{metric:'decisions',from:day(-1),to:day(2)}}})
  assert.equal(result.isError,false)
  return result.structuredContent.cohort.unlinked.map(r=>[r.accountId,r.dueOn,r.outcome])
 }
 await api('/accounts','POST',account,201)
 assert.deepEqual(await notices(),[accountId])
 assert.match(await visit(),/<option value="churned"/)
 const stale=await prepare('churned'),first=await prepare('renewed')
 assert.deepEqual(await notices(),[accountId])
 const saved=await api(approve(first.id),'POST',{})
 assert.deepEqual(await api(approve(first.id),'POST',{},200,admin),saved)
 assert.equal((await request(approve(stale.id),'POST',{},admin)).status,409)
 assert.deepEqual(await notices(),[])
 const before=await api('/state')
 const page=await visit()
 assert.match(page,/id="decisions".*Final account decision.*Renewed.*Order AP-15/s)
 assert.match(page,/href="[^"]*#decisions">Review renewal decisions/)
 assert.doesNotMatch(page,/href="[^"]*#prepare-decision"|<option value="(?:churned|renewed)"/)
 const interrupted=await submit({action:'renewal',...proposal('churned').payload})
 assert.equal(interrupted.status,409)
 assert.match(await interrupted.text(),/already recorded/)
 for(const outcome of ['churned','renewed']){
  const second=await request('/proposals','POST',proposal(outcome),admin)
  assert.equal(second.status,409)
  assert.match((await second.json()).error,/already recorded/)
 }
 assert.deepEqual(await api('/state'),before)
 assert.deepEqual(await report(),[[accountId,renewalDate,'renewed']])

 // A draft left by an older Worker can still match the current revision.
 await app.db.prepare(`INSERT INTO buoy_proposals(id,account_id,kind,account_revision,snapshot,payload,prepared_by,prepared_at)
  SELECT 'older-draft',id,'renewal',revision,document,?,'person:lab:Colleague',? FROM buoy_accounts WHERE id=?`)
  .bind(JSON.stringify(proposal('churned').payload),new Date().toISOString(),accountId).run()
 const pending=await api('/state')
 assert.equal(pending.proposals.find(p=>p.id==='older-draft').approval,null)
 const blocked=await submit({action:'approve',id:'older-draft'})
 assert.equal(blocked.status,409)
 assert.match(await blocked.text(),/already recorded/)
 assert.deepEqual(await api('/state'),pending)
 assert.doesNotMatch(await visit(),/id="approve-older-draft"|id="runway-approve-older-draft"/)

 // Neither new evidence nor a later decision to wait replaces that answer.
 const revision=async()=>(await api('/state')).accounts.find(a=>a.id===accountId).revision
 await api('/accounts/'+accountId,'PUT',{...account,revision:await revision(),renewalEvidence:'Updated copy of AP-14'})
 assert.equal((await request('/proposals','POST',proposal('churned'),admin)).status,409)
 await api(approve((await prepare('deferred')).id),'POST',{},200,admin)
 assert.deepEqual(await notices(),[])
 assert.match(await visit(),/Renewal decision: Renewed<\/strong>/)
 assert.equal((await request('/proposals','POST',proposal('churned'),admin)).status,409)

 // A new date gets its own answer, including after a deferral.
 const next=day(15)
 await api('/accounts/'+accountId,'PUT',{...account,revision:await revision(),renewalDate:next,renewalEvidence:'Studio order AP-16'})
 await api(approve((await prepare('deferred')).id),'POST',{})
 assert.deepEqual(await notices(),[accountId])
 assert.match(await visit(),/<option value="churned"/)
 await api(approve((await prepare('churned')).id),'POST',{},200,admin)
 assert.deepEqual(await notices(),[])
 assert.match(await visit(),/class="rw-sticky">Acorn [^<]*churned</)
 assert.deepEqual((await report()).sort(),[[accountId,renewalDate,'renewed'],[accountId,renewalDate,'deferred'],[accountId,next,'deferred'],[accountId,next,'churned']].sort())
 assert.deepEqual((await api('/state')).decisions.find(d=>d.proposalId===first.id),before.decisions[0])
}

const billingCheck=renewal=>renewal.readiness.checklist.find(check=>check.key==='billing-arr')

function renewalCalendar(){
 const dayMs=86400000,hourMs=3600000
 // Keep both fixture terms outside the 30-day lead window at setup.
 const anchor=new Date(Date.now()+31*dayMs)
 const firstMonth=Math.floor(anchor.getUTCMonth()/3)*3,year=anchor.getUTCFullYear()
 const day=ms=>new Date(ms).toISOString().slice(0,10)
 const terms=[firstMonth,firstMonth+3].map(month=>{
  const start=new Date(Date.UTC(year,month,1)),end=Date.UTC(year,month+3,0)
  return {
   start:day(start.getTime()),end:day(end),
   quarter:start.getUTCFullYear()+'-Q'+(Math.floor(start.getUTCMonth()/3)+1),
   notice:day(end-45*dayMs),opens:end-30*dayMs,
  }
 })
 return {terms,day,hourMs,contractStart:day(Date.parse(terms[0].end)-364*dayMs)}
}

export async function renewalJourney(){
 const {terms,day,hourMs,contractStart}=renewalCalendar(),[firstTerm,secondTerm]=terms
 const app=await startWorker(),cookie=app.cookie
 const request=(path,method='GET',body,options={})=>app.request('/api/buoy'+path,{cookie,method,body,...options})
 const api=async(path,method='GET',body,status=200)=>{const r=await request(path,method,body);assert.equal(r.status,status,await r.clone().text());return r.json()}
 try{
  await app.request('/auth/invite',{method:'POST',cookie,body:{email:'renewal-member@example.test',displayName:'Renewal CSM',role:'member'}})
  const member=await app.signIn('renewal-member@example.test'),owner=(await api('/state')).operator.id
  const settings=(await api('/renewals')).settings
  await api('/renewals/settings','PUT',{revision:settings.revision,leadDays:30,stages:['Planning','Review','Decision']})
  const accountRevision=async id=>(await api('/state')).accounts.find(a=>a.id===id).revision
  const accounts=[],contracts=[]
  for(let i=0;i<12;i++){
   const id='synthetic-buoy-'+(400+i),end=terms[i<6?0:1].end
   await api('/accounts','POST',{id,name:'Renewal customer '+i,renewalDate:end,noticeDays:45,renewalEvidence:'Customer-confirmed notice clause 4',billing:null,support:{observedAt:new Date().toISOString().slice(0,10),reference:'Customer support register',openTickets:1,urgentTickets:1}},201)
   await api('/accounts/'+id+'/owner','PUT',{ownerId:owner})
   const contract={currency:i===11?'EUR':'USD',contractStart,contractEnd:end,lines:[{id:'synthetic-buoy-'+(420+i),product:'Reporting workspace',quantity:20,amountMinor:120000+i*1000,frequency:'annual',entitlements:'20 reporting seats'}],source:{reference:'Confirmed contract '+i,confirmedOn:new Date().toISOString().slice(0,10)}}
   await api('/accounts/'+id+'/contract','POST',{revision:await accountRevision(id),contract},201);accounts.push(id);contracts.push(contract)
  }
  assert.equal((await api('/renewals')).records.length,0)
  await app.scheduled('0 * * * *',firstTerm.opens-hourMs);assert.equal((await api('/renewals')).records.length,0,'Nothing is generated on the UTC day before the lead window')
  await app.scheduled('0 * * * *',firstTerm.opens);await app.scheduled('0 * * * *',firstTerm.opens+hourMs)
  let data=await api('/renewals');assert.equal(data.records.length,6);assert.equal(new Set(data.records.map(r=>r.id)).size,6)
  for(const r of data.records){assert.equal(r.renewalDate,firstTerm.end);assert.equal(r.noticeDeadline,firstTerm.notice);assert.equal(r.stage,'Planning');assert.equal(r.ownerId,owner);assert.equal(r.forecast,'not-judged')}
  await app.scheduled('0 * * * *',secondTerm.opens);await app.scheduled('0 * * * *',secondTerm.opens+hourMs)
  data=await api('/renewals');assert.equal(data.records.length,12);assert.deepEqual(data.quarters,terms.map(term=>term.quarter))
  for(const {quarter} of terms)assert.equal((await api('/renewals?quarter='+quarter)).records.length,6)
  assert.deepEqual(data.records.map(r=>r.expectedArrMinor).sort((a,b)=>a-b),contracts.map(c=>c.lines[0].amountMinor))
  const row=async id=>(await api('/renewals')).records.find(r=>r.id===id),first=data.records.find(r=>r.accountId===accounts[0]),second=data.records.find(r=>r.accountId===accounts[1])
  const edit=async(r,extra={})=>api('/renewals/'+r.id,'PUT',{revision:r.revision,stage:'Review',forecast:'at-risk',ownerId:owner,riskReasons:['Customer procurement timing'],...extra})
  assert.equal((await request('/renewals/'+first.id,'PUT',{revision:first.revision,stage:'Review',forecast:'commit',ownerId:owner,riskReasons:[]},{cookie:member})).status,403)
  assert.equal((await request('/renewals/settings','PUT',{}, {cookie:member})).status,403)
  await edit(first);assert.equal((await row(first.id)).forecast,'at-risk');assert.deepEqual((await row(first.id)).riskReasons,['Customer procurement timing'])
  assert.equal((await request('/renewals/'+first.id,'PUT',{revision:first.revision,stage:'Review',forecast:'commit',ownerId:owner,riskReasons:[]})).status,409)
  // Every ACCOUNT-004 field kind and full-portfolio no-write preview before shipping opportunities.
  const definitions=[{key:'used',label:'Seats used',type:'number'},{key:'purchased',label:'Seats purchased',type:'number'},{key:'note',label:'Review note',type:'text'},{key:'start',label:'Review start',type:'date'},{key:'package',label:'Package',type:'picklist',options:['Growth','Scale']},{key:'products',label:'Products',type:'multi-select',options:['Reports','Exports']},{key:'approved',label:'Customer approved',type:'boolean'},{key:'amount',label:'Reviewed amount',type:'currency'}]
  for(const def of definitions)await api('/renewal-fields','POST',def,201)
  for(const [i,r]of data.records.entries())await api('/renewals/'+r.id+'/fields','PUT',{revision:(await row(r.id)).revision,values:{used:r.accountId===accounts[1]?0:12,purchased:r.accountId===accounts[1]?0:20,note:'Confirmed review '+i,start:contractStart,package:r.accountId===accounts[0]?'Scale':'Growth',products:['Reports','Exports'],approved:r.accountId===accounts[0],amount:{currency:r.accountId===accounts[0]?'USD':'EUR',amountMinor:240000}},source:'Reviewed customer order '+i})
  const ratio={key:'ratio',label:'Seat ratio',type:'formula',formula:'custom.used / custom.purchased'},beforePreview=await api('/renewals'),beforeState=await api('/state')
  const preview=await api('/renewal-fields/preview','POST',ratio)
  assert.equal(preview.totalRecords,12);assert.equal(preview.records.length,10);assert.equal(preview.totalAccounts,12);assert.equal(preview.accounts.length,10)
  assert.deepEqual(await api('/renewals'),beforePreview);assert.deepEqual(await api('/state'),beforeState,'Preview changes no renewal, account revision or history')
  for(const def of [ratio,{key:'double',label:'Dependent ratio',type:'formula',formula:'if(custom.purchased == 0, 0, custom.ratio * 2)'},{key:'days',label:'UTC term days',type:'formula',formula:'days(renewalDate, custom.start)'},{key:'total',label:'Full opportunity seat total',type:'formula',formula:'sum(custom.used)'},{key:'unit_arr',label:'Source annual value per seat',type:'formula',formula:'expectedArrMinor / custom.purchased'}])await api('/renewal-fields','POST',def,201)
  data=await api('/renewals');let fields=data.fields.records.find(r=>r.id===first.id)
  assert.equal(fields.values.ratio,.6);assert.equal(fields.values.double,1.2);assert.equal(fields.values.total,132);assert.equal(fields.values.days,364);assert.match(fields.explanations.ratio,/custom.used=12/)
  const zero=data.fields.records.find(r=>r.id===second.id);assert.equal(zero.values.ratio,null);assert.match(zero.explanations.ratio,/zero/);assert.equal(zero.values.double,0)
  for(const invalid of [{key:'cycle',label:'Cycle',type:'formula',formula:'custom.cycle + 1'},{...ratio,formula:'unsafe.process()'},{key:'unknown',label:'Unknown',type:'formula',formula:'custom.missing + 1'},{key:'used',label:'Type changed',type:'text'}])assert.equal((await request('/renewal-fields','POST',invalid)).status,400)
  assert.equal((await request('/renewals/'+first.id+'/fields','PUT',{revision:(await row(first.id)).revision,values:{amount:{currency:'USD',amountMinor:-1}},source:'Bad input'})).status,400)
  // Source refresh recalculates before returning and preserves prior source history.
  await api('/accounts/'+accounts[0]+'/contract','POST',{revision:await accountRevision(accounts[0]),contract:{...contracts[0],lines:[{...contracts[0].lines[0],amountMinor:240000}],source:{...contracts[0].source,reference:'Confirmed amended order'}}},201)
  data=await api('/renewals');assert.equal(data.records.filter(r=>r.accountId===accounts[0]).length,1);assert.equal(data.records.find(r=>r.id===first.id).expectedArrMinor,240000);assert.equal(data.fields.records.find(r=>r.id===first.id).values.unit_arr,12000)
  const mcp=await evidenceClient(app,['account'])
  const uri='buoy://renewals/'+first.id
  assert.ok((await listedEvidence(mcp)).has(uri),'The account grant links confirmed-contract renewal evidence')
  const reviewed=await readEvidence(mcp,uri),native=await row(first.id)
  const version=(await api('/revenue')).versions.find(v=>v.id===native.sourceVersionId)
  assert.equal(reviewed.revision,native.revision)
  assert.equal(reviewed.expectedArrMinor,240000)
  assert.equal(reviewed.confirmedContract.id,version.id)
  assert.equal(reviewed.confirmedContract.revision,version.revision)
  assert.deepEqual(reviewed.confirmedContract.contract,version.contract)
  assert.equal(reviewed.sourceObservationUri,null)
  assert.equal(reviewed.reconciliationObservationUri,null)
  assert.ok(data.fields.history.some(h=>h.recordId===first.id&&h.key==='unit_arr'&&h.oldValue===6000&&h.newValue===12000&&h.actor&&h.source&&h.recordedAt))
  // Typed related-opportunity fields bind all conditions to the same record.
  const conditions=[{field:'records.renewal.custom.ratio',op:'gt',value:.5},{field:'records.renewal.custom.package',op:'eq',value:'Scale'},{field:'records.renewal.custom.amount.currency',op:'eq',value:'USD'},{field:'records.renewal.custom.amount.amountMinor',op:'gte',value:240000},{field:'records.renewal.custom.approved',op:'eq',value:1}]
  const segment=await api('/segments','POST',{name:'Reviewed renewal opportunities',mode:'dynamic',accountIds:[],rules:{match:'all',conditions},tier:null,stage:null,playbook:null},201)
  assert.deepEqual((await api('/segments/'+segment.id+'/report')).accounts.map(r=>r.accountId),[accounts[0]])
  assert.equal((await request('/segments','POST',{name:'Unsafe mixed money',mode:'dynamic',accountIds:[],rules:{match:'all',conditions:[conditions[3]]},tier:null,stage:null,playbook:null})).status,400)
  const prepare=async(r,outcome,resultArrMinor)=>api('/proposals','POST',{accountId:r.accountId,kind:'renewal',payload:{renewalId:r.id,outcome,resultArrMinor,reason:'customer-confirmed',evidence:'Signed customer outcome evidence'}},201)
  const pending=await prepare(await row(first.id),'churned',0)
  assert.equal((await request('/proposals/'+pending.id+'/approve','POST',{}, {cookie:member})).status,403)
  await edit(await row(first.id),{forecast:'commit'})
  assert.equal((await request('/proposals/'+pending.id+'/approve','POST',{})).status,409,'Pipeline edits invalidate prepared outcomes')
  for(const [i,outcome]of ['churned','renewed-with-contraction','renewed-with-expansion','renewed','deferred'].entries()){
   const current=await row(data.records[i].id),result=outcome==='churned'?0:outcome==='renewed-with-contraction'?current.expectedArrMinor-1000:outcome==='renewed-with-expansion'?current.expectedArrMinor+1000:current.expectedArrMinor
   const proposal=await prepare(current,outcome,result),beforeDecisions=(await api('/state')).decisions.length
   await api('/proposals/'+proposal.id+'/approve','POST',{});await api('/proposals/'+proposal.id+'/approve','POST',{})
   const saved=await row(current.id);assert.equal(saved.outcome,outcome);assert.equal(saved.resultArrMinor,result);assert.equal(saved.billingReconciliation,'pending-provider-sync');assert.equal((await api('/state')).decisions.length,beforeDecisions+1)
  }
  const linked=await row(data.records[7].id),task=await api('/proposals','POST',{accountId:linked.accountId,kind:'playbook',payload:{title:'Review renewal legal terms',dueDate:day(secondTerm.opens),type:'renewal',renewalId:linked.id}},201)
  await api('/proposals/'+task.id+'/approve','POST',{});assert.equal((await api('/tasks')).tasks.find(t=>t.proposalId===task.id).renewalId,linked.id)
  const page=await(await app.request('/app/renewals',{cookie})).text();assert.match(page,/Renewal board/);assert.match(page,/Renewal list/);assert.match(page,/renewed for less/);assert.match(page,/renewed for more/);for(const {quarter} of terms)assert.match(page,new RegExp(quarter))
  await api('/accounts/'+accounts[0],'DELETE',{confirmation:'Renewal customer 0'})
  assert.ok(!(await api('/renewals')).records.some(r=>r.accountId===accounts[0]),'Account erasure owns renewal and field history custody')
  console.log('RENEW-001 twelve confirmed periods, lead-time Cron, quarter board/list, all five approved outcomes, linked work and complete inherited field/segment carrier passed; native terms retain a pending provider reconciliation label.')
 }finally{await app.close()}
 await readinessJourney()
}

function stripeFixture(source){
 const seconds=s=>Date.parse(s+'T00:00:00Z')/1000
 return async request=>{
  const url=new URL(request.url);source.calls.push({method:request.method,path:url.pathname});assert.equal(request.method,'GET')
  if(source.fail)return Response.json({error:'Unavailable'},{status:503})
  const list=data=>Response.json({object:'list',data,has_more:false}),customer=url.searchParams.get('customer'),row=source.rows.find(r=>r.customer===customer)
  if(url.pathname.startsWith('/v1/customers/'))return Response.json({id:url.pathname.split('/').at(-1),object:'customer',livemode:false,created:seconds('2025-01-01')})
  if(url.pathname==='/v1/subscriptions')return list(row&&!row.omit?[{id:row.subscription,object:'subscription',livemode:false,customer,status:row.status,created:seconds(row.start),current_period_start:seconds(row.start),current_period_end:seconds(row.end),cancel_at_period_end:false,canceled_at:row.status==='canceled'?seconds('2026-10-01'):null,discounts:[]}]:[])
  if(url.pathname==='/v1/subscription_items'){
   const r=source.rows.find(r=>r.subscription===url.searchParams.get('subscription'));assert.ok(r)
   return list([{id:r.item,object:'subscription_item',subscription:r.subscription,quantity:1,price:{id:r.price,object:'price',livemode:false,billing_scheme:'per_unit',transform_quantity:null,tiers_mode:null,product:'synthetic-buoy-7400',currency:'usd',unit_amount_decimal:String(r.amount),recurring:{interval:'month',interval_count:1,usage_type:'licensed'}}}])
  }
  assert.ok(['/v1/customers','/v1/invoices','/v1/payment_intents','/v1/charges','/v1/credit_notes'].includes(url.pathname),url.pathname);return list([])
 }
}

// Twelve subscriptions at Stripe's network edge, real migrated Worker everywhere
// else. The same public journey supplies the native reconciliation screen proof.
export async function providerRenewalJourney({browser,evidence}={}){
 const {terms,hourMs,contractStart}=renewalCalendar(),[firstTerm,secondTerm]=terms
 const source={calls:[],fail:false,rows:Array.from({length:12},(_,i)=>({customer:'synthetic-buoy-'+(7000+i),subscription:'synthetic-buoy-'+(7100+i),price:'synthetic-buoy-'+(7200+i),item:'synthetic-buoy-'+(7300+i),amount:10000+i*100,status:'active',start:contractStart,end:terms[i<6?0:1].end}))}
 let clock=Date.now()
 const app=await startWorker({providerFetch:stripeFixture(source),clock:()=>clock}),api=async(path,method='GET',body)=>{const r=await app.request('/api/buoy'+path,{cookie:app.cookie,method,body});assert.ok(r.ok,await r.clone().text());return r.json()}
 try{
  const owner=(await api('/state')).operator.id,settings=(await api('/renewals')).settings
  await api('/renewals/settings','PUT',{revision:settings.revision,leadDays:30,stages:settings.stages})
  const connection=await api('/connections','POST',{name:'Reviewed subscription source',key:billingFixtureKey}),base='/billing/'+connection.id
  await api(base+'/settings','PUT',{staleDays:365});await api(base+'/webhook-secret','PUT',{secret:billingWebhookSecret})
  for(const [i,row]of source.rows.entries()){
   const a=await api('/accounts','POST',{id:'synthetic-buoy-'+(7500+i),name:'Provider renewal '+i,renewalDate:row.end,noticeDays:45,renewalEvidence:'Confirmed subscription notice terms',billing:null,support:null})
   await api('/accounts/'+a.id+'/owner','PUT',{ownerId:owner});row.accountId=a.id
   const preview=await api(base+'/bindings/preview','POST',{customerId:row.customer,accountId:a.id});await api(base+'/bindings','POST',{token:preview.token})
  }
  for(const row of source.rows){const run=await api(base+'/sync','POST',{});assert.equal(run.status,'succeeded',run.error)}
  assert.equal((await api('/renewals')).records.length,0)
  await app.scheduled('0 * * * *',firstTerm.opens-hourMs);assert.equal((await api('/renewals')).records.length,0)
  await app.scheduled('0 * * * *',firstTerm.opens);await app.scheduled('0 * * * *',firstTerm.opens+hourMs);assert.equal((await api('/renewals')).records.length,6)
  await app.scheduled('0 * * * *',secondTerm.opens);await app.scheduled('0 * * * *',secondTerm.opens+hourMs)
  const pipeline=await api('/renewals');assert.equal(pipeline.records.length,12);assert.equal(new Set(pipeline.records.map(r=>r.id)).size,12);assert.deepEqual(pipeline.quarters,terms.map(term=>term.quarter))
  for(const [i,row]of source.rows.entries()){
   const r=pipeline.records.find(r=>r.accountId===row.accountId);row.renewalId=r.id
   assert.equal(r.expectedArrMinor,row.amount*12);assert.equal(r.sourceSubscriptionId,row.subscription);assert.equal(r.ownerId,owner);assert.equal(r.noticeDeadline,terms[i<6?0:1].notice);assert.equal(r.sourceKind,'stripe-test')
  }
  let eventNumber=0
  const sync=async row=>{clock+=1000;const t=Math.floor(clock/1000),event={id:'synthetic-buoy-'+(7600+eventNumber++),object:'event',livemode:false,type:'customer.subscription.updated',created:t,data:{object:{id:row.subscription,object:'subscription',customer:row.customer}}},signature=`t=${t},v1=${createHmac('sha256',billingWebhookSecret).update(t+'.'+JSON.stringify(event)).digest('hex')}`;const response=await app.request('/api/buoy'+base+'/webhook',{method:'POST',body:event,headers:{'stripe-signature':signature}});assert.equal(response.status,200,await response.clone().text())}
  const mcp=await evidenceClient(app,['account','billing'])
  const templates=(await mcp('resources/templates/list')).result.resourceTemplates
  assert.deepEqual(templates.map(row=>row.uriTemplate),['buoy://observations/{id}','buoy://renewals/{id}'])
  const current=async row=>(await api('/renewals')).records.find(r=>r.id===row.renewalId)
  for(const [i,row]of source.rows.slice(0,2).entries()){
   const r=await current(row),outcome=i===0?'churned':'renewed-with-contraction',result=i===0?0:r.expectedArrMinor/2
   assert.equal(billingCheck(r).status,'unavailable')
   assert.match(billingCheck(r).message,/Confirm renewal terms to check it independently/)
   await api('/renewals/'+r.id,'PUT',{revision:r.revision,stage:'Decision',forecast:'at-risk',riskReasons:['Customer confirmed change'],ownerId:owner})
   const p=await api('/proposals','POST',{accountId:row.accountId,kind:'renewal',payload:{renewalId:r.id,outcome,resultArrMinor:result,reason:'customer-confirmed',evidence:'Signed subscription change'}})
   assert.equal((await current(row)).outcome,null,'Preparation is not approval')
   await api('/proposals/'+p.id+'/approve','POST',{});await api('/proposals/'+p.id+'/approve','POST',{})
   const pending=await current(row)
   assert.equal(pending.billingReconciliation,'pending-provider-sync')
   assert.equal(billingCheck(pending).status,'unavailable')
   const renewalUri='buoy://renewals/'+r.id
   assert.equal((await readEvidence(mcp,renewalUri)).reconciliationObservationUri,null,'A pending sync has no provider actual')
   await sync(row);const mismatch=await current(row);assert.equal(mismatch.billingReconciliation,'mismatch');assert.equal(mismatch.billingActual.arrMinor,r.expectedArrMinor);assert.equal(mismatch.billingActual.differenceMinor,r.expectedArrMinor-result)
   assert.equal(billingCheck(mismatch).status,'needs-attention')
   const links=await listedEvidence(mcp)
   assert.ok(links.has(renewalUri))
   const evidence=await readEvidence(mcp,renewalUri)
   assert.equal(evidence.revision,mismatch.revision)
   assert.equal(evidence.sourceVersionId,r.sourceVersionId)
   assert.equal(evidence.billingReconciliation,'mismatch')
   assert.equal(evidence.billingActual.differenceMinor,r.expectedArrMinor-result)
   assert.notEqual(evidence.sourceObservationUri,evidence.reconciliationObservationUri)
   const {history}=await api('/billing')
   for(const [uri,snapshotId] of [[evidence.sourceObservationUri,r.sourceVersionId],[evidence.reconciliationObservationUri,mismatch.billingActual.snapshotId]]){
    assert.ok(links.has(uri),'The list links the exact source and comparison observation')
    const native=history.find(row=>row.id===snapshotId)
    const observation=await readEvidence(mcp,uri)
    assert.equal(observation.id,snapshotId)
    assert.equal(observation.accountRevision,native.accountRevision)
    assert.equal(observation.sourceReference,native.sourceReference)
    assert.deepEqual(observation.document,native.document)
    assert.equal(observation.document.revenue[0].arr.roundedMinor,r.expectedArrMinor)
   }
   if(i===0){
    const restricted=await evidenceClient(app,['account'])
    const restrictedLinks=await listedEvidence(restricted)
    for(const uri of [renewalUri,evidence.sourceObservationUri,evidence.reconciliationObservationUri]){
     assert.ok(!restrictedLinks.has(uri))
     await assertUnavailableEvidence(restricted,uri)
    }
    const billingOnly=await evidenceClient(app,['billing'])
    const billingLinks=await listedEvidence(billingOnly)
    assert.deepEqual(billingLinks,new Set([...links].filter(uri=>uri.startsWith('buoy://observations/'))),'Billing-only credentials discover the same observations without renewal links')
    assert.equal((await readEvidence(billingOnly,evidence.sourceObservationUri)).id,r.sourceVersionId)
    assert.equal((await readEvidence(billingOnly,evidence.reconciliationObservationUri)).id,mismatch.billingActual.snapshotId)
    await assertUnavailableEvidence(billingOnly,renewalUri)
    const other=await startWorker({clock})
    try{
     const otherMcp=await evidenceClient(other,['account','billing'])
     assert.equal((await listedEvidence(otherMcp)).size,0)
     for(const uri of [renewalUri,evidence.sourceObservationUri,evidence.reconciliationObservationUri])await assertUnavailableEvidence(otherMcp,uri)
    }finally{await other.close()}
   }
   if(i===0)row.status='canceled';else row.amount/=2
   await sync(row);const matched=await current(row)
   assert.equal(matched.billingReconciliation,'matched');assert.equal(matched.billingActual.arrMinor,result);assert.equal(matched.billingActual.differenceMinor,0);assert.equal(matched.expectedArrMinor,r.expectedArrMinor);assert.equal(matched.sourceVersionId,r.sourceVersionId,'Approved source image remains frozen')
   const billing=(await api('/billing')).observations.find(o=>o.accountId===row.accountId)
   assert.equal(matched.billingActual.snapshotId,billing.id);assert.equal(matched.billingActual.arrMinor,billing.document.revenue[0].arr.roundedMinor)
   assert.equal(billingCheck(matched).status,'ready')
   assert.equal((await readEvidence(mcp,evidence.reconciliationObservationUri)).id,mismatch.billingActual.snapshotId,'A later sync leaves the earlier linked observation readable')
   assert.ok((await api('/renewals')).fields.history.some(h=>h.recordId===r.id&&h.key==='billing-reconciliation'&&h.newValue.billingReconciliation==='mismatch'),'Earlier mismatches remain in source history')
  }
  const first=source.rows[0]
  if(browser)for(const width of [1440,390]){
   const context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true})
   try{await context.addCookies(app.cookie.split('; ').map(pair=>{const[name,...rest]=pair.split('=');return{name,value:rest.join('='),url:app.origin}}));const page=await context.newPage();await page.goto(app.origin+'/app/renewals?renewal='+first.renewalId,{waitUntil:'networkidle'});assert.match(await page.locator('#renewal-record').innerText(),/Billing reconciliation: matched/);assert.match(await page.locator('#renewal-record').innerText(),/Provider actual ARR/);assert.match(await page.locator('#renewal-history').innerText(),/mismatch/);await scan(page,'RENEW-001 provider reconciliation '+width);await page.screenshot({path:join(evidence,'renewal-provider-'+width+'.png'),fullPage:true});await page.locator('#renewal-record').screenshot({path:join(evidence,'renewal-provider-record-'+width+'.png')});await page.setViewportSize({width:320,height:1000});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Provider renewal screen reflows to 320');assert.equal(await page.locator('button,a').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length&&/^[+−×↗]$/.test(n.textContent.trim())).length),0,'All actions on this screen have visible text; no icon-only control needs a tooltip')}finally{await context.close()}
  }
  const third=source.rows[2],thirdBefore=await current(third)
  await api('/renewals/'+third.renewalId+'/paperwork','PUT',{revision:thirdBefore.revision,item:'noticeDays',value:0,reference:'Reviewed subscription terms'})
  const confirmed=await current(third)
  third.amount+=25
  await sync(third)
  const synced=await current(third)
  assert.equal(synced.expectedArrMinor,third.amount*12)
  assert.equal(synced.noticeDeadline,third.end)
  assert.deepEqual(synced.paperwork,confirmed.paperwork)
  const forecastDoor='/renewals/forecast?period=quarter&start='+firstTerm.start
  const forecast=await api(forecastDoor+'&on='+secondTerm.start)
  assert.equal(forecast.records.find(r=>r.id===first.renewalId).actualNativeMinor,0);assert.equal(forecast.records.find(r=>r.id===source.rows[1].renewalId).actualNativeMinor,60600);assert.equal(forecast.accuracy,null);assert.match(forecast.gaps.join(' '),/actual coverage is incomplete/)
  const lastVerified=(await current(first)).billingActual
  first.omit=true
  await sync(first)
  const omitted=await current(first)
  assert.deepEqual(omitted.billingActual,lastVerified,'An omitted subscription preserves the last verified actual')
  assert.equal(billingCheck(omitted).status,'unavailable')
  assert.match(billingCheck(omitted).message,/latest Stripe snapshot does not verify this renewal/)
  assert.equal(billingCheck(omitted).evidence[1].href,'/app/billing#billing-history-record-'+lastVerified.snapshotId)
  const second=source.rows[1]
  await api(base+'/settings','PUT',{staleDays:1})
  clock+=2*86400000
  const stale=await current(second)
  assert.equal(stale.billingReconciliation,'matched','Staleness preserves recorded reconciliation')
  assert.equal(billingCheck(stale).status,'unavailable')
  assert.match(billingCheck(stale).message,/stale/)
  await api('/connections/'+connection.id,'DELETE',{})
  const disconnected=await api(forecastDoor);assert.ok(disconnected.gaps.some(g=>g.includes('Stripe source reconnect required')));assert.equal(disconnected.records.find(r=>r.id===source.rows[2].renewalId).forecastUsdMinor,null);assert.equal(disconnected.records.find(r=>r.id===first.renewalId).actualNativeMinor,0,'A reconnect gap does not rewrite an earlier verified actual')
  assert.ok(source.calls.every(c=>c.method==='GET'),'Renewal outcomes never mutate provider billing')
  const erasedUri='buoy://renewals/'+first.renewalId
  const erased=await readEvidence(mcp,erasedUri)
  await api('/accounts/'+first.accountId,'DELETE',{confirmation:'Provider renewal 0'});assert.ok(!(await api('/renewals')).records.some(r=>r.accountId===first.accountId));assert.ok(!JSON.stringify((await api('/renewals')).fields.history).includes(first.customer),'Erasure withdraws provider-renewal source history')
  const remaining=await listedEvidence(mcp)
  for(const uri of [erasedUri,erased.sourceObservationUri,erased.reconciliationObservationUri]){
   assert.ok(!remaining.has(uri),'Erasure withdraws evidence links')
   await assertUnavailableEvidence(mcp,uri)
  }
  console.log('RENEW-001 provider subscriptions: 12/two quarters, exact lead and notice dates, unique generation, stages, separate approved churn/contraction, mismatched then matched next-sync ARR, immutable prior sources, erasure and GET-only provider calls passed.')
  console.log('SURFACE-007 local MCP discovery, exact renewal and billing evidence read-back, variance and indistinguishable grant refusals passed.')
 }finally{await app.close()}
}

async function readinessJourney(){
 const subscription={customer:'synthetic-buoy-7800',subscription:'synthetic-buoy-7801',price:'synthetic-buoy-7802',item:'synthetic-buoy-7803',amount:10000,status:'active',start:'2026-04-01',end:'2027-03-31'}
 const source={calls:[],fail:false,rows:[subscription]}
 let time=Date.parse('2026-11-30T23:59:59Z')
 const app=await startWorker({providerFetch:stripeFixture(source),clock:()=>time})
 const api=async(path,method='GET',body,cookie=app.cookie)=>{
  const response=await app.request('/api/buoy'+path,{cookie,method,body})
  assert.ok(response.ok,await response.clone().text())
  return response.json()
 }
 try{
  const owner=(await api('/state')).operator.id
  const account=await api('/accounts','POST',{id:'synthetic-buoy-7804',name:'Renewal readiness customer',renewalDate:subscription.end,noticeDays:45,renewalEvidence:'Reviewed notice terms',billing:null,support:null})
  const other=await api('/accounts','POST',{id:'synthetic-buoy-7805',name:'Separate customer',renewalDate:subscription.end,noticeDays:150,renewalEvidence:'Separate notice terms',billing:null,support:null})
  const accountPath='/accounts/'+account.id
  const revision=async id=>(await api('/state')).accounts.find(a=>a.id===id).revision
  const role=async(id,personId,roles)=>api('/accounts/'+id+'/hierarchy','PUT',{
   revision:await revision(id),parentId:null,kind:'account',accountExecutiveId:null,executiveSponsorId:null,supportOwnerId:null,
   stakeholders:[{personId,roles}],source:'Reviewed stakeholder directory',
  })
  const champion=await api('/customer-people','POST',{kind:'contact',name:'Current champion',accountIds:[account.id],source:'Reviewed contacts'})
  const otherBuyer=await api('/customer-people','POST',{kind:'contact',name:'Separate economic buyer',accountIds:[other.id],source:'Reviewed contacts'})
  await role(account.id,champion.id,['champion'])
  await role(other.id,otherBuyer.id,['economic-buyer'])
  const plan=await api(accountPath+'/plans','POST',{
   accountRevision:await revision(account.id),name:'Renewal success plan',staffOwnerId:owner,customerOwnerId:champion.id,
   objectives:[{id:'customer-result',title:'Confirm the shipping time savings',kind:'customer-statement',dueOn:'2027-01-05'}],
  })
  const contract={currency:'USD',contractStart:subscription.start,contractEnd:subscription.end,
   lines:[{id:'synthetic-buoy-7806',product:'Workspace',quantity:1,amountMinor:144000,frequency:'annual',entitlements:'One workspace'}],
   source:{reference:'Confirmed contract',confirmedOn:'2026-11-30'},
  }
  await api(accountPath+'/contract','POST',{revision:await revision(account.id),contract})
  await api('/accounts/'+other.id+'/contract','POST',{revision:await revision(other.id),contract})
  const connection=await api('/connections','POST',{name:'Readiness Stripe source',key:billingFixtureKey}),base='/billing/'+connection.id
  const binding=await api(base+'/bindings/preview','POST',{customerId:subscription.customer,accountId:account.id})
  await api(base+'/bindings','POST',{token:binding.token})
  const sync=async()=>assert.equal((await api(base+'/sync','POST',{})).status,'succeeded')
  await sync()
  const early=await api('/renewals')
  assert.equal(early.settings.leadDays,120)
  assert.equal(early.records.length,0,'No default renewal before the 120-day window')
  time=Date.parse('2026-12-01T00:00:00Z')
  const renewal=async(sourceKind)=> (await api('/renewals')).records.find(r=>r.accountId===account.id&&r.sourceKind===sourceKind)
  const current=await renewal(),{readiness}=current
  assert.equal(readiness.opensOn,'2026-12-01')
  assert.equal(readiness.timeline[0].on,'2026-12-01')
  assert.ok(readiness.timeline.some(step=>step.on==='2027-02-14'&&step.title.includes('notice deadline')))
  assert.equal(readiness.timeline.at(-1).on,subscription.end)
  const separate=(await api('/renewals')).records.find(r=>r.accountId===other.id)
  assert.ok(separate.noticeDeadline<separate.readiness.opensOn)
  assert.equal(separate.readiness.timeline[0].on,separate.readiness.opensOn)
  assert.ok(separate.readiness.timeline.some(step=>step.on===separate.readiness.opensOn&&step.title.includes(separate.noticeDeadline)))
  const check=(state,key)=>state.checklist.find(item=>item.key===key)
  const goalKey='success-goal:'+plan.id+':customer-result'
  const buyer=check(readiness,'economic-buyer'),goal=check(readiness,goalKey),mismatch=check(readiness,'billing-arr')
  assert.equal(buyer.status,'needs-attention')
  assert.match(buyer.message,/No economic buyer contact/)
  assert.equal(buyer.evidence[0].href,'/app'+accountPath+'#account-stakeholders')
  assert.equal(check(readiness,'champion').status,'ready')
  assert.equal(goal.status,'needs-attention')
  assert.match(goal.message,/Awaiting customer confirmation/)
  assert.equal(goal.evidence[0].href,'/app'+accountPath+'#success-plan-'+plan.id)
  assert.equal(mismatch.status,'needs-attention')
  assert.equal(mismatch.amounts.actualMinor,120000)
  assert.equal(mismatch.amounts.expectedMinor,144000)
  const provider=await renewal('stripe-test')
  assert.deepEqual(billingCheck(provider).amounts,mismatch.amounts)
  assert.equal(billingCheck(provider).status,'needs-attention','The Stripe-derived opportunity also checks the independent terms')
  assert.equal(billingCheck(provider).evidence[1].href,'/app/renewals?renewal='+current.id+'#renewal-record')
  const page=async()=> (await app.request('/app/renewals?renewal='+current.id,{cookie:app.cookie})).text()
  const html=await page()
  assert.match(html,/Renewal readiness checklist/)
  assert.match(html,/Draft customer timeline/)
  for(const item of [buyer,goal,mismatch]){
   assert.ok(html.includes(item.message))
   assert.ok(html.includes('href="'+item.evidence[0].href+'"'))
  }
  assert.doesNotMatch(html,/Separate economic buyer/)
  const billingPage=await(await app.request('/app/billing',{cookie:app.cookie})).text()
  assert.ok(billingPage.includes('id="'+mismatch.evidence[0].href.split('#')[1]+'"'),'The mismatch links to its retained evidence')
  await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email:'readiness-member@example.test',displayName:'Readiness CSM',role:'member'}})
  const member=await app.signIn('readiness-member@example.test')
  assert.ok((await api('/renewals','GET',undefined,member)).records.every(r=>r.readiness===undefined))

  subscription.amount=12000
  time+=60_000
  await sync()
  const matched=(await renewal()).readiness,match=check(matched,'billing-arr')
  assert.equal(match.status,'ready')
  assert.equal(match.amounts.actualMinor,144000)
  assert.equal(await renewal('stripe-test'),undefined,'Now that the sums agree, the subscription and the terms are one renewal')
  assert.match((await renewal()).basis,/One agreement with Stripe subscription/)
  assert.ok(match.amounts.observedAt>mismatch.amounts.observedAt)
  assert.notEqual(match.evidence[0].href,mismatch.evidence[0].href)
  assert.deepEqual(matched.checklist.filter(item=>item.key!=='billing-arr'),readiness.checklist.filter(item=>item.key!=='billing-arr'))
  assert.deepEqual(matched.timeline,readiness.timeline)
  assert.match(await page(),/Stripe ARR matches expected ARR/)
  assert.doesNotMatch(await page(),/Stripe ARR mismatch/)
  // Half a year of notice ends long before the lead time. The renewal opens a month ahead of that day, and not sooner.
  for(const [id,contractEnd] of [['far-soon','2027-06-29'],['far-later','2027-07-15']]){
   await api('/accounts','POST',{id,name:'Customer '+id,renewalDate:contractEnd,noticeDays:183,renewalEvidence:'Signed order',billing:null,support:null})
   await api('/accounts/'+id+'/contract','POST',{revision:await revision(id),contract:{...contract,contractEnd}})
  }
  const far=(await api('/renewals')).records.filter(r=>r.accountId.startsWith('far-'))
  assert.deepEqual(far.map(r=>[r.accountId,r.noticeDeadline]),[['far-soon','2026-12-28']])
  const saved={revision:early.settings.revision,leadDays:90,stages:early.settings.stages}
  await api('/renewals/settings','PUT',saved)
  assert.equal((await api('/renewals')).settings.leadDays,90,'An explicitly saved legacy lead time takes precedence over the new default')
  console.log('AGENT-003 renewal readiness: 120-day start, account-scoped citations, draft timeline and independent Stripe mismatch clearance passed.')
 }finally{await app.close()}
}
