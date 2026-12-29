import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {pairedWorker} from './cohort-journey.mjs'
import {code,content,rpc} from './retention-fixture.mjs'
import {hold} from './pipeline-lab.mjs'

const scopes='renewals.list account.inspect account.save account.contract renewal.prepare renewal.record renewals.retention renewals.forecast task.create'
const key=()=>crypto.randomUUID()

// One agent brings in customers, another tool's billing is carried in through
// the integration API, and every read must tell the same story about a renewal,
// whether a person approved it or the agent recorded it.
export async function joinedRenewalJourney(check=assert.deepEqual){
 let instant=Date.parse('2054-01-04T12:00:00Z')
 const app=await pairedWorker({clock:()=>instant}),{api}=app
 try{
  const call=async(name,args)=>rpc(app,await app.signed(scopes),'tools/call',{name:'buoy.'+name,arguments:args})
  const write=async(name,args)=>content(await call(name,{...args,idempotency_key:key()}))
  const inspect=async accountId=>content(await call('account.inspect',{accountId}))
  const cohort=async(metric,from='2054-01-01',to='2054-02-01')=>content(await call('renewals.list',{cohort:{metric,from,to}})).cohort
  const {token}=await api('/v1/tokens','POST',{label:'Billing carrier',scopes:['accounts.read','accounts.write'],accountScope:'all',requestsPerMinute:600,expiresDays:30})
  const v1=async(path,method='GET',body)=>{
   const response=await app.dispatch(new Request(app.origin+'/api/buoy/v1/accounts/'+path,{method,headers:{authorization:'Bearer '+token,'x-buoy-test-time':String(instant),'content-type':'application/json','idempotency-key':key()},...(body?{body:JSON.stringify(body)}:{})}))
   assert.equal(response.status,200,await response.clone().text())
   return response.json()
  }
  const carry=async(id,changes)=>v1(id,'PUT',{...await v1(id),...changes})
  const today=()=>new Date(instant).toISOString().slice(0,10)
  const support={observedAt:today(),reference:'Queue',openTickets:0,urgentTickets:0}
  const invoice={observedAt:today(),reference:'Invoice I-1',currency:'USD',totalMinor:100000,creditsMinor:0,allocatedMinor:0,dueDate:'2054-02-03'}
  const old={observedAt:today(),reference:'Subscription S-1',currency:'USD',arrMinor:1200000,termStart:'2053-01-10',termEnd:'2054-01-10'}
  const failedPayment={on:today(),reason:'insufficient_funds'}
  const add=(accountId,renewalDate,extra={})=>write('account.save',{accountId,name:'Customer '+accountId,renewalDate,noticeDays:7,renewalEvidence:'Order '+accountId,support,billing:invoice,...extra})
  const terms=async(accountId,contractEnd,amountMinor=1200000)=>write('account.contract',{accountId,accountRevision:(await inspect(accountId)).revision,contract:{currency:'USD',contractStart:'2053-01-10',contractEnd,
   lines:[{product:'Seats',quantity:1,amountMinor,frequency:'annual',entitlements:'One'}],source:{reference:'Order',confirmedOn:'2053-01-10'}}})

  // Agent saves and carried billing keep each other's facts.
  await add('card','2054-03-20')
  await carry('card',{billing:{...invoice,failedPayment},subscription:old})
  const save=async(accountId,fields)=>call('account.save',{accountId,accountRevision:(await inspect(accountId)).revision,...fields,idempotency_key:key()})
  content(await save('card',{support:{...support,openTickets:1}}))
  let card=await inspect('card')
  check([card.billing.failedPayment,card.subscription],[failedPayment,old],'a support refresh keeps carried billing')
  // Only the integration API changes the subscription. A save that names one stores nothing and says where to go.
  for(const subscription of [null,{...old,arrMinor:1}]){
   const refused=await save('card',{noticeDays:9,subscription}),{message,next}=JSON.parse(refused.result.content[0].text)
   check([code(refused),/does not take subscription\b.*Nothing was saved/.test(message),/PUT \/api\/buoy\/v1\/accounts\/\{accountId\}.*null to clear/.test(next)],['undeclared_arguments',true,true],'a save cannot change the subscription')
   check(await inspect('card'),card,'a refused save leaves the account as it was')
  }
  // A receipt saved when the argument was ignored still answers, and says it was left out.
  const receipt={accountId:'card',accountRevision:card.revision,noticeDays:7,idempotency_key:key()},first=content(await call('account.save',receipt))
  const {_notice,...again}=content(await call('account.save',{...receipt,subscription:null}))
  check([again,/does not take subscription/.test(_notice)],[first,true],'an earlier receipt still answers')
  const {billing}=card
  check(code(await save('card',{billing:{...billing,creditsMinor:1000}})),undefined,'the agent can send back the billing it read')
  await carry('card',{noticeDays:8})
  card=await inspect('card')
  await carry('card',{subscription:null})
  check((await inspect('card')).subscription,null,'the integration API clears the subscription')
  await carry('card',{subscription:old})
  check([card.support.openTickets,card.billing.creditsMinor,card.billing.failedPayment],[1,1000,failedPayment],'a carried write keeps what the agent saved')

  // The three warnings reach the working list with their money, even without recorded terms.
  await add('cut','2054-01-20');await carry('cut',{subscription:{...old,arrMinor:1500000,change:{on:today(),fromArrMinor:2400000}}})
  await add('cancel','2054-01-22');await carry('cancel',{subscription:{...old,endsOn:'2054-01-22'}})
  const warned=await cohort('worklist'),row=(list,id)=>list.rows.find(r=>r.accountId===id)
  const shown=id=>{const r=row(warned,id);return r&&[r.currency,r.arrMinor,/USD [\d.]+/.exec(r.signals.map(s=>s.detail).join(' '))?.[0]]}
  check(['card','cut','cancel'].map(shown),[['USD',1200000,'USD 990.00'],['USD',1500000,'USD 24000.00'],['USD',1200000,'USD 12000.00']],'billing warnings carry money')

  // The same yes, approved by a person and recorded by the agent. The account
  // date differs from the contract end, as it can after separate writes.
  const pair=['person','agent']
  for(const id of pair){
   await add(id,'2054-01-12');const {renewalId}=await terms(id,'2054-01-10');await carry(id,{subscription:old})
   const {id:proposalId}=await write('renewal.prepare',{accountId:id,payload:{outcome:'renewed',reason:'Said yes',evidence:'Call',renewalId,resultArrMinor:1200000}})
   if(id==='person')await api('/proposals/'+proposalId+'/approve','POST',{});else await write('renewal.record',{accountId:id,proposalId})
  }
  const story=async()=>{
   const report=await cohort('decisions'),list=await cohort('worklist')
   const retention=content(await call('renewals.retention',{from:'2054-01-01',to:'2054-02-01'})).rows
   const forecast=(await api('/renewals/forecast?period=month&start=2054-01-01')).records
   const seen=[];for(const id of pair)seen.push([(await inspect(id)).decisions[0].billing.status,row(report,id)?.billing,row(list,id)?.signals.find(s=>/billing/.test(s.kind))?.kind,row(list,id)?.priority,
    retention.find(r=>r.accountId===id).bucket,forecast.find(r=>r.accountId===id).actualNativeMinor])
   const money=report.native[0]
   return {seen,totals:[money?.renewed,money?.awaitingBilling].map(v=>v?.arrMinor),counted:(await cohort('renewals')).numerator}
  }
  const both=(...facts)=>[facts,facts]
  check(await story(),{seen:both('awaiting','awaiting','awaiting-billing',4,'unresolved',null),totals:[0,2400000],counted:0},'awaiting billing')
  // This closed term is still on the worklist for a separate reason.
  // Neither its rank nor the amount awaiting confirmation can rely on a disputed price.
  instant+=1000
  await terms('agent','2054-01-10',1250000)
  const listed=await cohort('worklist'),review=row(listed,'agent')
  check([review.arrMinor,review.termMinor,review.priority,row(listed,'person').arrMinor],[null,null,4,1200000],'hold only the disputed rates on the worklist')
  check(review.signals.some(s=>s.kind==='contract-rate'),true,'explain why the closed term has no comparable rate')
  const totals=(await cohort('decisions')).native[0]
  check([totals.awaitingBilling.arrMinor,totals.confirmed.unresolvedSources,totals.confirmed.comparable],[1200000,1,0],'two different reasons for missing results')
  const evidence=(await api('/renewals/forecast?period=month&start=2054-01-01')).records.find(r=>r.accountId==='agent')
  check([evidence.approvedArrMinor,evidence.approvedSource,evidence.actualNativeMinor],[1200000,'Agent-recorded outcome Call',null],'retain the agent record even when its actual was already missing')
  instant+=1000
  await terms('agent','2054-01-10')
  check(await story(),{seen:both('awaiting','awaiting','awaiting-billing',4,'unresolved',null),totals:[0,2400000],counted:0},'restoring the price leaves the other check in force')
  for(const id of pair)await carry(id,{subscription:{...old,endsOn:'2054-01-10'}})
  check(await story(),{seen:both('contradicted','contradicted','billing-contradicts',1,'unresolved',null),totals:[0,2400000],counted:0},'contradicted by billing')
  instant=Date.parse('2054-01-10T12:00:00Z');await app.refresh()
  for(const id of pair)await carry(id,{subscription:old})
  check((await story()).seen,both('awaiting','awaiting','awaiting-billing',1,'unresolved',null),'still awaiting on the due day')
  for(const id of pair)await carry(id,{subscription:{...old,observedAt:today(),termStart:'2054-01-10',termEnd:'2055-01-10'}})
  check(await story(),{seen:both('confirmed','confirmed',undefined,undefined,'retained',1200000),totals:[2400000,0],counted:2},'confirmed by billing')
  const sources=(await api('/renewals/forecast?period=month&start=2054-01-01')).records
  check(pair.map(id=>/^Human/.test(sources.find(r=>r.accountId===id).actualSource)),[true,false],'an agent record is not called a human approval')

  // A published scorecard can call the account healthy. The failed payment still shows.
  await api('/scorecards/publish','POST',{revision:(await api('/scorecards')).revision,config:{name:'Support only',bands:{riskBelow:40,healthyAt:75},segments:[],
   measures:[{key:'support',name:'Open tickets',field:'support.openTickets',min:0,max:10,weight:1,direction:'lower',missing:'unknown'}]}})
  await app.scheduled('0 * * * *',instant)
  const calm=await cohort('worklist','2054-01-10','2054-04-01')
  check([(await inspect('card')).health.status,/USD 990\.00 open/.test(JSON.stringify(row(calm,'card')?.signals))],['healthy',true],'a failed payment shows under a healthy scorecard')

  // Erasure clears every held answer naming the customer, whichever read produced it.
  await app.refresh(hold)
  const held=[]
  for(const [name,args] of [['renewals.list',{}],['renewals.list',{cohort:{metric:'worklist',from:'2054-01-10',to:'2054-04-01'}}],['account.inspect',{accountId:'card'}],['renewals.list',{cohort:{metric:'decisions',from:'2054-01-01',to:'2054-01-11'}}]]){
   const id=(await call(name,args)).result._meta['com.runeditrun/error'].approval.id,path='/agents/api/approvals/'+id
   const {approval:{revision,summary_sha256}}=await (await app.request(path,{cookie:app.cookie})).json()
   assert.equal((await app.request(path+'/approve',{method:'POST',cookie:app.cookie,body:{revision,summary_sha256}})).status,200)
   held.push(id)
  }
  const naming=async word=>(await app.db.prepare('SELECT id FROM agent_door_approvals WHERE instr(result,?)>0').bind(word).all()).results.map(r=>held.indexOf(r.id)).sort()
  assert.deepEqual(await naming('Customer card'),[0,1,2])
  await api('/accounts/card','DELETE',{confirmation:'Customer card'})
  check(await naming('Customer card'),[],'no saved answer names the erased customer')
  check(await naming('Customer agent'),[3],'an answer about other customers stays')
  check((await app.db.prepare("SELECT count(*) AS n FROM agent_door_calls WHERE json_extract(outcome,'$.result.id')='card'").first()).n,0,'no saved receipt repeats its result')
 }finally{await app.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 // Print every comparison instead of stopping at the first difference.
 let wrong=0
 await joinedRenewalJourney((seen,expected,label)=>{
  let same=true;try{assert.deepEqual(seen,expected)}catch{same=false;wrong++}
  console.log((same?'ok   ':'WRONG')+' '+label+(same?'':'\n  seen     '+JSON.stringify(seen)+'\n  expected '+JSON.stringify(expected)))
 })
 process.exitCode=wrong?1:0
}
