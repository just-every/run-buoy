import assert from 'node:assert/strict'
import {readdir,readFile,realpath,rm} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {join,resolve} from 'node:path'
import {pairedWorker} from './cohort-journey.mjs'
import {billingFixtureKey} from './billing-fixture.mjs'

const customer='private_customer',seconds=day=>Date.parse(day)/1000
function stripe(day){
 const august=day>='2026-08-01',october=day>='2026-10-01',november=day>='2026-11-01'
 const base={customer,livemode:false},created=seconds('2026-08-01')
 const invoices=[],payment_intents=[],subscriptions=[],charges=[],refunds=[]
 for(const [currency,amount] of [['usd',12000],['eur',4700]]){
  const subscription='private_sub_'+currency,paid=currency==='eur'||october
  subscriptions.push({...base,id:subscription,object:'subscription',created:seconds('2025-08-01'),status:'active',cancel_at_period_end:false,current_period_start:august?created:seconds('2025-08-01'),current_period_end:august?seconds('2027-08-01'):created})
  if(!august)continue
  const payment_intent='private_intent_'+currency,invoice='private_invoice_'+currency
  invoices.push({...base,id:invoice,object:'invoice',created,currency,subscription,payment_intent,billing_reason:'subscription_cycle',status:paid?'paid':'open',
   status_transitions:{paid_at:paid?seconds(currency==='eur'?'2026-08-02':'2026-10-01'):null},attempted:true,attempt_count:1,amount_due:amount,amount_paid:paid?amount:0,amount_remaining:paid?0:amount})
  payment_intents.push({...base,id:payment_intent,object:'payment_intent',invoice,created,currency,amount,amount_received:paid?amount:0,status:paid?'succeeded':'requires_payment_method',last_payment_error:paid?null:{code:'card_declined'},latest_charge:'private_charge_'+currency})
 }
 if(august){
  invoices.push({...invoices[0],id:'unpaid',payment_intent:'retry',status:'open',status_transitions:{},amount_due:6500,amount_paid:0,amount_remaining:6500})
  payment_intents.push({...payment_intents[0],id:'retry',invoice:'unpaid',status:'requires_payment_method',last_payment_error:{code:'card_declined'},amount:6500,amount_received:0,latest_charge:null})
 }
 if(day==='2026-09-30'){
  for(const id of ['undated','processing','missing']){
   invoices.push({...invoices[0],id,payment_intent:id})
   payment_intents.push({...payment_intents[0],id,invoice:id,latest_charge:null})
  }
  // Attempt count alone cannot prove an error.
  invoices.push({...invoices[0],id:'no_error',payment_intent:null})
 }
 if(october){
  invoices.push({...invoices[0],id:'ambiguous',payment_intent:'processing',status:'open',amount_paid:0,amount_remaining:12000,status_transitions:{},billing_reason:'manual'})
  // Exclude new sales, missing settlement dates and unfinished payments.
  for(const [id,billing_reason] of [['sale','subscription_create'],['undated','subscription_cycle'],['processing','subscription_cycle']]){
   invoices.push({...invoices[0],id,payment_intent:id,billing_reason,...(id==='undated'?{status_transitions:{}}:{})})
   payment_intents.push({...payment_intents[0],id,invoice:id,latest_charge:null,...(id==='processing'?{status:'processing'}:{})})
  }
  charges.push({...base,id:'private_charge_usd',object:'charge',payment_intent:payment_intents[0].id})
 }
 if(november)for(const status of ['succeeded','pending','failed'])refunds.push({object:'refund',id:'private_refund_'+status,charge:charges[0].id,created:seconds('2026-11-01'),currency:'usd',amount:3000,status})
 if(november){
  refunds.push({...refunds[0],id:'wrong_currency',currency:'eur'})
  // An earlier charge on the same intent cannot reverse its successful charge.
  charges.push({...charges[0],id:'private_earlier_charge'})
  refunds.push({...refunds[0],id:'wrong_charge',charge:charges[1].id})
 }
 return {subscriptions,invoices,payment_intents,charges,refunds,credit_notes:[]}
}

const query=(from='2026-08-01',to='2026-12-01')=>({command:'renewals.list',input:{cohort:{metric:'renewal_cash',from,to}}})
const recovery={name:'buoy.renewals.list',arguments:{cohort:{metric:'renewal_recovery',from:'2026-08-01',to:'2026-09-01'}}}
function call(...dates){
 const name='buoy.renewals.list'
 return {headers:{'MCP-Protocol-Version':'2025-11-25','Mcp-Method':'tools/call','Mcp-Name':name},
  body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:query(...dates).input}}}
}
// Start a fresh emitted Worker over the same migrated D1 without bootstrapping
// another owner. Only the agent read is needed, with outbound traffic refused.
async function restarted(directory,origin,token,trust,signed,expected){
 const {Miniflare,convertV4MiniflareOptions}=createRequire(await realpath('node_modules/wrangler/package.json'))('miniflare')
 const config=JSON.parse(await readFile('dist/server/wrangler.json','utf8')),db=config.d1_databases.find(d=>d.binding==='DB')
 const mf=new Miniflare({...convertV4MiniflareOptions({
  host:'127.0.0.1',port:Number(new URL(origin).port),https:true,modulesRoot:resolve('dist/server'),compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
  modules:[config.main,...(await readdir('dist/server/assets')).filter(f=>f.endsWith('.js')).map(f=>'assets/'+f)].map(file=>({type:'ESModule',path:resolve('dist/server',file)})),
  d1Databases:{DB:db.preview_database_id??db.database_id??db.binding},bindings:{...trust,AUTH_ORIGIN:origin,OWNER_EMAIL:'owner@example.test',MAIL_PROVIDER:'none',SESSION_SECRET:crypto.randomUUID()},
  outboundService:()=>assert.fail('Unexpected outbound call after restart'),
 }),resourcePersistencePath:join(directory,'state')})
 try{
  const response=await mf.dispatchFetch(origin+'/api/buoy/commands',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(query())})
  const body=await response.json()
  assert.equal(response.status,200,body.code)
  const {headers,body:request}=call()
  const mcp=await mf.dispatchFetch(origin+'/mcp',{method:'POST',headers:{...headers,origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(request)})
  assert.deepEqual((await mcp.json()).result.structuredContent.cohort.native,body.cohort.native)
  const resumed=await mf.dispatchFetch(origin+'/mcp',{method:'POST',headers:{...headers,origin,authorization:'Bearer '+signed,'content-type':'application/json'},body:JSON.stringify({...request,params:recovery})})
  assert.deepEqual((await resumed.json()).result.structuredContent.cohort.failures,expected)
  return body.cohort
 }finally{await mf.dispose()}
}

export async function renewalCashJourney(){
 let day='2026-07-31',reads=0,conflict=false
 const providerFetch=async request=>{
  const url=new URL(request.url);reads++
  assert.equal(url.origin,'https://api.stripe.com');assert.equal(request.method,'GET')
  if(url.pathname==='/v1/customers/'+customer)return Response.json({id:customer,object:'customer',livemode:false,created:seconds('2025-08-01')})
  const subscription=url.searchParams.get('subscription'),currency=subscription?.slice(-3)
  const data=subscription?[{object:'subscription_item',id:'private_item_'+currency,subscription,quantity:1,price:{id:'private_price_'+currency,object:'price',livemode:false,product:'private_product',currency,billing_scheme:'per_unit',unit_amount:currency==='usd'?12000:4700,recurring:{interval:'year',interval_count:1,usage_type:'licensed'}}}]:stripe(day)[url.pathname.slice(4)]
  assert.ok(data,url.pathname)
  if(url.pathname==='/v1/refunds'){
   const matches=data.filter(r=>r.charge===url.searchParams.get('charge'))
   if(conflict&&matches.length)matches[0].payment_intent='another_intent'
   return Response.json({object:'list',has_more:false,data:matches})
  }
  return Response.json({object:'list',has_more:false,data})
 }
 let app,directory
 try{
  app=await pairedWorker({mailSink:true,keepPersistence:true,clock:()=>day?Date.parse(day+'T12:00:00Z'):Date.now(),providerFetch})
  directory=app.directory
  let cookie=app.cookie
  const api=async(path,method='GET',body)=>{
   const r=await app.request('/api/buoy'+path,{cookie,method,body})
   assert.ok(r.ok,path+' HTTP '+r.status)
   return r.json()
  }
  const grant=async dataClasses=>(await api('/agent-tokens','POST',{label:'Cash reader',scopes:['renewals.list'],dataClasses,expiresDays:365})).token
  const token=await grant(['account','billing'])
  const command=(token,body)=>app.request('/api/buoy/commands',{method:'POST',token,body})
  const cash=async(...dates)=>{
   const before=reads
   const r=await app.request('/mcp',{method:'POST',token,...call(...dates)})
   assert.equal(r.status,200);assert.equal(reads,before)
   const {result}=await r.json()
   assert.equal(result.isError,false,result._meta?.['com.runeditrun/error']?.code);assert.equal(result.content.length,1)
   assert.deepEqual(Object.keys(result.structuredContent),['cohort'])
   assert.doesNotMatch(JSON.stringify([result.content,result.structuredContent]),/private_|accountId|invoiceId|subscriptionId|customerId|bindingId|sourceReference|document|credential|token/)
   return result.structuredContent.cohort
  }
  const rpc=async(token,method,params,status=200)=>{
   const before=reads
   const response=await app.request('/mcp',{method:'POST',token,headers:{'MCP-Protocol-Version':'2025-11-25','Mcp-Method':method,'Mcp-Name':params.name??params.uri},body:{jsonrpc:'2.0',id:1,method,params}})
   assert.equal(response.status,status);assert.equal(reads,before)
   return response.json()
  }
  const account=id=>api('/accounts','POST',{id,name:'private_'+id,renewalDate:'2026-08-01',noticeDays:7,renewalEvidence:'private_terms',billing:null,support:null})
  const {id,revision}=await account('contract')
  await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'USD',contractStart:'2025-08-01',contractEnd:'2026-08-01',lines:[{product:'Seats',quantity:1,amountMinor:99000,frequency:'annual',entitlements:'One'}],source:{reference:'private_signature',confirmedOn:'2025-08-01'}}})
  const noSource=(await rpc(await app.signed('renewals.list'),'tools/call',recovery)).result.structuredContent.cohort
  assert.equal(noSource.coverage,'no_source');assert.deepEqual(noSource.failures,[])
  const empty=await cash()
  assert.equal(empty.coverage,'no_source');assert.deepEqual(empty.native,[])
  const accountId=(await account('payer')).id
  const connection=await api('/connections','POST',{name:'private_source',key:billingFixtureKey}),base='/billing/'+connection.id
  const preview=await api(base+'/bindings/preview','POST',{customerId:customer,accountId})
  await api(base+'/bindings','POST',{token:preview.token})
  const sync=async()=>assert.equal((await api(base+'/sync','POST',{})).status,'succeeded')
  await sync()
  const usd=async(from,to)=>(await cash(from,to)).native.find(r=>r.currency==='USD')
  for(const [end,collected,refunded] of [['2026-08-31',0,0],['2026-09-30',0,0],['2026-10-31',12000,0],['2026-11-30',12000,3000]]){
   day=end;await app.refresh();cookie=await app.signIn('owner@example.test')
   await sync();await sync()
   const observed=(await rpc(await app.signed('renewals.list'),'tools/call',recovery)).result.structuredContent.cohort.failures
   assert.equal(observed.length,2)
   const first=observed.find(f=>f.invoiceId==='private_invoice_usd')
   assert.deepEqual([first.status,first.collectedMinor,first.refundedMinor],collected?['collected',collected,refunded]:['open',null,null])
   if(end==='2026-08-31'){
    const {document}=(await api('/billing')).observations.find(row=>row.accountId===accountId)
    assert.ok(document.risks.some(r=>r.kind==='failed-payment'&&r.currency==='USD'&&r.amountMinor===12000))
   }
   const report=await api('/revenue/retention?period=month&end='+end),row=report.rows.find(r=>r.accountId===accountId&&r.currency==='USD')
   assert.deepEqual([row.startMinor,row.endMinor,row.movement],[12000,12000,'unchanged'])
   const money=await usd()
   assert.deepEqual([money.collectedMinor,money.refundedMinor,money.netMinor],[collected,refunded,collected-refunded])
  }
  const signed=await app.signed('renewals.list')
  const recover=async(params=recovery)=>{
   const {result}=await rpc(signed,'tools/call',params)
   assert.equal(result?.isError,false,result?._meta?.['com.runeditrun/error']?.code)
   assert.equal(result.structuredContent.cohort.coverage,'partial')
   return result
  }
  const signedCash=await rpc(signed,'tools/call',{name:recovery.name,arguments:query('2026-08-01','2026-09-01').input})
  assert.deepEqual(signedCash.result.structuredContent.cohort.native.map(r=>[r.currency,r.netMinor]),[['EUR',4700],['USD',0]])
  const result=await recover()
  const {failures}=result.structuredContent.cohort
  assert.equal(failures.length,2)
  const collected=failures.find(f=>f.invoiceId==='private_invoice_usd'),open=failures.find(f=>f.invoiceId==='unpaid')
  assert.deepEqual([collected.status,collected.failedMinor,collected.currency,collected.collectedMinor,collected.refundedMinor,collected.netMinor],['collected',12000,'USD',12000,3000,9000])
  assert.equal(collected.firstObservedAt,'2026-08-31T12:00:00.000Z')
  assert.equal(collected.paidAt,'2026-10-01T00:00:00.000Z')
  assert.deepEqual([open.status,open.failedMinor,open.paidAt,open.collectedMinor,open.paymentUri],['open',6500,null,null,null])
  assert.equal(collected.refunds.length,1)
  const [refund]=collected.refunds
  assert.deepEqual([refund.refundId,refund.at,refund.minor],['private_refund_succeeded','2026-11-01T00:00:00.000Z',3000])
  const links=result.content.filter(c=>c.type==='resource_link').map(c=>c.uri)
  assert.equal(new Set(links).size,links.length)
  assert.deepEqual(new Set(links),new Set([collected.failureUri,collected.latestUri,collected.paymentUri,refund.observationUri]))
  const evidence=async uri=>{
   assert.ok(links.includes(uri))
   const {result}=await rpc(signed,'resources/read',{uri})
   const [content]=result.contents
   assert.equal(content._meta['com.runeditrun/untrusted'],true)
   const record=JSON.parse(content.text)
   assert.equal(record.accountId,accountId)
   return record.document
  }
  for(const f of failures){
   const source=await evidence(f.failureUri)
   assert.ok(source.payments.some(p=>p.id===f.paymentIntentId&&p.invoiceId===f.invoiceId&&p.failed))
  }
  assert.ok((await evidence(collected.paymentUri)).payments.some(p=>p.id===collected.paymentIntentId&&p.amountReceivedMinor===12000))
  assert.ok((await evidence(refund.observationUri)).refunds.some(r=>r.id===refund.refundId&&r.amountMinor===3000))
  assert.ok((await evidence(open.latestUri)).invoices.some(i=>i.id===open.invoiceId&&i.status==='open'))
  const september=await recover({...recovery,arguments:{cohort:{metric:'renewal_recovery',from:'2026-09-01',to:'2026-10-01'}}})
  const unknown=september.structuredContent.cohort.failures
  assert.deepEqual(unknown.map(f=>f.invoiceId).sort(),['missing','processing','undated'])
  assert.ok(unknown.every(f=>f.status==='unknown'&&f.netMinor===null&&f.paymentUri===null))
  const wrongScope=await rpc(await app.signed('workspace.snapshot'),'tools/call',recovery,403)
  assert.equal(wrongScope.error?.data.code??wrongScope.result?._meta?.['com.runeditrun/error']?.code,'insufficient_scope')
  assert.doesNotMatch(JSON.stringify(wrongScope),/private_|failureUri|failedMinor/)
  assert.deepEqual((await rpc(token,'tools/call',recovery)).result.structuredContent.cohort.failures,failures)
  const summary=await cash()
  assert.equal(summary.coverage,'partial');assert.equal(summary.missingAccounts,1);assert.equal(summary.unverified,4);assert.equal(summary.reducedAccounts,0)
  assert.deepEqual(summary.native,[
   {currency:'EUR',payments:1,refunds:0,collectedMinor:4700,refundedMinor:0,netMinor:4700},
   {currency:'USD',payments:1,refunds:1,collectedMinor:12000,refundedMinor:3000,netMinor:9000},
  ])
  for(const [from,to,net] of [['2026-08-01','2026-09-01',0],['2026-10-01','2026-11-01',12000],['2026-11-01','2026-12-01',-3000]])assert.equal((await usd(from,to)).netMinor,net)
  assert.equal((await usd('2026-10-01','2026-10-02')).netMinor,12000)
  assert.equal((await usd('2026-11-01','2026-11-02')).netMinor,-3000)
  const narrow=await grant(['account'])
  for(const reader of [narrow,await grant(['billing'])]){
   const denied=await rpc(reader,'tools/call',recovery)
   assert.equal(denied.result._meta['com.runeditrun/error'].code,'native_authority_refused')
   assert.doesNotMatch(JSON.stringify(denied),/private_|failureUri|failedMinor/)
  }
  assert.equal((await rpc(narrow,'resources/read',{uri:open.failureUri})).error.data.code,'resource_unavailable')
  const blocked=await (await app.request('/mcp',{method:'POST',token:narrow,...call()})).json()
  assert.equal(blocked.result._meta['com.runeditrun/error'].code,'native_authority_refused')
  assert.doesNotMatch(JSON.stringify(blocked),/collectedMinor|refundedMinor|netMinor|private_/)
  const denied=await command(narrow,query())
  const refusal=await denied.json()
  assert.equal(denied.status,403);assert.equal(refusal.code,'native_authority_refused')
  assert.doesNotMatch(JSON.stringify(refusal),/collectedMinor|refundedMinor|netMinor|private_/)
  const pipeline=(await api('/renewals')).records
  assert.ok(pipeline.some(r=>r.accountId===accountId&&r.renewalDate==='2026-08-01'&&r.currency==='USD'&&r.expectedArrMinor===12000))
  assert.ok(pipeline.every(row=>!row.outcome))
  conflict=true
  const failed=await api(base+'/sync','POST',{})
  assert.equal(failed.status,'failed');assert.match(failed.error,/refund payment attribution/)
  const impaired=await cash()
  assert.equal(impaired.reducedAccounts,1);assert.deepEqual(impaired.native,summary.native)
  // Match the restart's wall clock so a fixed historical grant never expires in CI.
  day=null;await app.refresh();cookie=await app.signIn('owner@example.test')
  const reader=await grant(['account','billing'])
  const current=await app.signed('renewals.list')
  const expected=(await rpc(current,'tools/call',recovery)).result.structuredContent.cohort.failures
  assert.deepEqual(expected,failures.map(f=>({...f,reduced:true})))
  const {origin,trust}=app
  await app.close();app=null
  assert.deepEqual((await restarted(directory,origin,reader,trust,current,expected)).native,summary.native)
 }finally{await app?.close();if(directory)await rm(directory,{recursive:true,force:true})}
}
