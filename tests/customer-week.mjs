// Run the whole invented week against the built Worker: node tests/customer-week.mjs
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {book,customerWeek,days,due,shift,week} from './customer-week-fixture.mjs'
import {code,content,rpc} from './retention-fixture.mjs'
import {hold} from './pipeline-lab.mjs'

const grants='renewals.list renewals.update renewals.forecast account.inspect task.create task.complete renewal.prepare'

export async function customerWeekJourney({customers=[...due,...book.filter(row=>!due.includes(row)&&(row.drop||row.overdue))],say=()=>{}}={}){
 const app=await customerWeek({customers}),{api}=app
 try{
  let day
  const trace=[],ask=async(method,params)=>{
   const answer=await rpc(app,await app.signed(grants),method,params)
   trace.push({day,ask:params.name??params.uri,bytes:JSON.stringify(answer).length,refused:code(answer)})
   return answer
  }
  const call=(name,args)=>ask('tools/call',{name:'buoy.'+name,arguments:args}),write=(name,args)=>call(name,{...args,idempotency_key:crypto.randomUUID()})
  const cohort=async(metric,from,to)=>content(await call('renewals.list',{cohort:{metric,from,to}})).cohort
  const start=async n=>{
   if(n)await app.morning(days[n]);else await app.at(days[0],8)
   day=days[n]
   const list=await cohort('worklist',day,shift(day,31))
   say(`\n${day}`);for(const r of list.rows)say(`${r.rank}. ${r.name}, ${r.currency} ${r.arrMinor/100}, ${r.daysLeft} days: ${r.signals.map(s=>s.detail).join(' | ')||'no signal'}`)
   return list
  }
  const row=(list,id)=>list.rows.find(r=>r.accountId===id),order=list=>list.rows.map(r=>r.accountId)
  const forecast=async({uri},value,reason)=>{
   const view=JSON.parse((await ask('resources/read',{uri})).result.contents[0].text),{accountRevision,settingsRevision}=view.pipelineUpdate
   return content(await write('renewals.update',{accountId:view.accountId,accountRevision,renewalId:view.id,renewalRevision:view.revision,sourceVersionId:view.sourceVersionId,settingsRevision,
    pipeline:{stage:'Discovery',forecast:value,riskReasons:reason?[reason]:[]}}))
  }
  const task=async(accountId,title)=>write('task.create',{accountId,accountRevision:content(await call('account.inspect',{accountId})).revision,title,dueDate:shift(day,1)})
  // The agent drafts. The owner approves, because only a person may record the decision.
  const draft=async({accountId,renewalId},outcome,resultArrMinor,reason,evidence)=>content(await write('renewal.prepare',{accountId,payload:{renewalId,outcome,resultArrMinor,reason,evidence}}))
  const approve=({id})=>api('/proposals/'+id+'/approve','POST',{})
  const feel=(id,rating,reason)=>api('/accounts/'+id+'/sentiment','POST',{rating,reason})

  // Monday. The owner writes down two things the team already knew.
  await feel('ashgrove','red','Noor Haddad is angry. The rota export failed three weekends running and nobody called back.')
  await feel('pellworth','red','Tom Ridley gave written notice on 19 December. They move to their parent company system.')
  const monday=await start(0)
  assert.deepEqual(order(monday).slice(0,10),['ashgrove','thornbury','tolland','pellworth','oakmere','quillon','marram','kitwell','sandiway','burnell'])
  assert.deepEqual([...order(monday)].slice(10).sort(),['dunlin-trust','gannet-works','juniper-trust','quarry-trust'])
  assert.equal(monday.unlisted,customers.length-14)
  assert.equal(monday.omitted,0)
  assert.match(JSON.stringify(row(monday,'ashgrove').signals),/3 urgent open support.*Noor Haddad is angry/)
  assert.match(row(monday,'tolland').signals[0].detail,/Weekly use down 30% or more.*-0\.667/)
  assert.deepEqual(row(monday,'marram').signals.map(s=>s.kind),['notice-passed','growth'])
  assert.equal(row(monday,'gannet-works').priority,4)
  assert.ok(trace.at(-1).bytes<30000,'The morning answer stays readable')
  for(const [id,reason] of [['ashgrove','Rota export keeps failing'],['tolland','Two of three regular users stopped'],['quillon','Two of three regular users stopped'],['oakmere','One of three regular users stopped']])await forecast(row(monday,id),'at-risk',reason)
  const called=content(await task('ashgrove','Call Noor Haddad with a fix date for the export'))
  const leaving=await draft(row(monday,'pellworth'),'churned',0,'Moving to their parent company system','Notice letter, 19 December 2053')
  assert.equal(row(await cohort('worklist',day,shift(day,31)),'pellworth').decisionDraft,'waiting-for-approval')
  await approve(leaving)

  // Tuesday. A champion leaves (the customer tells the owner) and a signed order arrives.
  await app.at(days[1],5)
  const play=await api('/playbooks','POST',{config:{name:'Rebuild the relationship',ownerId:app.owner,enabled:true,reentryDays:1,failureThreshold:3,trigger:{kind:'manual'},
   entry:{match:'all',conditions:[{field:'people.contact.stakeholder.champion',op:'eq',value:0}]},exit:null,steps:[{id:'review',kind:'task',title:'Find a successor'}]}})
  await api('/accounts/kitwell/champion-departures','POST',{operationKey:crypto.randomUUID(),revision:(await api('/accounts/kitwell/hierarchy')).account.revision,
   personId:app.people.kitwell,playbookId:play.id,evidence:'Jo Marsh wrote that Friday is their last day.'})
  const tuesday=await start(1)
  assert.ok(!order(tuesday).includes('pellworth'),'A recorded loss leaves the working list')
  assert.equal(row(tuesday,'kitwell').priority,1)
  assert.match(row(tuesday,'kitwell').signals[0].detail,/Champion departure confirmed 2054-01-06/)
  assert.equal(row(tuesday,'ashgrove').openTasks,1)
  const refused=await task('kitwell','Ask who takes over from Jo Marsh')
  assert.equal(code(refused),'native_conflict')
  assert.match(refused.result.content[0].text,/buoy\.renewals\.update/)
  await forecast(row(tuesday,'kitwell'),'at-risk','Champion Jo Marsh leaves on Friday')
  assert.equal(content(await task('kitwell','Ask who takes over from Jo Marsh')).status,'open')
  await approve(await draft(row(tuesday,'thornbury'),'renewed',4800000,'Signed for another year','Signed order TF-2054, 6 January'))

  // Wednesday. The export is fixed and a school group signs early.
  await app.at(days[2],5);await app.edit('ashgrove',{support:app.support(0,1)});await feel('ashgrove','amber','Fix confirmed on a call. Noor Haddad wants to see one clean export first.')
  const wednesday=await start(2)
  assert.ok(!row(wednesday,'ashgrove').signals.some(s=>s.kind==='health'))
  await write('task.complete',{accountId:'ashgrove',accountRevision:content(await call('account.inspect',{accountId:'ashgrove'})).revision,taskId:called.id,outcome:'Gave the fix date',evidence:'Call note, 6 January'}).then(content)
  await approve(await draft(row(wednesday,'sandiway'),'renewed',3000000,'Governors approved a second year','Signed order SS-2054, 7 January'))

  // Thursday. One saved in full, one kept at a smaller size.
  const thursday=await start(3)
  await approve(await draft(row(thursday,'ashgrove'),'renewed',9600000,'The export ran clean on Wednesday night','Signed order AC-2054, 8 January'))
  await approve(await draft(row(thursday,'oakmere'),'renewed-with-contraction',4200000,'One home closed','Signed order OC-2054, 8 January'))

  // Friday. The hotel group grows, then the owner gets the week in money.
  const friday=await start(4)
  await approve(await draft(row(friday,'marram'),'renewed-with-expansion',8400000,'A new hotel opens in March','Signed order MH-2054, 9 January'))
  const report=await cohort('decisions',week.from,week.to),[money]=report.native,amount=key=>[money[key].terms,money[key].arrMinor]
  assert.equal(report.native.length,1)
  assert.deepEqual(['renewed','saved','grown','reduced','lost','deferred'].map(amount),[[5,30000000],[2,13800000],[1,2400000],[1,1200000],[1,3600000],[0,0]])
  assert.deepEqual(report.rows.map(r=>r.accountId).sort(),['ashgrove','marram','oakmere','pellworth','sandiway','thornbury'])
  const saved=report.rows.find(r=>r.accountId==='ashgrove')
  assert.deepEqual([saved.recordedRisks,saved.reason],[['Rota export keeps failing'],'The export ran clean on Wednesday night'])
  assert.equal(report.rows.reduce((sum,r)=>sum+r.beforeArrMinor,0)+2400000-1200000-3600000,30000000)
  assert.deepEqual(money.confirmed,{contracts:6,unresolvedSources:0,renewed:5,churned:1,comparable:6,
   resolvedDueArrMinor:32400000,resultArrMinor:30000000,retainedArrMinor:27600000,
   expansionArrMinor:2400000,contractionArrMinor:1200000,lostArrMinor:3600000})
  assert.deepEqual(report.unlinked,[])
  const left=await cohort('worklist','2054-02-01','2054-03-01'),february=content(await call('renewals.forecast',{period:'month',start:'2054-02-01'})).summary
  say('\nDecided this week');for(const r of report.rows)say(`${r.name}: ${r.outcome}, ${r.beforeArrMinor/100} to ${r.afterArrMinor/100} ${r.currency}${r.saved?' (saved)':''}. ${r.reason}`)
  say(money);say('February forecast',february);for(const r of left.rows.filter(r=>r.priority<4))say(`${r.dueOn} ${r.name} ${r.arrMinor/100} ${r.forecast}`)
  assert.equal(february.expectedUsdMinor,left.rows.filter(r=>r.dueOn>='2054-02-01'&&r.dueOn<'2054-03-01'&&r.renewalId).reduce((sum,r)=>sum+r.arrMinor,0))

  // A last notice day comes up first, even when the term itself ends long after the asked month.
  for(const [id,lead] of [['late-notice',1],['past-notice',-1],['far-notice',8]])
   await api('/accounts','POST',{id,name:id,renewalDate:shift(day,90+lead),noticeDays:90,renewalEvidence:'Signed order '+id,billing:null,support:null})
  const warned=await cohort('worklist',day,shift(day,31)),notice=row(warned,'late-notice')
  assert.deepEqual([notice.priority,notice.noticeDeadline,notice.signals.map(s=>s.kind)],[1,shift(day,1),['notice-ends']])
  assert.match(notice.signals[0].detail,/Last day to give notice is .+, in 1 day, with no decision\./)
  assert.ok(!row(warned,'past-notice')&&!row(warned,'far-notice'))
  assert.equal(order(warned)[0],'late-notice','No amount is known yet, and it still leads')
  // Whoever ends in the asked days is told apart when that day has gone by, without moving up.
  await api('/accounts','POST',{id:'gone-by',name:'gone-by',renewalDate:shift(day,27),noticeDays:30,renewalEvidence:'Signed order gone-by',billing:null,support:null})
  const goneBy=row(await cohort('worklist',day,shift(day,31)),'gone-by')
  assert.deepEqual([goneBy.priority,goneBy.noticeDeadline,goneBy.signals.map(s=>s.kind)],[3,shift(day,-3),['notice-passed']])
  assert.match(goneBy.signals[0].detail,/^The last day to give notice was .+, with no decision\.$/)
  // Silence after an offer is a risk once the notice day has passed. Terms that end on another day than the account says keep their notice day in sight.
  for(const [id,ends,noticeDays] of [['silent',60,62],['shifted',61,57]]){
   const {revision}=await api('/accounts','POST',{id,name:id,renewalDate:shift(day,ends),noticeDays,renewalEvidence:'Signed order '+id,billing:null,support:null})
   await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'USD',contractStart:shift(day,-304),contractEnd:shift(day,60),
    source:{confirmedOn:shift(day,-304),reference:'Signed order '+id},lines:[{product:'Rostering',quantity:1,amountMinor:1200,frequency:'annual',entitlements:'Standard'}]}})
  }
  const paper=async(item,value)=>{
   const {id,revision}=(await api('/renewals')).records.find(r=>r.accountId==='silent')
   await api('/renewals/'+id+'/paperwork','PUT',{revision,item,value,reference:'Price review'})
  }
  await paper('offer',{decision:'offer',amountMinor:1200,frequency:'annual',months:12})
  assert.ok(!row(await cohort('worklist',day,shift(day,31)),'silent'))
  await paper('offerSent',day)
  const later=await cohort('worklist',day,shift(day,31)),silent=row(later,'silent'),shifted=row(later,'shifted')
  assert.deepEqual([silent.priority,silent.signals.map(s=>s.kind)],[1,['no-answer']])
  assert.match(silent.signals[0].detail,/no answer recorded yet\. The last day to give notice was /)
  assert.deepEqual([shifted.priority,shifted.noticeDeadline,shifted.signals.map(s=>s.kind)],[1,null,['notice-ends','notice-not-confirmed']])
  assert.match(shifted.signals[0].detail,/by the notice period on the account, in 3 days/)
  await paper('autoRenew',true)
  assert.ok(!row(await cohort('worklist',day,shift(day,31)),'silent'),'It renews itself, so silence after the notice day is no risk')

  // Decisions that leave work behind stay visible: one names no renewal, one is only put off.
  await approve(content(await write('renewal.prepare',{accountId:'burnell',payload:{outcome:'renewed',reason:'Said yes on the phone',evidence:'Call note, 9 January'}})))
  await approve(await draft(row(friday,'quillon'),'deferred',2400000,'Budget holder is away until the 19th','Email from Priya Nair, 9 January'))
  const open=await cohort('worklist',day,shift(day,31)),after=await cohort('decisions',week.from,week.to)
  assert.ok(row(open,'burnell').signals.some(s=>s.kind==='unlinked-decision'))
  assert.ok(row(open,'quillon').signals.some(s=>s.kind==='deferred'))
  assert.deepEqual(after.unlinked.map(r=>[r.accountId,r.outcome]),[['burnell','renewed']])
  assert.deepEqual(after.native[0].deferred,{terms:1,arrMinor:2400000})
  assert.deepEqual(after.native[0].renewed,money.renewed)

  // A customer who left before any terms were recorded has no renewal. The loss a person approved is the answer.
  await api('/accounts','POST',{id:'gone',name:'gone',renewalDate:shift(day,-39),noticeDays:null,renewalEvidence:'Remark in the old list',billing:null,support:null})
  const leavers=()=>cohort('worklist',day,shift(day,31))
  assert.match(row(await leavers(),'gone').signals.at(0).detail,/Ended 39 days ago with no decision/)
  await approve(content(await write('renewal.prepare',{accountId:'gone',payload:{outcome:'churned',reason:'Left for another product',evidence:'Remark in the old list'}})))
  assert.ok(!row(await leavers(),'gone'))
  assert.deepEqual((await cohort('decisions',week.from,week.to)).unlinked.map(r=>[r.accountId,r.outcome]).sort(),[['burnell','renewed'],['gone','churned']])

  // A held read keeps its saved answer until the customer is erased.
  await app.refresh(hold)
  const held=await call('renewals.list',{cohort:{metric:'decisions',...week}}),id=held.result._meta['com.runeditrun/error'].approval.id,path='/agents/api/approvals/'+id
  const {approval:{revision,summary_sha256}}=await (await app.request(path,{cookie:app.cookie})).json()
  assert.equal((await app.request(path+'/approve',{method:'POST',cookie:app.cookie,body:{revision,summary_sha256}})).status,200)
  const kept=()=>app.db.prepare('SELECT result FROM agent_door_approvals WHERE id=?').bind(id).first('result')
  assert.match(await kept(),/Pellworth Foods/)
  await api('/accounts/pellworth','DELETE',{confirmation:'Pellworth Foods'})
  assert.doesNotMatch(await kept(),/Pellworth|Notice letter/)
  return trace
 }finally{await app.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const trace=await customerWeekJourney({customers:book,say:console.log})
 console.table(trace)
}
