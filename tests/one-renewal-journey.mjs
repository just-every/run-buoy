// One invented company whose agreements are recorded twice, corrected late or typed wrong.
// Whatever shows its renewals must count each of them once and give the same sum to the cent.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {csvRows} from '../src/buoy/migrate/csv.ts'
import {heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {billingFixtureKey} from './billing-fixture.mjs'
import {outreachMail} from './outreach-mail-fixture.mjs'
import {code} from './retention-fixture.mjs'
import {stripeEdge} from './stripe-edge.mjs'

const SCOPES='renewals.list renewals.forecast account.inspect account.save account.contract'
const plus=(day,days)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10)
const months=(day,count)=>{const at=new Date(day);return new Date(Date.UTC(at.getUTCFullYear(),at.getUTCMonth()+count,at.getUTCDate())).toISOString().slice(0,10)}
const total=(rows,key)=>rows.reduce((sum,row)=>sum+(row[key]??0),0)

export async function oneRenewalJourney({show=()=>{}}={}){
 const customers={},lab=await outreachMail({providerFetch:stripeEdge(customers)}),{app,api,ask,mails,values,attempt,customer,settings,press}=lab
 const today=new Date().toISOString().slice(0,10),day=n=>plus(today,n)
 try{
  const call=(name,args)=>ask('tools/call',{name:'buoy.'+name,arguments:args},SCOPES)
  const done=async(name,args)=>{const answer=await call(name,args);assert.equal(code(answer),undefined,name+': '+JSON.stringify(answer.result?.content??answer.error));return answer.result.structuredContent}
  const inspect=accountId=>done('account.inspect',{accountId}),keyed=args=>({...args,idempotency_key:randomUUID()})
  const save=(accountId,renewalDate)=>done('account.save',keyed({accountId,name:'Lab '+accountId,renewalDate,noticeDays:7,renewalEvidence:'Order '+accountId}))
  const recording=async(id,contractStart,contractEnd,amountMinor,extra)=>keyed({accountId:id,accountRevision:(await inspect(id)).revision,contract:{currency:'USD',contractStart,contractEnd,
   lines:[{product:'Service',quantity:1,amountMinor,frequency:'annual',entitlements:'One'}],source:{reference:'Order '+id,confirmedOn:day(-1)},...extra}})
  const terms=async(...args)=>done('account.contract',await recording(...args))
  // Every yearly agreement ends on the same 20th. Its billing period ends on the day after.
  const end=months(day(3).slice(0,8)+'20',1),start=months(plus(end,1),-12),month=end.slice(0,8)+'01'

  // The list, the forecast page, the agent's forecast, its account reads and the export, each added up on its own.
  const story=async(label,expected)=>{
   const list=(await api('/renewals')).records,pages=[],answers=[]
   for(const from of new Set(list.map(r=>r.renewalDate.slice(0,8)+'01'))){
    pages.push((await api('/renewals/forecast?period=month&start='+from)).summary)
    answers.push((await done('renewals.forecast',{period:'month',start:from})).summary)
   }
   const counted=list.filter(r=>r.counted),read=(await Promise.all([...new Set(list.map(r=>r.accountId))].map(inspect))).flatMap(a=>a.renewals).filter(r=>r.counted)
   const [head,...file]=csvRows(await (await app.request('/api/buoy/company-files/renewals.csv',{cookie:app.cookie})).text())
   const exported=file.map(row=>Object.fromEntries(head.map((name,i)=>[name,row[i]]))).filter(row=>row.Counted==='yes')
   const books={list:[counted.length,total(counted,'expectedArrMinor')],page:[total(pages,'count'),total(pages,'expectedUsdMinor')],agent:[total(answers,'count'),total(answers,'expectedUsdMinor')],
    accounts:[read.length,total(read,'arrMinor')],export:[exported.length,exported.reduce((sum,row)=>sum+Math.round(Number(row['Amount a year before'])*100),0)]}
   const doubt=[total(pages,'inQuestionUsdMinor'),total(answers,'inQuestionUsdMinor')]
   show(label,{...books,doubt})
   for(const [name,book] of Object.entries(books))assert.deepEqual(book,expected.slice(0,2),label+': '+name)
   assert.deepEqual(doubt,[expected[2],expected[2]],label+': the sum in doubt')
   return list
  }

  for(const [id,amount] of [['alder',900000],['birch',1200000],['coral',600000],['dune',800000],['fjord',500000]]){await save(id,end);await terms(id,start,end,amount)}
  await save('ember',end)
  const yearly=(id,amount,until=plus(end,1))=>[{id:'sub-'+id,start:months(until,-12),end:until,amount}]
  Object.assign(customers,{'cus-alder':yearly('alder',900000),'cus-birch':yearly('birch',1350000),'cus-dune':yearly('dune',240000,plus(end,3)),'cus-ember':yearly('ember',360000,end),
   'cus-coral':[{id:'sub-coral',start:months(plus(end,1),-1),end:plus(end,1),amount:50000,interval:'month'}]})
  const billing='/billing/'+(await api('/connections','POST',{name:'Lab subscriptions',key:billingFixtureKey})).id,billed=['alder','birch','coral','dune','ember']
  const sync=async()=>{for(const _ of billed)await api(billing+'/sync','POST',{})}
  for(const id of billed){const {token}=await api(billing+'/bindings/preview','POST',{customerId:'cus-'+id,accountId:id});await api(billing+'/bindings','POST',{token})}
  await sync()

  // The same sum on the same days is one agreement, billed by year or by month. Anything else is asked, beside the figures.
  const sure=900000+600000+500000+360000
  await story('asked',[6,sure+1200000+800000,1350000+240000])
  const counted=async id=>(await inspect(id)).renewals.find(r=>r.counted),alder=await counted('alder'),ember=await counted('ember')
  assert.deepEqual([alder.sumFrom,alder.dayFrom,ember.sumFrom,ember.dayFrom],['contract','contract','stripe','stripe'])
  assert.match(alder.basis,/One agreement with Stripe subscription sub-alder, counted once/)
  const page=await (await app.request('/app/forecast?period=month&start='+month,{cookie:app.cookie})).text(),questions=page.slice(page.indexOf('id="forecast-questions"'))
  assert.ok(['Lab birch','13,500','Lab dune','2,400'].every(text=>questions.includes(text)),questions.slice(0,3000))
  const {cohort}=await done('renewals.list',{cohort:{metric:'worklist',from:today,to:day(90)}})
  assert.deepEqual(cohort.rows.filter(r=>r.signals.some(s=>s.kind==='one-agreement-or-two')).map(r=>r.accountId).sort(),['birch','dune'])

  // The agent answers one from the signed order, the owner answers the other beside the forecast.
  const answer=async(id,choice)=>call('renewal.agreement',keyed({accountId:id,accountRevision:(await inspect(id)).revision,subscriptionId:'sub-'+id,answer:choice,evidence:'Order '+id+', page 2'}))
  assert.equal(code(await answer('birch','stripe')),undefined)
  const form=new URLSearchParams({action:'renewal-agreement',accountId:'dune',revision:(await inspect('dune')).revision,subscriptionId:'sub-dune',answer:'two',evidence:'Two signed orders'})
  const posted=await app.dispatch(new Request(app.origin+'/app/forecast?period=month&start='+month,{method:'POST',headers:{cookie:app.cookie,origin:app.origin},body:form}))
  assert.ok(posted.status<400,await posted.text())
  const settled=sure+1350000+800000+240000
  await story('answered',[7,settled,0])
  const birch=await counted('birch')
  assert.deepEqual([birch.renewalDate,birch.arrMinor,birch.sumFrom,birch.dayFrom],[end,1350000,'stripe','contract'])
  // Another billing read, the hourly job and restated terms leave the answer standing.
  await sync();await app.scheduled('0 * * * *',Date.now());await terms('birch',start,end,1250000)
  await story('later',[7,settled,0])

  // Two renewals of one customer, each with a letter, become one when the terms are corrected.
  await settings()
  const gale=await customer('gale'),early=await attempt(gale)
  await terms('gale',day(31),day(60),1200000)
  const second=(await api('/renewals')).records.find(r=>r.accountId==='gale'&&r.id!==gale.id)
  await api('/renewals/'+second.id,'PUT',{revision:second.revision,stage:second.stage,ownerId:null,forecast:'at-risk',riskReasons:['Asked for a lower price']})
  await values(gale.contactId,'gale',{email:'gale@customer.example.test',renewal_outreach:second.id+':check-in'})
  const late=await attempt({...gale,id:second.id})
  assert.deepEqual([early.result.status,late.result.status,mails.length],['accepted','accepted',2])
  await terms('gale',day(31),day(60),1200000,{corrects:day(-335)})
  const joined=(await story('joined',[8,settled+1200000,0])).filter(r=>r.accountId==='gale')
  assert.equal(joined.length,1)
  for(const remark of ['Quiet since May','Asked for a lower price'])assert.ok(joined[0].riskReasons.includes(remark),remark)
  for(const mail of mails)assert.ok((await press(mail,'response=replied')).status<400,'Both letters still take their answer')
  assert.deepEqual((await app.db.prepare('SELECT response FROM buoy_outreach WHERE ? IN (renewal_id,joined_id)').bind(joined[0].id).all()).results,[{response:'replied'},{response:'replied'}])
  const again=await attempt({...gale,id:joined[0].id})
  assert.deepEqual([typeof again.result,mails.length],['string',2],'One renewal sends one letter')

  // The right paper with the wrong year: the question comes before anything is saved.
  await save('heath',end)
  const wrong=await call('account.contract',await recording('heath',plus(end,1),months(end,12),700000))
  assert.match(JSON.stringify(wrong.result.content),/exactly one year later than the renewal date/)
  await terms('heath',start,end,700000)
  const typed=settled+1200000+700000
  await story('typed',[9,typed,0])

  // One of two equal subscriptions ends after somebody worked on it. What they wrote goes to the contract recorded later.
  await save('pine',end);billed.push('pine')
  customers['cus-pine']=['a','b'].flatMap(name=>yearly('pine-'+name,650000))
  const {token}=await api(billing+'/bindings/preview','POST',{customerId:'cus-pine',accountId:'pine'});await api(billing+'/bindings','POST',{token});await sync()
  const twin=(await api('/renewals')).records.find(r=>r.sourceSubscriptionId==='sub-pine-b')
  await api('/renewals/'+twin.id,'PUT',{revision:twin.revision,stage:twin.stage,ownerId:null,forecast:'at-risk',riskReasons:['Buyer left']})
  customers['cus-pine'].pop();await sync();await terms('pine',start,end,650000);await app.scheduled('0 * * * *',Date.now())
  const pine=(await story('two subscriptions',[10,typed+650000,0])).filter(r=>r.accountId==='pine')
  assert.deepEqual(pine.map(r=>[r.id,r.forecast,r.riskReasons.includes('Buyer left')]),[[twin.id,'at-risk',true]])

  // Erasing a customer closes an answer that waits for a person, and clears its words.
  await app.refresh(heldPolicy())
  assert.equal(code(await answer('birch','contract')),'approval_required')
  const copies=async()=>(await app.db.prepare("SELECT count(*) AS kept FROM (SELECT saved FROM agent_door_approvals UNION ALL SELECT saved FROM agent_door_reviews) WHERE instr(saved,'Order birch, page 2')>0").first()).kept
  assert.ok(await copies()>0)
  await api('/accounts/birch','DELETE',{confirmation:'Lab birch'})
  assert.equal(await copies(),0)
 }finally{await app.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 await oneRenewalJourney({show:(label,value)=>console.log(label+' '+JSON.stringify(value))})
