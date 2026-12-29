import assert from 'node:assert/strict'
import {csvRows} from '../src/buoy/migrate/csv.ts'
import {pairedWorker} from './cohort-journey.mjs'
import {compare,scope,staff} from './forecast-lab.mjs'
import {read} from './pipeline-lab.mjs'
import {content,fixture,managerBook,report,window} from './retention-fixture.mjs'

const end='2053-12-31',month={period:'month',start:window.from}
const usd=fields=>fields.find(r=>r.currency==='USD')
const amounts=r=>[r.comparable,r.resolvedDueArrMinor,r.resultArrMinor,r.retainedArrMinor,r.expansionArrMinor,r.contractionArrMinor,r.lostArrMinor]

// Two corrections cancel in the net change. Check both sides, membership
// and gross movements through the manager's two reads and the owner's files.
export async function contractComparisonJourney(){
 let time=Date.parse('2053-12-29T12:00:00Z')
 const app=await pairedWorker({clock:()=>time,mailSink:true}),{api}=app
 try{
  const {assign,signed,rep,session}=await managerBook(app)
  await assign('cs-manager','full',{kind:'team'})
  const {account,term,close}=fixture(api)
  const book=[
   ['oak',120000,'renewed-with-expansion',150000,'USD'],['fir',30000,'churned',0,'USD'],
   ['elm',80000,'renewed-with-contraction',65000,'USD'],['ash',42000,'renewed',42000,'EUR'],
  ]
  await api('/revenue/rates','POST',{revision:null,table:{name:'Lab budget',mode:'corporate',rates:[
   {currency:'EUR',from:'2053-01-01',to:end,usdPerUnit:'1.2',source:'Lab budget'},
  ]}})
  for(const [id,before,,,currency] of book){
   await account(id,end,rep)
   await term(id,end,before,{currency})
  }
  await account('outside',end)
  await term('outside',end,887766,{currency:'CAD'})
  const lead=(await api('/renewals')).records.find(r=>r.accountId==='oak')
  await api('/renewals/'+lead.id,'PUT',{revision:lead.revision,stage:'Negotiation',forecast:'at-risk',ownerId:rep,riskReasons:['Budget review']})
  await api('/renewals/forecast/snapshots','POST',{})
  const baseline=(await staff(app,month,session)).baseline
  for(const [id,,outcome,after] of book)await close(id,end,outcome,after)
  time=Date.parse('2054-01-01T10:00:00Z')
  await app.refresh()
  const retained=await signed(),projected=await signed(scope)
  const forecast=()=>compare(app,projected,month,session)
  const before=await forecast()
  assert.equal(before.comparison,'comparable')
  assert.deepEqual(before.accuracy,{errorUsdMinor:-15000,absoluteErrorUsdMinor:15000})
  assert.deepEqual(amounts(usd(before.summary.currencies).confirmed),[3,230000,215000,185000,30000,15000,30000])
  // A third paper restates the same yearly rate as monthly line totals.
  const oak=await term('oak',end,125000,{confirmedOn:'2053-12-11'})
  const fir=await term('fir',end,30000,{currency:'EUR',confirmedOn:'2053-12-11'})
  await term('ash',end,3500,{currency:'EUR',frequency:'monthly',confirmedOn:'2053-12-11'})
  const saved=await api('/state'),calls=app.outbound.length
  const due=content(await report(app,retained)),after=await forecast(),current=await staff(app,month,session)
  assert.equal(due.coverage,'partial')
  assert.deepEqual(due.native.map(r=>[r.currency,...amounts(r)]),[
   ['EUR',1,42000,42000,42000,0,0,0],['USD',1,80000,65000,65000,0,15000,0],
  ])
  assert.deepEqual(after.summary.currencies.map(r=>[r.currency,...amounts(r.confirmed)]),due.native.map(r=>[r.currency,...amounts(r)]))
  assert.deepEqual(after.summary.currencies.map(r=>[r.confirmed.contracts,r.confirmed.unresolvedSources,r.actualCount,r.actualMinor]),[[1,0,1,42000],[3,2,1,null]])
  assert.deepEqual([after.comparison,after.accuracy,after.summary.gaps],['incomplete_actuals',null,['missing_actual']])
  assert.deepEqual([after.summary.count,after.summary.actualCount,after.summary.actualUsdMinor,after.summary.expectedUsdMinor,after.summary.worstUsdMinor],[4,2,null,null,null])
  assert.deepEqual(after.retained,before.retained)
  assert.deepEqual(current.baseline,baseline)
  assert.doesNotMatch(JSON.stringify(current),/outside|887766/)
  for(const [id,correction,approved] of [['oak',oak,150000],['fir',fir,0]]){
   const row=due.rows.find(r=>r.accountId===id),r=current.records.find(r=>r.accountId===id)
   assert.deepEqual([row.bucket,row.gaps,row.dueArrMinor,row.resultArrMinor],['unresolved',['conflicting_source'],null,null])
   assert.deepEqual([r.id,r.sourceVersionId,r.approvedArrMinor,row.approvedArrMinor],[row.renewalId,row.source.id,approved,approved])
   assert.equal(row.conflictingSource.id,correction.versionId)
   assert.match(r.approvedSource,/Private evidence/)
   assert.deepEqual(r.sourceIssue,{gap:'conflicting_source',original:row.source,latest:row.conflictingSource})
   assert.deepEqual([r.actualSource,r.actualNativeMinor,r.actualUsdMinor,r.forecastUsdMinor,r.termMinor,r.canOverride],[null,null,null,null,null,false])
   const movement=current.movements.find(m=>m.renewalId===r.id)
   assert.deepEqual([movement.currentOutcome,movement.deltaUsdMinor],[null,null])
  }
  const decisions=content(await app.call('buoy.renewals.list',{cohort:{...window,metric:'decisions'}})).cohort
  assert.equal(decisions.coverage,'partial')
  for(const {currency,confirmed} of after.summary.currencies)
   assert.deepEqual(decisions.native.find(r=>r.currency===currency).confirmed,confirmed)
  assert.deepEqual(decisions.rows.filter(r=>r.sourceGap).map(r=>[r.accountId,r.beforeArrMinor,r.afterArrMinor,r.saved]).sort(),[
   ['fir',30000,0,false],['oak',120000,150000,false],
  ])
  const {renewed,grown,reduced,lost,saved:rescued}=usd(decisions.native)
  assert.deepEqual([renewed.terms,renewed.arrMinor,grown.terms,reduced.arrMinor,lost.terms,rescued.terms],[1,65000,0,15000,0,0])
  const original=due.rows.find(r=>r.accountId==='oak')
  const approval=decisions.rows.find(r=>r.renewalId===original.renewalId)
  assert.deepEqual(approval.recordedRisks,['Budget review'])
  const evidence=await read(app,await app.signed('renewals.list'),approval.uri)
  const inspected=content(await app.call('buoy.account.inspect',{accountId:'oak'})).renewals[0]
  assert.equal(evidence.confirmedContract.id,original.source.id)
  assert.deepEqual([evidence.expectedArrMinor,evidence.resultArrMinor,evidence.outcome],[120000,150000,'renewed-with-expansion'])
  for(const item of [evidence,inspected]){
   assert.equal(item.id,original.renewalId)
   assert.equal(item.revision,original.revision)
   assert.equal(item.sourceIssue.latest.id,oak.versionId)
   assert.equal(item.suggestOfferHref,undefined)
  }
  const work=content(await app.call('buoy.renewals.list',{cohort:{...window,metric:'worklist'}})).cohort
  assert.ok(!work.rows.some(r=>['oak','fir'].includes(r.accountId)),'A price question cannot reopen a final decision')
  const page=async (path,cookie=app.cookie)=>{
   const response=await app.request(path,{cookie})
   assert.equal(response.status,200)
   return response.text()
  }
  for(const user of [session,app.cookie]){
   const portfolio=await page('/app/revenue?period=month&end='+end,user)
   assert.match(portfolio,/href="\/app\/forecast\?period=month&amp;start=2053-12-01">Compare renewals due this month/)
   if(user===session)assert.doesNotMatch(portfolio,/Lab outside|887766/)
  }
  const board=await page('/app/renewals?renewal='+original.renewalId)
  assert.match(board,/Yearly change unresolved/)
  assert.match(board,/\/app\/accounts\/oak#contract-history/)
  assert.doesNotMatch(board,/Prepare a renewal outcome|Save offer decision/)
  const history=await page('/app/accounts/oak')
  assert.match(history,/id="contract-history"/)
  assert.ok(history.includes(original.source.id)&&history.includes(oak.versionId))
  const response=await app.request('/api/buoy/company-files/renewals.csv',{cookie:app.cookie})
  assert.equal(response.status,200)
  const [headers,...rows]=csvRows(await response.text())
  const file=id=>Object.fromEntries(headers.map((h,i)=>[h,rows.find(row=>row[0]===id)[i]]))
  for(const id of ['oak','fir']){
   const row=file(id)
   assert.deepEqual([row['Amount a year before'],row['Amount a year after']],['',''])
   assert.match(row['Open question'],/Conflicting contract rates/)
   assert.ok(row['Open question'].includes((id==='oak'?oak:fir).versionId))
   assert.ok(row.Evidence.includes('Private evidence'))
  }
  assert.equal(file('elm')['Amount a year after'],'650.00')
  assert.deepEqual((await api('/state')).decisions,saved.decisions)
  assert.equal(app.outbound.length,calls)
  const draft=await api('/reviews','POST',{accountId:'oak',name:'Lab review',kind:'QBR',start:window.from,end})
  const review=async()=>(await api('/reviews?id='+draft.id)).selected.document
  const captured=await review(),facts=captured.slides.flatMap(s=>s.facts)
  assert.ok(facts.some(f=>f.label.endsWith('expected ARR at approval')&&Number(f.value)===120000))
  assert.ok(facts.some(f=>String(f.value).includes('yearly change unresolved')))
  // Restating a paper can also move its confirmation day backwards.
  // Reconcile only the effective version. Preserve the original approvals.
  time+=1000
  await term('oak',end,10000,{frequency:'monthly'})
  await term('fir',end,30000)
  const recovered=await forecast()
  assert.deepEqual(recovered,before)
  const restored=content(await app.call('buoy.renewals.list',{cohort:{...window,metric:'decisions'}})).cohort
  assert.deepEqual(usd(restored.native).saved,{terms:1,arrMinor:120000})
  assert.deepEqual(amounts(usd(content(await report(app,retained)).native)),amounts(usd(before.summary.currencies).confirmed))
  const now=await api('/state')
  assert.deepEqual(now.decisions,saved.decisions.map(({sourceGap,...decision})=>decision))
  assert.deepEqual(await review(),captured)
 }finally{await app.close()}
}

// Both deals end on the same day. Only one was amended. Keep each week's
// view of that paper when its original dates and later its price return.
export async function correctedWeekJourney(){
 let time=Date.parse('2053-12-28T12:00:00Z')
 const app=await pairedWorker({clock:()=>time}),{api}=app
 try{
  const {account,term,close}=fixture(api),accountId='pine',start='2053-01-01'
  const correct=async(contractEnd,amountMinor)=>{
   time+=1000
   const {revision}=(await api('/state')).accounts.find(a=>a.id===accountId)
   return api('/accounts/'+accountId+'/contract','POST',{revision,contract:{
    contractStart:start,corrects:start,contractEnd,currency:'USD',source:{confirmedOn:'2053-11-11',reference:'Amended original'},
    lines:[{product:'Lab',frequency:'annual',amountMinor,quantity:1,entitlements:'Seats'}],
   }})
  }
  await account(accountId,end)
  await term(accountId,end,120000)
  const first=await close(accountId,end,'renewed-with-expansion',150000)
  await correct('2053-11-30',125000)
  assert.deepEqual((await staff(app,month)).records.map(r=>[r.id,r.actualNativeMinor]),[[first.id,150000]])
  assert.equal((await staff(app,{...month,start:'2053-11-01'})).summary.count,0)
  time+=1000
  await term(accountId,end,36000,{start:'2053-12-01'})
  const second=(await api('/renewals')).records.find(r=>r.accountId===accountId&&r.id!==first.id)
  const p=await api('/proposals','POST',{accountId,kind:'renewal',payload:{
   renewalId:second.id,outcome:'churned',resultArrMinor:0,reason:'customer-confirmed',evidence:'Separate deal',
  }})
  await api('/proposals/'+p.id+'/approve','POST',{})
  const sunday=await api('/renewals/forecast/snapshots','POST',{})
  const before=await staff(app,month)
  assert.deepEqual(amounts(usd(before.summary.currencies).confirmed),[2,156000,150000,120000,30000,0,36000])
  time+=86400000
  await app.refresh()
  const amended=await correct(end,125000)
  const monday=await api('/renewals/forecast/snapshots','POST',{})
  const disputed=await staff(app,month),due=content(await report(app,await app.signed('renewals.retention')))
  assert.deepEqual(due.rows.map(r=>[r.renewalId,r.bucket,r.resultArrMinor]),[[first.id,'unresolved',null],[second.id,'lost',0]])
  assert.equal(due.rows[0].conflictingSource.id,amended.versionId)
  assert.deepEqual(amounts(usd(due.native)),[1,36000,0,0,0,0,36000])
  assert.deepEqual(amounts(usd(disputed.summary.currencies).confirmed),amounts(usd(due.native)))
  assert.deepEqual(disputed.baseline,disputed.records.map(({canOverride,...record})=>record))
  await correct(end,120000)
  time=Date.parse('2054-01-01T12:00:00Z')
  await app.refresh()
  const current=await staff(app,month),signed=await compare(app,await app.signed(scope),month)
  assert.equal(current.snapshot.id,monday.id)
  assert.deepEqual(current.baseline,disputed.baseline)
  assert.deepEqual(current.summary,before.summary)
  assert.equal(current.accuracy,null)
  assert.equal(signed.comparison,'forecast_unavailable')
  assert.deepEqual(signed.retained,{on:'2053-12-29',count:2,expectedUsdMinor:null,gaps:['missing_actual']})
  const prior=await staff(app,{...month,snapshotId:sunday.id})
  assert.deepEqual(prior.baseline,before.baseline)
  assert.deepEqual(prior.accuracy,{forecastUsdMinor:150000,actualUsdMinor:150000,errorUsdMinor:0,absoluteErrorUsdMinor:0})
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}
