import assert from 'node:assert/strict'
import {pairedWorker} from './cohort-journey.mjs'
import {content,rpc} from './retention-fixture.mjs'

const DAY=86400000,monday=Date.parse('2054-01-05T00:00:00Z'),day=n=>new Date(monday+n*DAY).toISOString().slice(0,10)
const NOTICE=/last days? to give notice/i

/** No agent says a word here. Each person still hears of the last notice days of their own customers, once, in time, and no longer than there is something to do. */
export async function noticeMailJourney(){
 const time={now:monday+7*3600000},clock=()=>time.now,app=await pairedWorker({clock,mailSink:true}),{api}=app
 try{
  const team=[['tess','Tess Nolan'],['kim','Kim Ortega']].map(([id,name])=>({id,role:'member',name,email:id+'@example.test',invite:1}))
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
  // The mails of one hour of one day: who got one, and which customers it names.
  const run=async(n,hour,jobs=1)=>{
   const seen=app.mails.length
   time.now=monday+n*DAY+hour*3600000
   await app.request('/health');await Promise.all(Array.from({length:jobs},()=>app.scheduled('0 * * * *',time.now)))
   return app.mails.slice(seen).filter(mail=>NOTICE.test(mail.subject)).map(mail=>({...mail,to:[mail.to].flat()[0].split('@')[0],names:[...mail.text.matchAll(/^Lab (\w+)$/gm)].map(([,id])=>id)}))
  }
  const heard=mails=>mails.map(({to,names})=>[to,...names]).sort()
  const rows=async()=>{
   await app.refresh()
   return content(await rpc(app,await app.signed('renewals.list'),'tools/call',{name:'buoy.renewals.list',arguments:{cohort:{metric:'notice_days',from:day(-14),to:day(14)}}})).cohort.rows
  }
  const told=async id=>(await rows()).find(row=>row.accountId===id)?.told

  assert.deepEqual(await told('nobody'),[],'The agent reads that nobody has been told, also of a day long before the term ends')
  assert.deepEqual(await run(0,7),[],'Nobody is mailed before the morning')
  const first=await run(0,8,2)
  assert.deepEqual(heard(first),[['kim','scoped'],['owner','nobody'],['tess','near','gone']],'Two jobs at once send each person one mail about their own customers')
  const to=name=>first.find(mail=>mail.to===name)
  assert.match(to('tess').subject,/^1 last day to give notice by Sat Jan 10, 2054: 1,200 EUR a year$/)
  assert.match(to('owner').text,/Nobody looks after this customer/)
  assert.doesNotMatch(to('kim').text+to('kim').subject+to('kim').html,/EUR|offer/i,'A profile without money reads the days only')
  assert.deepEqual(await told('near'),[{name:'Tess Nolan',on:day(0),mail:'accepted by the mail service'}])
  assert.deepEqual(await run(1,9),[])

  // Known only now, and too close to wait for Monday. The mail service refuses it, so nobody was told and the next day tries again.
  await customer('late',4,tess,30)
  app.setMailStatus(422)
  assert.deepEqual(heard(await run(2,9)),[['tess','late']])
  app.setMailStatus(200)
  assert.deepEqual([await told('late'),heard(await run(2,10)),heard(await run(3,9)),heard(await run(3,10))],[[],[],[['tess','late']],[]])
  // An answer ends it, a day already gone by is named once, and what is still open comes back next week.
  const answer=await api('/proposals','POST',{accountId:'near',kind:'renewal',payload:{renewalId:(await api('/renewals')).records.find(r=>r.accountId==='near').id,outcome:'renewed',resultArrMinor:120000,reason:'customer-confirmed',evidence:'Letter'}})
  await api('/proposals/'+answer.id+'/approve','POST',{})
  await api('/people/'+tess+'/away','POST',{coverId:people.find(p=>p.role==='owner').id,startsOn:day(7),endsOn:day(9)})
  const second=await run(7,8)
  assert.deepEqual(heard(second),[['owner','nobody','far']],'Who covers for a colleague reads their customers')
  assert.match(second[0].text,/You cover for Tess Nolan/)

  // The same list stands on the first page of each of them.
  const owner=await app.signIn('owner@example.test'),kimsOwn=await app.signIn('kim@example.test')
  const page=async(path,cookie)=>/<section[^>]*id="notice-days".*?<\/section>/s.exec(await (await app.request(path,{cookie})).text())?.[0]??''
  assert.match(await page('/app',owner),/Lab nobody.*Mailed to Harbour CS owner/s)
  assert.match(await page('/app/workspace',kimsOwn),/Lab scoped/)
  assert.doesNotMatch(await page('/app',kimsOwn),/EUR|Lab nobody|Lab far/)
 }finally{await app.close()}

 // Without mail the page is the only one that says it, and it says so.
 const silent=await pairedWorker({clock:()=>monday+9*3600000})
 try{
  await silent.api('/accounts','POST',{id:'alone',name:'Lab alone',renewalDate:day(65),noticeDays:60,renewalEvidence:'Signed order',billing:null,support:null})
  await silent.scheduled('0 * * * *',monday+9*3600000)
  assert.match(await (await silent.request('/app',{cookie:silent.cookie})).text(),/id="notice-days".*Mail is off here.*Lab alone.*in 5 days.*Nobody has been mailed about this day/s)
 }finally{await silent.close()}
}
