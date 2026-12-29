import assert from 'node:assert/strict'
import {csvRows} from '../src/buoy/migrate/csv.ts'
import {pairedWorker} from './cohort-journey.mjs'
import {content,fixture,rpc,window} from './retention-fixture.mjs'

// Only the old Worker could approve both. The account receipt is outside
// the reporting month. An accepted message is evidence, never a send.
async function history(db,{id,accountId,renewalDate},outcome){
 const receipt='old-'+accountId,at='2053-11-30T09:00:00.000Z',by='person:lab:Reviewer'
 const payload={outcome,reason:'Earlier answer',evidence:'Earlier order'}
 await db.batch([
  db.prepare("INSERT INTO buoy_proposals(id,account_id,kind,account_revision,snapshot,payload,status,prepared_by,prepared_at,approved_by,approved_at) SELECT ?,id,'renewal',revision,document,?,'approved',?,?,?,? FROM buoy_accounts WHERE id=?").bind(receipt,JSON.stringify(payload),by,at,by,at,accountId),
  db.prepare('INSERT INTO buoy_decisions(id,account_id,proposal_id,outcome,reason,evidence,renewal_date,recorded_by,recorded_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(receipt,accountId,receipt,outcome,payload.reason,payload.evidence,renewalDate,by,at),
  db.prepare("INSERT INTO buoy_outreach(id,renewal_id,renewal_revision,template,requested_at,status,reply_hash) SELECT ?,id,revision,'check-in','2053-12-28T11:00:00Z','accepted','fixture' FROM buoy_renewals WHERE id=?").bind(receipt,id),
 ])
}

export async function disputedDecisionsJourney(){
 let instant=Date.parse('2053-12-28T10:00:00Z')
 const app=await pairedWorker({clock:()=>instant})
 const {api,db,cookie,request}=app,{account,term,close}=fixture(api)
 const end='2053-12-29',period={period:'month',start:window.from}
 const call=async(name,args)=>content(await app.call('buoy.renewals.'+name,args))
 const cohort=async(metric,args={})=>(await call('list',{cohort:{...window,metric,...args}})).cohort
 const read=async path=>(await request(path,{cookie})).text()
 try{
  const cases=[
   ['elm',120000,'churned',0,'renewed'],
   ['fir',80000,'renewed',80000,'churned'],
   ['ash',30000,'churned',0,'churned'],
   ['oak',50000,'renewed-with-expansion',65000,'renewed'],
  ]
  for(const [id,amount] of cases){await account(id,end);await term(id,end,amount)}
  const segment={name:'Winter orders',mode:'static',rules:{match:'all',conditions:[]},accountIds:['elm','fir','oak'],tier:null,stage:null,playbook:null}
  const {id:segmentId}=await api('/segments','POST',segment)
  await api('/accounts/fir/sentiment','POST',{rating:'red',reason:'Check order terms',days:7})
  const task=await api('/proposals','POST',{accountId:'fir',kind:'playbook',payload:{title:'Check terms',dueDate:end}})
  await api('/proposals/'+task.id+'/approve','POST',{})
  const taskIds=(await api('/state')).tasks.filter(t=>t.proposalId===task.id).map(t=>t.id)
  const goal=await api('/outcomes','POST',{name:'Renewed',kind:'renewed',segmentId,taskIds,windowDays:7,operationKey:'winter'})
  const progress=()=>api('/outcomes/'+goal.id+'/report')
  const before=await api('/renewals/forecast/snapshots','POST',{})
  instant=Date.parse('2053-12-30T10:00:00Z')
  await app.refresh()
  const papers=[]
  for(const [id,,answer,amount] of cases)papers.push(await close(id,end,answer,amount))
  // Reproduce a preceding weekly image that retained both false actuals.
  // Use original approved rows and the old format, before loading the rest
  // of the history. Reading it must never change the stored values.
  const url='/renewals/forecast?'+new URLSearchParams(period)
  const legacy=(await api(url)).records.map(({decisionConflict,canOverride,...row})=>row)
  await db.batch([
   db.prepare("INSERT INTO buoy_forecast_snapshots VALUES ('legacy','2053-12-29','2053-12-30T11:00:00.000Z','2053-12-30')"),
   ...legacy.map(row=>db.prepare("INSERT INTO buoy_forecast_snapshot_items VALUES ('legacy',?,?,?)").bind(row.id,row.accountId,JSON.stringify(row))),
  ])
  for(const [i,row] of papers.entries())await history(db,row,cases[i][4])
  instant=Date.parse('2054-01-01T12:00:00Z')
  await app.refresh()

  const staff=await api(url+'&snapshotId='+before.id)
  assert.deepEqual([staff.summary.count,staff.summary.actualCount,staff.summary.actualUsdMinor,staff.accuracy],[4,2,null,null])
  assert.equal(staff.previous.expectedUsdMinor,280000)
  const row=id=>staff.records.find(r=>r.accountId===id)
  assert.deepEqual([row('ash').actualNativeMinor,row('oak').actualNativeMinor],[0,65000])
  for(const id of ['elm','fir']){
   const r=row(id)
   assert.deepEqual([r.actualNativeMinor,r.actualSource,r.forecastUsdMinor,staff.movements.find(m=>m.renewalId===r.id).deltaUsdMinor],[null,null,null,null])
   assert.equal(staff.movements.find(m=>m.renewalId===r.id).currentOutcome,null)
   assert.match(r.gaps.join(' '),/Conflicting decisions/)
  }
  const {summary,retained,accuracy}=await call('forecast',period)
  assert.deepEqual([summary.actualCount,summary.actualUsdMinor,summary.currencies[0].actualCount,summary.currencies[0].actualMinor,retained.expectedUsdMinor,accuracy],[2,null,2,null,null,null])
  assert.ok(summary.gaps.includes('missing_actual')&&retained.gaps.includes('missing_actual'))
  assert.equal((await api(url)).previous.actualCount,2)
  const saved=await db.prepare("SELECT document FROM buoy_forecast_snapshot_items WHERE snapshot_id='legacy' ORDER BY renewal_id").all()
  assert.deepEqual(saved.results.map(r=>JSON.parse(r.document)),legacy)
  await db.prepare("INSERT INTO buoy_configuration_drafts VALUES ('winter','signal',?,'lab','lab','2053-12-29',NULL)")
   .bind(JSON.stringify({name:'Winter',weeklyDropPercent:20,urgentTickets:1})).run()
  assert.deepEqual((await api('/ai/configuration/winter')).backtest.churnedAccountIds,['ash'])
  for(const metric of ['churn','renewals','outreach']){
   const r=await cohort(metric,metric==='outreach'?{template:'check-in'}:{})
   assert.deepEqual([r.numerator,r.denominator,r.unknown,r.coverage],[1,4,2,'partial'],metric)
   assert.match(r.reason,/conflicting decisions/i)
   if(metric==='outreach')assert.equal(r.churned,1)
  }
  const decisions=await cohort('decisions'),[totals]=decisions.native
  assert.deepEqual([totals.renewed.arrMinor,totals.grown.arrMinor,totals.lost.arrMinor],[65000,15000,30000])
  const retention=await call('retention',window),[usd]=retention.native
  assert.deepEqual([retention.coverage,usd.comparable,usd.unresolvedArrMinor,usd.lostArrMinor,usd.expansionArrMinor,usd.resultArrMinor],['partial',2,200000,30000,15000,65000])
  for(const [id,before,answer,after] of cases.slice(0,2)){
   const r=retention.rows.find(r=>r.accountId===id)
   assert.deepEqual([r.outcome,r.dueArrMinor,r.approvedArrMinor,r.resultArrMinor,r.bucket],[answer,before,after,null,'unresolved'])
   assert.ok(r.gaps.includes('conflicting_decisions'))
  }
  const work=await cohort('worklist')
  assert.deepEqual(work.rows.map(r=>r.accountId).sort(),['elm','fir'])
  assert.ok(work.rows.every(r=>r.signals.some(s=>s.kind==='conflicting-decisions')&&!r.signals.some(s=>s.kind==='due-soon')))
  const {result}=await rpc(app,await app.signed('renewals.list'),'resources/read',{uri:work.rows[0].uri})
  assert.equal(JSON.parse(result.contents[0].text).decisionConflict,true)
  const inspect=content(await app.call('buoy.account.inspect',{accountId:'elm'}))
  assert.ok(inspect.renewals[0].decisionConflict)
  assert.deepEqual(inspect.decisions.filter(d=>d.decisionConflict).map(d=>d.outcome),['churned','renewed'])
  const entry=(await api('/accounts/elm/activity?entry=decision:old-elm')).records[0]
  assert.match(entry.title,/Conflicting decisions.*renewed/)
  const hits=(await api('/search?q=churned')).results.filter(r=>r.kind==='activity'&&r.id.startsWith('decision:'))
  assert.equal(hits.filter(r=>r.accountIds[0]==='ash'&&r.title==='churned').length,2)
  assert.equal(hits.filter(r=>/Conflicting decisions.*churned/.test(r.title)).length,2)
  assert.match(await read('/app'),/id="decision-review".*Conflicting decisions.*forecast\?period=month&amp;start=2053-12-01/)
  const page=await read('/app/forecast?period=month&start='+window.from)
  assert.match(page,/1 renewed · 1 churned.*\$800 → \$650 a year, down \$150/)
  const [header,...lines]=csvRows(await read('/api/buoy/company-files/renewals.csv'))
  const field=(id,name)=>lines.find(r=>r[0]===id)[header.indexOf(name)]
  assert.deepEqual(['elm','fir','ash','oak'].map(id=>field(id,'Amount a year after')),['','','0.00','650.00'])
  assert.match(field('elm','Open question'),/Conflicting decisions.*renewed on 2053-11-30.*Earlier order.*USD 0\.00/)
  const deck=await api('/reviews','POST',{accountId:'elm',name:'Winter',kind:'QBR',start:window.from,end:window.to})
  const {selected}=await api('/reviews?id='+deck.id)
  const facts=selected.document.slides.flatMap(s=>s.facts)
  assert.equal(facts.filter(f=>/Conflicting decisions/.test(f.label+f.value)).length,2)
  const losses=await api('/segments','POST',{...segment,name:'Recorded losses',accountIds:[],mode:'dynamic',
   rules:{match:'all',conditions:[{field:'records.renewal.outcome',op:'eq',value:'churned'}]}})
  assert.deepEqual((await api('/segments/'+losses.id+'/report')).accounts.map(r=>r.accountId),['ash'])

  // The original observation cited the disputed approval. It cannot
  // supply the time for a later, genuinely separate renewal.
  const old=await progress()
  assert.deepEqual([old.rate,old.comparisonRate,old.enrolled[0].status,old.meanHours],[0,0.5,'disputed',null])
  assert.deepEqual(old.comparison.map(r=>r.status),['disputed','reached'])
  assert.match(old.enrolled[0].evidence,/Original observation.*Approved renewed decision/)
  await term('fir','2054-01-31',80000,{start:'2053-12-30'})
  await close('fir','2054-01-31','renewed',80000)
  const next=await progress()
  assert.deepEqual([next.rate,next.enrolled[0].status,next.enrolled[0].reachedAt,next.meanHours],[1,'reached',null,null])
  assert.match(next.enrolled[0].evidence,/first observation time unknown/)
  const [,exported]=csvRows(await read('/api/buoy/outcomes/'+goal.id+'/report.csv'))
  assert.deepEqual(exported.slice(3,6),['reached','',''])
  assert.match(exported[6],/Original observation.*Separate renewal/)
  const continued=await cohort('churn')
  assert.deepEqual([continued.numerator,continued.denominator,continued.unknown],[1,4,1])
  assert.equal((await call('forecast',period)).summary.actualCount,2)
  // A later deferral starts a fresh baseline despite the previous win.
  instant+=86400000
  await app.refresh()
  await term('fir','2054-02-28',80000,{start:'2054-02-01',confirmedOn:'2054-01-02'})
  await close('fir','2054-02-28','deferred',80000)
  const fresh=await api('/outcomes','POST',{name:'Renewed',kind:'renewed',segmentId,taskIds,windowDays:7,operationKey:'spring'})
  assert.equal((await api('/outcomes/'+fresh.id+'/report')).enrolled[0].status,'observing')
  assert.equal(app.outbound.length,0)
 }finally{await app.close()}
}
