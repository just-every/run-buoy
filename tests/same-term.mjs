import assert from 'node:assert/strict'
import {rm} from 'node:fs/promises'
import {csvRows} from '../src/buoy/migrate/csv.ts'
import {pairedWorker} from './cohort-journey.mjs'
import {reopenWorker} from './reopen-worker.mjs'
import {fixture,rpc} from './retention-fixture.mjs'

// Two staff pages can stay open across a decision. Keep the same D1 store
// and use the emitted Worker again after the approving page has gone away.
export async function sameTermJourney(){
 const settings={SESSION_SECRET:crypto.randomUUID(),MAIL_PROVIDER:'none'}
 const app=await pairedWorker({clock:Date.now,keepPersistence:true,bindings:()=>settings})
 const {cookie,origin,directory,trust,signed}=app
 const today=Date.now(),day=n=>new Date(today+n*86400000).toISOString().slice(0,10),end=day(15)
 const path=id=>'/app/accounts/'+id,board='/app/renewals'
 const accountAnswer={outcome:'renewed',reason:'Accepted',evidence:'Order 17'}
 const namedAnswer=renewalId=>({renewalId,outcome:'churned',resultArrMinor:0,reason:'Declined',evidence:'Letter 18'})
 let request=app.request,close=app.close
 const reopen=async()=>{
  await close()
  close=null
  const reopened=await reopenWorker({root:process.cwd(),origin,directory,bindings:{...trust,...settings},
   outboundService:()=>assert.fail('Unexpected outbound request')})
  close=()=>reopened.mf.dispose()
  request=reopened.request
 }
 const read=async url=>(await request(url,{cookie})).text()
 const api=async(url,method='GET',body,status)=>{
  const response=await request('/api/buoy'+url,{cookie,method,body})
  if(status)assert.equal(response.status,status,url)
  else assert.ok(response.ok,url+' '+response.status)
  return response.json()
 }
 const prepare=(accountId,payload,status)=>api('/proposals','POST',{accountId,kind:'renewal',payload},status)
 const approve=(id,status=200)=>api('/proposals/'+id+'/approve','POST',{},status)
 const rows=async id=>(await api('/renewals')).records.filter(r=>r.accountId===id)
 const file=async(name,id,field)=>{
  const [header,...lines]=csvRows(await read('/api/buoy/company-files/'+name+'.csv'))
  return lines.filter(r=>r[0]===id).map(r=>r[header.indexOf(field)]).sort()
 }
 const report=async(metric='decisions')=>{
  const {result}=await rpc({request},await signed('renewals.list'),'tools/call',{name:'buoy.renewals.list',
   arguments:{cohort:{metric,from:day(-1),to:day(metric==='decisions'?1:28)}}})
  assert.equal(result.isError,false)
  return result.structuredContent.cohort
 }
 const {account,term}=fixture(api)
 const setup=async(id,due=end,accountDate=end)=>{
  await account(id,accountDate)
  await term(id,due,120000,{start:day(-340)})
  const renewals=await rows(id)
  assert.equal(renewals.length,1)
  return renewals[0].id
 }
 try{
  const first=await setup('willow',day(7),day(7)),second=await setup('alder')
  const oldNamed=await prepare('willow',namedAnswer(first)),oldAccount=await prepare('alder',accountAnswer)
  const submit=async(url,fields)=>{
   const response=await app.dispatch(new Request(origin+url,{method:'POST',headers:{origin,cookie},body:new URLSearchParams(fields)}))
   assert.equal(response.status,303)
  }
  await submit(path('willow'),{action:'renewal',...accountAnswer})
  await submit(board,{action:'renewal-outcome',accountId:'alder',...namedAnswer(second)})
  const {proposals}=await api('/state')
  const win=proposals.find(p=>p.accountId==='willow'&&!p.payload.renewalId),loss=proposals.find(p=>p.payload.renewalId===second)
  await submit(path('willow'),{action:'approve',id:win.id})
  await submit(board,{action:'renewal-approve',proposalId:loss.id,renewalId:second})
  const before=await report()
  assert.deepEqual(before.rows.map(r=>[r.accountId,r.outcome]),[['alder','churned']])
  assert.deepEqual(before.unlinked.map(r=>[r.accountId,r.outcome]),[['willow','renewed']])
  assert.deepEqual(app.outbound,[])
  await reopen()
  assert.deepEqual((await report()).rows,before.rows)
  const retained=await api('/state')
  for(const {id} of [win,loss])await approve(id)
  for(const {id} of [oldNamed,oldAccount])await approve(id,409)
  assert.match((await prepare('willow',namedAnswer(first),409)).error,/already recorded/)
  assert.match((await prepare('alder',accountAnswer,409)).error,/already recorded/)
  assert.deepEqual(await api('/state'),retained)
  const namedPage=await read(board+'?renewal='+first),accountPage=await read(path('alder'))
  assert.match(namedPage,/account records <strong>renewed/)
  assert.doesNotMatch(namedPage,/value="churned"|Approve this renewal outcome/)
  assert.match(accountPage,/class="rw-sticky">Lab [^<]*churned</)
  assert.doesNotMatch(accountPage,/value="renewed"|Approve renewal decision/)
  const together=await api('/renewals/together')
  assert.deepEqual(together.rows,[])
  assert.equal(together.total,0)
  assert.match(await read(board+'/together'),/No longer available for approval/)
  const work=(await report('worklist')).rows.find(r=>r.accountId==='willow')
  assert.equal(work.decisionDraft,'out-of-date')
  assert.ok(work.signals.some(s=>s.kind==='unlinked-decision'))
  assert.ok(!work.signals.some(s=>s.detail.includes('no decision')))

  // Explicitly supply the rate. The earlier account approval stays unlinked.
  const saved=await prepare('willow',{...accountAnswer,renewalId:first,outcome:'renewed-with-contraction',resultArrMinor:110000})
  const pending=await api('/renewals/together')
  assert.deepEqual(pending.rows.map(r=>r.proposalId),[saved.id])
  await reopen()
  assert.deepEqual(await api('/renewals/together'),pending)
  const {kind,proposalId,accountId,renewalId,seal}=pending.rows[0]
  const finish=async()=>(await api('/renewals/together','POST',{items:[{kind,proposalId,accountId,renewalId,seal}]})).results[0].status
  assert.equal(await finish(),'done')
  assert.equal(await finish(),'already')
  await approve(saved.id)
  const after=await report()
  assert.deepEqual(after.unlinked,before.unlinked)
  assert.deepEqual(after.native[0].renewed,{terms:1,arrMinor:110000})
  assert.deepEqual(after.native[0].lost,{terms:1,arrMinor:120000})
  assert.match(await read(path('willow')),/Renewal decision: Renewed for less/)
  assert.deepEqual(await file('customers','willow','Recorded outcome'),['renewed-with-contraction'])
  assert.deepEqual((await api('/state')).decisions.filter(d=>d.proposalId!==saved.id),retained.decisions)

  // The account date on a receipt can differ from the named end. The two
  // dates may have opposite answers. A deferred term follows a correction.
  const earlier=await setup('pine',day(9))
  await approve((await prepare('pine',namedAnswer(earlier))).id)
  await approve((await prepare('pine',accountAnswer)).id)
  const wait=await setup('maple',day(9))
  await approve((await prepare('maple',{...accountAnswer,renewalId:wait,outcome:'deferred',resultArrMinor:120000})).id)
  await term('maple',end,130000,{start:day(-340)})
  await approve((await prepare('maple',accountAnswer)).id)
  assert.deepEqual(await file('renewals','maple','Decision'),['deferred'])
  await prepare('maple',namedAnswer(wait),409)
  await approve((await prepare('maple',{...accountAnswer,renewalId:wait,resultArrMinor:130000})).id)
  const history=(await report()).rows
  assert.deepEqual(history.filter(r=>r.accountId==='maple').map(r=>[r.dueOn,r.outcome,r.beforeArrMinor]),
   [[day(9),'deferred',120000],[end,'renewed',130000]])
  assert.deepEqual(history.filter(r=>r.accountId==='pine').map(r=>[r.dueOn,r.outcome]),[[day(9),'churned']])

  // Separate agreements ending together are still separate, including
  // while one has no decision. Never copy the account answer onto either.
  const original=await setup('birch')
  await term('birch',end,50000,{start:day(-8),confirmedOn:day(-10)})
  const both=await rows('birch')
  assert.equal(both.length,2)
  const other=both.find(r=>r.id!==original)
  const notices=async()=>{
   const ids=(await report('notice_days')).rows.filter(r=>r.accountId==='birch').map(r=>r.renewalId)
   assert.equal((await api('/notice-days')).days.filter(d=>d.accountId==='birch').length,ids.length)
   return ids.sort()
  }
  await approve((await prepare('birch',accountAnswer)).id)
  // A date-only answer must not freeze a correction on both agreements.
  await term('birch',day(19),60000,{start:day(-8),confirmedOn:day(-9)})
  const moved=(await rows('birch')).find(r=>r.id===other.id)
  assert.deepEqual([moved.renewalDate,moved.expectedArrMinor],[day(19),60000])
  await term('birch',end,50000,{start:day(-8),confirmedOn:day(-8)})
  await approve((await prepare('birch',{...accountAnswer,renewalId:other.id,outcome:'deferred',resultArrMinor:50000})).id)
  assert.deepEqual(await notices(),[original,other.id].sort())
  assert.deepEqual(await file('renewals','birch','Decision'),['deferred','not decided'])
  assert.deepEqual(await file('customers','birch','Recorded outcome'),['review renewals'])
  await approve((await prepare('birch',namedAnswer(original))).id)
  assert.deepEqual(await notices(),[other.id])

  // Moving the deferred paper can expose opposing approvals for the
  // only remaining agreement. Keep both receipts, flag the conflict and
  // withhold just that term from totals until the dates are corrected.
  const distinct=await report()
  assert.equal(distinct.native[0].lost.terms,3)
  const actual=async()=>(await api('/renewals/forecast?period=month&start='+end.slice(0,7)+'-01')).records.find(r=>r.id===original).actualNativeMinor
  assert.equal(await actual(),0,'two agreements ending together leave the named loss intact')
  await term('birch',day(22),60000,{start:day(-8),confirmedOn:day(-3)})
  const conflict=await report()
  assert.match(conflict.reason,/Conflicting decisions.*birch/)
  assert.equal(conflict.coverage,'partial')
  assert.deepEqual(conflict.rows,distinct.rows)
  assert.deepEqual(conflict.unlinked,distinct.unlinked)
  assert.deepEqual(conflict.native[0].lost,{terms:2,arrMinor:240000})
  assert.deepEqual(conflict.native[0].deferred,distinct.native[0].deferred)
  assert.equal(await actual(),null,'a correction reveals the disagreement on a unique date')
  const disputed=await read(path('birch'))
  assert.match(disputed,/Conflicting decisions/)
  assert.deepEqual(await file('customers','birch','Recorded outcome'),['conflicting decisions'])
  assert.deepEqual(await file('renewals','birch','Decision'),['churned','deferred'])
  assert.doesNotMatch(disputed,/class="rw-sticky">[^<]*(churned|renewed)|Final account decision/)
  assert.match(await read(board+'?renewal='+original),/Conflicting decisions/)
  await term('birch',end,50000,{start:day(-8),confirmedOn:day(-1)})
  assert.deepEqual((await report()).native,distinct.native)
  assert.equal(await actual(),0,'the corrected dates can separate the agreements again')
  await approve((await prepare('birch',{...accountAnswer,renewalId:other.id,resultArrMinor:50000})).id)
  assert.deepEqual((await rows('birch')).map(r=>r.outcome).sort(),['churned','renewed'])
  assert.deepEqual(await file('renewals','birch','Decision'),['churned','renewed'])
  const page=await read(path('birch'))
  assert.match(page,/Review each named renewal separately/)
  assert.doesNotMatch(page,/Conflicting decisions|Final account decision/)

  // A decision to wait has a rate. A later account-only answer has none.
  const last=await setup('hazel')
  await approve((await prepare('hazel',{...accountAnswer,renewalId:last,outcome:'deferred',resultArrMinor:120000})).id)
  await approve((await prepare('hazel',accountAnswer)).id)
  assert.deepEqual(await file('renewals','hazel','Decision'),['renewed'])
  assert.deepEqual(await file('renewals','hazel','Amount a year after'),[''])
  assert.deepEqual((await report()).rows.filter(r=>r.accountId==='hazel').map(r=>r.outcome),['deferred'])
 }finally{await close?.();await rm(directory,{recursive:true,force:true})}
}
