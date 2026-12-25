import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {billingFixtureKey} from './billing-fixture.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {outreachMail} from './outreach-mail-fixture.mjs'
import {content,rpc} from './retention-fixture.mjs'
import {stripeEdge} from './stripe-edge.mjs'

const DAY=86400000,monday=Date.parse('2054-01-05T00:00:00Z'),day=n=>new Date(monday+n*DAY).toISOString().slice(0,10)
const NOTICE=/give notice/i

export async function noticeMailJourney(){
 await Promise.all([weekly(),backlog(),withoutMail(),billedNotice()])
}

/** No agent says a word here. Each person still hears of the last notice days of their own customers, once, in time, and no longer than there is something to do. */
async function weekly(){
 const time={now:monday+7*3600000},clock=()=>time.now,app=await pairedWorker({clock,mailSink:true})
 try{
  // A session ends after a week of the test's clock, so the owner signs in again.
  let owner=app.cookie,kimsOwn
  const signIn=async()=>{owner=await app.signIn('owner@example.test');kimsOwn=await app.signIn('kim@example.test')}
  const api=async(path,method='GET',body)=>{
   const response=await app.request('/api/buoy'+path,{cookie:owner,method,body})
   assert.ok(response.ok,method+' '+path+' returned '+response.status)
   return response.json()
  }
  const team=[['tess','Tess Nolan'],['kim','Kim Ortega'],['gil','Gil Fox']].map(([id,name])=>({id,role:'member',name,email:id+'@example.test',invite:1}))
  await app.setTeam(team)
  for(const {email} of team)await app.signIn(email)
  const {people}=await api('/state'),person=name=>people.find(p=>p.displayName===name).id,tess=person('Tess Nolan'),kim=person('Kim Ortega')
  // Kim's profile covers only their own customers and no money.
  await api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId:kim,roleId:'support',scope:{kind:'own'},commercial:'none'})
  const customer=async(id,notice,ownerId,noticeDays=60)=>{
   await api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(notice+noticeDays),noticeDays,renewalEvidence:'Signed order',billing:null,support:null})
   const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
   await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'EUR',contractStart:day(notice+noticeDays-364),contractEnd:day(notice+noticeDays),
    lines:[{product:'Service',quantity:1,amountMinor:120000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed order',confirmedOn:day(-30)}}})
   if(ownerId)await api('/accounts/'+id+'/owner','PUT',{ownerId})
  }
  await customer('near',5,tess);await customer('nobody',12,null,300);await customer('gone',-3,tess);await customer('scoped',6,kim);await customer('far',20,tess)
  // An earlier version could name somebody who signs in as a customer. They are no colleague: they read nothing, act on nothing and get no work.
  const gil=person('Gil Fox'),gils=await app.signIn('gil@example.test');await customer('guest',13,gil,300)
  await app.db.prepare("INSERT INTO buoy_portal_recipients(operator_id,email) VALUES(?,'gil@example.test')").bind(gil).run()
  assert.deepEqual(await Promise.all([['/renewals'],['/notice-days'],['/tasks/any/complete','POST',{outcome:'Done'}]].map(async([path,method='GET',body])=>(await app.request('/api/buoy'+path,{cookie:gils,method,body})).status)),[403,403,403])
  assert.ok((await app.request('/api/buoy/accounts/near/owner',{cookie:owner,method:'PUT',body:{ownerId:gil}})).status>=400,'Nobody can give them a customer now')
  // Terms without a day to give notice. The first ones end soon, one goes on by itself, and the rest come near in later weeks.
  const paper=async(id,item,value)=>{const row=(await api('/renewals')).records.find(r=>r.accountId===id);await api('/renewals/'+row.id+'/paperwork','PUT',{revision:row.revision,item,value,reference:'Signed order'})}
  for(const [id,ends,ownerId] of [['stops',40,null],['ends',59,kim],['renews',45,null],['later',62,null],['answered',70,null]])await customer(id,ends,ownerId,null)
  await paper('renews','autoRenew',true);await paper('stops','autoRenew',false)
  // The mails of one hour of one day: who got one, and which customers it names.
  const run=async(n,hour,jobs=1)=>{
   const seen=app.mails.length
   time.now=monday+n*DAY+hour*3600000
   await app.request('/health');await Promise.all(Array.from({length:jobs},()=>app.scheduled('0 * * * *',time.now)))
   return app.mails.slice(seen).filter(mail=>NOTICE.test(mail.subject)).map(mail=>({...mail,to:[mail.to].flat()[0].split('@')[0],names:[...mail.text.matchAll(/^Lab (\w+)$/gm)].map(([,id])=>id)}))
  }
  const heard=mails=>mails.map(({to,names})=>[to,...names]).sort()
  const rows=async(until=14)=>{
   await app.refresh()
   return content(await rpc(app,await app.signed('renewals.list'),'tools/call',{name:'buoy.renewals.list',arguments:{cohort:{metric:'notice_days',from:day(until-28),to:day(until)}}})).cohort.rows
  }
  const told=async id=>(await rows()).find(row=>row.accountId===id)?.told

  assert.deepEqual(await told('nobody'),[],'The agent reads that nobody has been told, also of a day long before the term ends')
  assert.deepEqual(await run(0,7),[],'Nobody is mailed before the morning')
  const first=await run(0,8,2)
  assert.deepEqual(heard(first),[['kim','scoped','ends'],['owner','nobody','guest','stops'],['tess','near','gone']],'Two jobs at once send each person one mail about their own customers')
  const to=name=>first.find(mail=>mail.to===name)
  assert.match(to('tess').subject,/^1 last day to give notice by Sat Jan 10, 2054: 1,200 EUR a year$/)
  assert.match(to('owner').text,/Nobody looks after this customer.*Gil Fox is recorded for this customer, but signs in as a customer and is no colleague\./s)
  assert.doesNotMatch(to('kim').text+to('kim').subject+to('kim').html,/EUR|offer/i,'A profile without money reads the days only')
  assert.match(to('owner').text,/Lab stops\n.*end on Sat Feb 14, 2054, in 40 days.*\n1,200 EUR a year\.\nThey do not renew themselves/)
  assert.match(to('kim').text,/Lab ends\n.*end on Thu Mar 5, 2054, in 59 days/)
  assert.deepEqual((await rows(60)).filter(row=>['stops','ends','later'].includes(row.accountId)),[],'The agent’s list holds days to give notice alone')
  assert.deepEqual(await told('near'),[{name:'Tess Nolan',on:day(0),mail:'accepted by the mail service'}])
  assert.deepEqual(await run(1,9),[])

  // Known only now, and too close to wait for Monday. The mail service refuses it, so nobody was told and the next day tries again.
  await customer('late',4,tess,30)
  app.setMailStatus(422)
  assert.deepEqual(heard(await run(2,9)),[['tess','late']])
  app.setMailStatus(200)
  assert.deepEqual([await told('late'),heard(await run(2,10)),heard(await run(3,9)),heard(await run(3,10))],[[],[],[['tess','late']],[]])
  // An answer ends it, a day already gone by is named once, and what is still open comes back next week.
  for(const accountId of ['near','answered']){
   const answer=await api('/proposals','POST',{accountId,kind:'renewal',payload:{renewalId:(await api('/renewals')).records.find(r=>r.accountId===accountId).id,outcome:'renewed',resultArrMinor:120000,reason:'customer-confirmed',evidence:'Letter'}})
   await api('/proposals/'+answer.id+'/approve','POST',{})
  }
  await api('/people/'+tess+'/away','POST',{coverId:people.find(p=>p.role==='owner').id,startsOn:day(7),endsOn:day(9)})
  const second=await run(7,8)
  assert.deepEqual(heard(second),[['owner','nobody','guest','far','later']],'Who covers for a colleague reads their customers, and terms that just end are named once')
  assert.match(second[0].text,/You cover for Tess Nolan/)

  // The same list stands on the first page of each of them.
  await signIn()
  const page=async(path,cookie)=>/<section[^>]*id="notice-days".*?<\/section>/s.exec(await (await app.request(path,{cookie})).text())?.[0]??''
  assert.match(await page('/app',owner),/Lab nobody.*Mailed to Harbour CS owner/s)
  assert.match(await page('/app',owner),/<details><summary>2 contracts end soon.*Lab stops.*Mailed to Harbour CS owner.*Lab later/s)
  assert.match(await page('/app/workspace',kimsOwn),/Lab ends.*Mailed to Kim Ortega.*Lab scoped/s)
  assert.doesNotMatch(await page('/app',kimsOwn),/EUR|Lab nobody|Lab far/)

  // Kim asks for no mail. The owner reads of their customers instead, and once the owner asks for none either, both pages say so.
  const stop=id=>app.db.prepare("INSERT INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at) VALUES(?,NULL,?,'2054-01-13T00:00:00.000Z')")
   .bind(createHash('sha256').update('mail-address:'+id+'@example.test').digest('hex'),JSON.stringify({from:'told',at:'2054-01-13'})).run()
  await customer('quiet',14,kim,30);await stop('kim')
  const third=await run(14,8);await signIn()
  assert.deepEqual(heard(third),[['owner','quiet'],['tess','far']])
  assert.match(third.find(mail=>mail.to==='owner').text,/Lab quiet\n.*today.*\n.*1,200 EUR.*Kim Ortega looks after this customer and asked for no mail\./s)
  assert.match(await page('/app/workspace',kimsOwn),/You asked for no mail.*Lab quiet/s)
  await stop('owner');await customer('hush',24,kim,30)
  assert.deepEqual(await run(21,8),[]);await signIn()
  const hush=(await rows(30)).find(row=>row.accountId==='hush')
  assert.deepEqual([hush.goesTo,hush.why,hush.told],[null,'Harbour CS owner asked for no mail, so nobody is mailed about this day.',[]])
  assert.match(await page('/app',owner),/You asked for no mail.*Kim Ortega looks after this customer and asked for no mail\. Nobody has been mailed/s)

  // Terms that are corrected keep one renewal. Only the day of the corrected ones is told.
  await app.db.prepare('DELETE FROM buoy_mail_optouts').run()
  await customer('fixed',33,tess,30)
  const {revision}=(await api('/state')).accounts.find(a=>a.id==='fixed')
  await api('/accounts/fixed/contract','POST',{revision,contract:{currency:'EUR',contractStart:day(33+30-364),contractEnd:day(70),corrects:day(33+30-364),
   lines:[{product:'Service',quantity:1,amountMinor:90000,frequency:'annual',entitlements:'One'}],source:{reference:'Corrected order',confirmedOn:day(-30)}}})
  const corrected=(await run(28,8)).filter(mail=>mail.names.includes('fixed'));await signIn()
  assert.deepEqual(corrected.map(({to,text})=>[to,text.match(/Lab fixed/g).length,/900 EUR/.test(text),text.includes('Feb 14')]),[['tess',1,true,true]])

  // One switch ends the weekly mail for everybody. The pages and the agent say so, and saving the other timing leaves it off.
  const timing={remindDaysBefore:1,escalateAfterDays:1,timeZone:null}
  await customer('switch',37,tess,30)
  const form=new URLSearchParams({action:'task-timing',remindDaysBefore:'1',escalateAfterDays:'1',timeZone:'',noticeMail:'off'})
  assert.ok((await app.dispatch(new Request(app.origin+'/app',{method:'POST',headers:{cookie:owner,origin:app.origin},body:form}))).status<400)
  assert.equal((await api('/settings/tasks','PUT',timing)).tasks.noticeMail,false)
  assert.deepEqual(await run(35,8),[]);await signIn()
  assert.match(await page('/app',owner),/weekly mail about them is switched off/)
  assert.equal((await rows(40)).find(row=>row.accountId==='switch').why,'The weekly mail is switched off here.')
  await api('/settings/tasks','PUT',{...timing,noticeMail:true})
  assert.deepEqual((await run(35,9)).filter(mail=>mail.to==='tess').map(mail=>mail.names.includes('switch')),[true])
 }finally{await app.close()}
}

/** The first mail after an update names what is ahead, then up to a hundred in all, and the rest a week later. Ended terms are over. */
async function backlog(){
 const time={now:monday+7*3600000},clock=()=>time.now,old=await pairedWorker({clock,mailSink:true})
 try{
  const save=(id,ends)=>old.api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(ends),noticeDays:60,renewalEvidence:'Signed order',billing:null,support:null})
  await Promise.all([...Array.from({length:120},(_,n)=>save('past'+n,5+n%50)),save('ahead',70),save('ended',-10)])
  const mails=async(n,hour)=>{
   const seen=old.mails.length
   time.now=monday+n*DAY+hour*3600000
   await old.request('/health');await old.scheduled('0 * * * *',time.now)
   return old.mails.slice(seen).filter(mail=>NOTICE.test(mail.subject)).map(({text})=>({names:[...text.matchAll(/^Lab (\w+)$/gm)].map(([,id])=>id),more:/(\d+) more are in/.exec(text)?.[1]}))
  }
  const [first,...others]=await mails(0,8)
  assert.deepEqual([others.length,first.names.length,first.names[0],first.more],[0,100,'ahead','21'])
  assert.deepEqual([await mails(0,9),await mails(1,8),await mails(4,8)],[[],[],[]])
  const [rest]=await mails(7,8),again=rest.names.filter(name=>first.names.includes(name))
  assert.deepEqual([again,[...first.names,...rest.names].includes('ended')],[['ahead'],false])
 }finally{await old.close()}
}

/** Without mail the page is the only one that says it, and it says so. */
async function withoutMail(){
 const silent=await pairedWorker({clock:()=>monday+9*3600000})
 try{
  for(const [id,ends,noticeDays] of [['alone',65,60],['plain',50,null]])await silent.api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(ends),noticeDays,renewalEvidence:'Signed order',billing:null,support:null})
  await silent.scheduled('0 * * * *',monday+9*3600000)
  assert.match(await (await silent.request('/app',{cookie:silent.cookie})).text(),/id="notice-days".*Mail is off here.*Lab alone.*in 5 days.*Nobody has been mailed about this day.*1 contract ends soon.*Lab plain.*Nobody has been mailed about this contract/s)
 }finally{await silent.close()}
}

/** Contracts that Stripe bills too. Each agreement is named once, with its own sum, and a sum in doubt as one. */
async function billedNotice(){
 const customers={},lab=await outreachMail({providerFetch:stripeEdge(customers)}),{app,api,notices,tool}=lab
 try{
  const at=n=>new Date(lab.time.now+n*DAY).toISOString().slice(0,10)
  const save=async(id,renewalDate,noticeDays,terms)=>{
   await api('/accounts','POST',{id,name:'Lab '+id,renewalDate:at(renewalDate),noticeDays,renewalEvidence:'Signed order',billing:null,support:null})
   if(!terms)return
   const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
   await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'EUR',contractStart:at(terms-364),contractEnd:at(terms),
    lines:[{product:'Service',quantity:1,amountMinor:120000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed order',confirmedOn:at(-300)}}})
  }
  // The same sum, another currency, terms far off beside a monthly bill, and a date alone beside one. A bill that runs on by itself has no end to name.
  await save('same',65,60,65);await save('doubt',65,60,65);await save('long',190,195,200);await save('sheet',200,195);await save('runs',40,null)
  const yearly=(id,currency,amount)=>[{id:'sub-'+id,start:at(66-365),end:at(66),amount,currency}],monthly=(id,amount)=>[{id:'sub-'+id,start:at(-10),end:at(20),amount,interval:'month'}]
  Object.assign(customers,{'cus-same':yearly('same','eur',120000),'cus-doubt':yearly('doubt','gbp',1350000),'cus-long':monthly('long',20000),'cus-sheet':monthly('sheet',30000),'cus-runs':monthly('runs',5000)})
  const billing='/billing/'+(await api('/connections','POST',{name:'Lab subscriptions',key:billingFixtureKey})).id
  for(const id of ['same','doubt','long','sheet','runs']){const {token}=await api(billing+'/bindings/preview','POST',{customerId:'cus-'+id,accountId:id});await api(billing+'/bindings','POST',{token})}
  for(let n=0;n<5;n++)await api(billing+'/sync','POST',{})
  const renewals=(await api('/renewals')).records
  assert.deepEqual(['long','sheet'].map(id=>renewals.filter(r=>r.accountId===id).map(r=>r.sourceKind)),[['stripe-test'],['stripe-test']],'Only the billed period is open yet')
  const {cohort}=await tool('buoy.renewals.list',{cohort:{metric:'notice_days',from:at(0),to:at(14)}})
  assert.deepEqual(cohort.rows.map(({accountId,day,currency,yearlyMinor,inDoubt})=>[accountId,day,currency,yearlyMinor,...inDoubt.map(row=>row.yearlyMinor+' '+row.currency)]),
   [['doubt',at(5),'EUR',120000,'1350000 GBP'],['long',at(5),'EUR',120000,'240000 USD'],['same',at(5),'EUR',120000],['sheet',at(5),'USD',360000]])
  const work=(await tool('buoy.renewals.list',{cohort:{metric:'worklist',from:at(0),to:at(30)}})).cohort.rows
  for(const id of ['long','sheet'])assert.equal(work.filter(row=>row.accountId===id&&row.signals.some(({kind})=>kind==='notice-ends')).length,1,id)

  const offset=((12-new Date(lab.time.now).getUTCHours()+36)%24)-12
  await api('/settings/tasks','PUT',{remindDaysBefore:1,escalateAfterDays:2,timeZone:offset?`Etc/GMT${offset>0?'-':'+'}${Math.abs(offset)}`:'UTC'})
  await app.scheduled('0 * * * *',lab.time.now)
  const sent=notices.filter(mail=>NOTICE.test(mail.subject))
  assert.deepEqual([sent.length,sent[0].subject.split(': ')[1],[...sent[0].text.matchAll(/^Lab (\w+)$/gm)].map(([,id])=>id)],[1,'3,600 EUR + 3,600 USD a year',['doubt','long','same','sheet']])
  assert.match(sent[0].text,/In doubt and in no sum here: 13,500 GBP a year, billed by Stripe subscription sub-doubt\./)
 }finally{await app.close()}
}
