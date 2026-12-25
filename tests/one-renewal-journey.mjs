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
   // The file names the last day the customer paid for, also where billing knows only the day its next period starts.
   assert.deepEqual(exported.map(row=>row['Day comes from']+' '+new Date(Date.parse(row['Last covered day'])+(row['Day comes from']==='Stripe'?86400000:0)).toISOString().slice(0,10)).sort(),
    counted.map(r=>(r.dayFrom==='stripe'?'Stripe':'recorded contract')+' '+r.renewalDate).sort(),label+': the last covered day')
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
  for(const mail of mails){
   assert.ok((await press(mail,'response=replied')).status<400,'Both letters still take their answer')
   const {cohort:{rows}}=await done('renewals.list',{cohort:{metric:'worklist',from:today,to:day(90)}})
   assert.ok(rows.find(r=>r.renewalId===joined[0].id)?.signals.some(s=>s.kind==='message-answered'),'An answer to either letter reaches the working list')
  }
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
  // The owner's Today shows whom each held call is about and what it says, a confirmed year included.
  const waits=async(held,title,subject,...words)=>{
   assert.equal(code(held),'approval_required')
   const {tool,arguments:request}=held.result._meta['com.runeditrun/error'].business_request
   const {ask:shown}=await app.pull('native-approval-read',{manager:request.actor,approval:request.id,decision:request.decision})
   assert.deepEqual([tool,shown.title,shown.subject],['native_approval.reference',title,subject])
   const said=[shown.text,...shown.lines].join('\n')
   for(const text of words)assert.ok(said.includes(text),text+' in '+said)
  }
  await waits(await answer('birch','contract'),'Say whether a contract and a subscription are one agreement','Lab birch','The sum in the recorded contract is right.','Order birch, page 2')
  await waits(await call('account.contract',{...await recording('heath',plus(end,1),months(end,12),710000),datesConfirmed:true}),'Record signed recurring terms','Lab heath','whoever sent these terms confirmed it')
  const copies=async()=>(await app.db.prepare("SELECT count(*) AS kept FROM (SELECT saved FROM agent_door_approvals UNION ALL SELECT saved FROM agent_door_reviews) WHERE instr(saved,'Order birch, page 2')>0").first()).kept
  assert.ok(await copies()>0)
  await api('/accounts/birch','DELETE',{confirmation:'Lab birch'})
  assert.equal(await copies(),0)
 }finally{await app.close()}
}

/** One company paid in three currencies that keeps no exchange rate. Each book gives the same sum in each currency, and a sum in doubt stands in its own. */
export async function threeCurrenciesJourney({show=()=>{}}={}){
 const customers={},lab=await outreachMail({providerFetch:stripeEdge(customers)}),{app,api,ask}=lab
 const today=new Date().toISOString().slice(0,10),day=n=>plus(today,n)
 try{
  const done=async(name,args)=>{const answer=await ask('tools/call',{name:'buoy.'+name,arguments:args},SCOPES);assert.equal(code(answer),undefined,name+': '+JSON.stringify(answer.result?.content??answer.error));return answer.result.structuredContent}
  const end=months(day(3).slice(0,8)+'20',1),start=months(plus(end,1),-12),month=end.slice(0,8)+'01',forecast='/renewals/forecast?period=month&start='+month
  const signed=[['alder','GBP',900001],['birch','GBP',1200050],['coral','EUR',600025],['dune','USD',800099]]
  for(const id of [...signed.map(([id])=>id),'ember'])await done('account.save',{accountId:id,name:'Lab '+id,renewalDate:end,noticeDays:7,renewalEvidence:'Order '+id,idempotency_key:randomUUID()})
  for(const [id,currency,amountMinor] of signed)await done('account.contract',{accountId:id,accountRevision:(await done('account.inspect',{accountId:id})).revision,idempotency_key:randomUUID(),
   contract:{currency,contractStart:start,contractEnd:end,lines:[{product:'Service',quantity:1,amountMinor,frequency:'annual',entitlements:'One'}],source:{reference:'Order '+id,confirmedOn:day(-1)}}})
  // The same agreement once more, another sum, another currency, and one that only billing knows.
  const billed=Object.entries({alder:['gbp',900001],birch:['gbp',1350075],coral:['usd',650033],ember:['eur',360011]})
  for(const [id,[currency,amount]] of billed)customers['cus-'+id]=[{id:'sub-'+id,start:months(plus(end,1),-12),end:plus(end,1),amount,currency}]
  const billing='/billing/'+(await api('/connections','POST',{name:'Lab subscriptions',key:billingFixtureKey})).id
  for(const [id] of billed){const {token}=await api(billing+'/bindings/preview','POST',{customerId:'cus-'+id,accountId:id});await api(billing+'/bindings','POST',{token})}
  for(const _ of billed)await api(billing+'/sync','POST',{})
  // A saved offer at another price changes no figure of what is paid now.
  const dune=(await api('/renewals')).records.find(r=>r.accountId==='dune')
  await api('/renewals/'+dune.id+'/paperwork','PUT',{revision:dune.revision,item:'offer',value:{decision:'offer',amountMinor:955055,frequency:'annual',months:12},reference:'Price review'})

  const books=async()=>{
   const add=(rows,currency,minor)=>rows.reduce((all,row)=>({...all,[currency(row)]:(all[currency(row)]??0)+minor(row)}),{}),of=(currencies,key)=>Object.fromEntries(currencies.filter(c=>c[key]).map(c=>[c.currency,c[key]]))
   const list=(await api('/renewals')).records,staff=(await api(forecast)).summary,agent=(await done('renewals.forecast',{period:'month',start:month})).summary
   const read=(await Promise.all(['alder','birch','coral','dune','ember'].map(accountId=>done('account.inspect',{accountId})))).flatMap(a=>a.renewals)
   const [head,...file]=csvRows(await (await app.request('/api/buoy/company-files/renewals.csv',{cookie:app.cookie})).text()),rows=file.map(row=>Object.fromEntries(head.map((name,i)=>[name,row[i]])))
   const minor=text=>Math.round(Number(text)*100),asked=(rows,questions)=>add(rows.filter(r=>r.counted).flatMap(questions),q=>q.billed.currency,q=>q.billed.arrMinor)
   return {
    expected:{list:add(list.filter(r=>r.counted),r=>r.currency,r=>r.expectedArrMinor),page:of(staff.currencies,'expectedMinor'),agent:of(agent.currencies,'expectedMinor'),accounts:add(read.filter(r=>r.counted),r=>r.currency,r=>r.arrMinor),export:add(rows.filter(r=>r.Counted==='yes'),r=>r.Currency,r=>minor(r['Amount a year before']))},
    doubt:{list:asked(list,r=>r.questions),page:of(staff.currencies,'inQuestionMinor'),agent:of(agent.currencies,'inQuestionMinor'),export:add(rows.filter(r=>r.Counted==='yes'&&r['Sum in doubt']).map(r=>r['Sum in doubt'].split(' ')),([currency])=>currency,([,amount])=>minor(amount))},
   }
  }
  const agree=async(label,expected)=>{
   const seen=await books();show(label,seen)
   for(const [figure,all] of Object.entries(seen))for(const [name,book] of Object.entries(all))assert.deepEqual(book,expected[figure],label+', '+figure+': '+name)
   const page=await (await app.request('/app/forecast?period=month&start='+month,{cookie:app.cookie})).text()
   for(const words of expected.words)assert.ok(page.includes(words),label+', the page says '+words)
   return page
  }
  await agree('asked',{expected:{GBP:2100051,EUR:960036,USD:800099},doubt:{GBP:1350075,USD:650033},
   words:['£21,000.51 a year expected','£13,500.75 a year is <a href="#forecast-questions">in doubt</a>','€9,600.36 a year expected','$8,000.99 a year expected','$6,500.33 a year is <a href="#forecast-questions">in doubt</a>','£13,500.75 and $6,500.33 a year stands in none']})
  // One is the same agreement at the sum billed, in the currency billed. The other is a second one.
  for(const [accountId,answer] of [['coral','stripe'],['birch','two']])await done('renewal.agreement',{accountId,accountRevision:(await done('account.inspect',{accountId})).revision,subscriptionId:'sub-'+accountId,answer,evidence:'Order '+accountId+', page 2',idempotency_key:randomUUID()})
  const page=await agree('answered',{expected:{GBP:3450126,EUR:360011,USD:1450132},doubt:{},words:['£34,501.26 a year expected','€3,600.11 a year expected','$14,501.32 a year expected']})
  assert.doesNotMatch(page,/id="forecast-questions"/)
 }finally{await app.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const show=(label,value)=>console.log(label+' '+JSON.stringify(value))
 await Promise.all([oneRenewalJourney({show}),threeCurrenciesJourney({show})])
}
