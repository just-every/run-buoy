import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {csvRows} from '../src/buoy/migrate/csv.ts'
import {code,rpc} from './retention-fixture.mjs'
import {mailAllowed,outreachMail} from './outreach-mail-fixture.mjs'
import {publishPlay} from './signed-play-publication.mjs'

const replied='response=replied',stop='response=stop'
/** A customer who asks to be contacted is found and answered, whoever owns the account by then. */
export async function contactRequestJourney(){
 const lab=await outreachMail()
 const {app,api,owner,mails,notices,time,ask,tool,values,customer,attempt,link,press,settings}=lab
 // The reply link carries no lab time, so an ordinary request brings the new moment to the app.
 const tick=async()=>{time.now+=1000;await app.request('/health')}
 const as=cookie=>async(path,method='GET',body)=>{const response=await app.request('/api/buoy'+path,{cookie,method,body});return {status:response.status,...await response.json()}}
 const page=async(path,cookie=app.cookie)=>{const response=await app.request(path,{cookie});return {status:response.status,html:await response.text()}}
 const submit=async(path,cookie,fields)=>{
  const response=await app.dispatch(new Request(app.origin+path,{method:'POST',redirect:'manual',headers:{origin:app.origin,cookie,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields).toString()}))
  return {status:response.status,location:response.headers.get('location'),html:await response.text()}
 }
 const person=async(name,role='member')=>{
  const email=name.toLowerCase()+'@staff.example.test',before=mails.length
  assert.ok((await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email,displayName:name,role}})).ok)
  const token=mails.splice(before).findLast(m=>m.to===email).text.match(/token=([^\s&]+)/)[1]
  const response=await app.request('/auth/confirm',{method:'POST',body:{token}}),cookie=response.headers.getSetCookie().map(row=>row.split(';')[0]).join('; ')
  return {cookie,call:as(cookie),id:(await as(cookie)('/state')).operator.id}
 }
 const assign=async(who,roleId)=>api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId:who.id,roleId})
 const give=(accountId,ownerId)=>api('/accounts/'+accountId+'/owner','PUT',{ownerId})
 try{
  await settings()
  const admin=await person('Ari','admin'),member=await person('Mo'),csm=await person('Robin'),leaver=await person('Lee'),boss=as(app.cookie)
  const names=['assigned','nobody','inactive','restricted','played','phoned'],renewals={},sent={}
  for(const name of names)renewals[name]=await customer(name)
  for(const [name,id] of [['assigned',owner],['inactive',leaver.id],['restricted',csm.id],['played',owner]])await give(name,id)
  await assign(csm,'csm')
  for(const name of names){assert.equal((await attempt(renewals[name])).result.status,'accepted');sent[name]=mails.at(-1)}
  // The delegated path: a published play sends a message of its own.
  const {book,contact}=await publishPlay(api,owner,'played'),{id:lead}=await contact()
  await values(lead,'played',{email:'lead@customer.example.test',play_outreach:book.revision+':adoption'})
  const enroll=(await tool('buoy.playbook.list',{accountId:'played'})).plays[0].enroll,{runId}=await tool('buoy.playbook.enroll',{...enroll,idempotency_key:randomUUID()})
  const next=async()=>({...(await tool('buoy.playbook.progress',{accountId:'played',runId})).next.args,idempotency_key:randomUUID()})
  await tool('buoy.playbook.advance',await next())
  assert.equal((await tool('buoy.playbook.send',await next())).status,'accepted')
  const played=mails.at(-1)
  await give('played',leaver.id)
  assert.ok((await app.request('/auth/operator/status',{method:'POST',cookie:app.cookie,body:{operatorId:leaver.id,status:'inactive'}})).ok)

  const list=async(call=boss,query='')=>(await call('/contact-requests'+query)).requests
  const open=async(call,query)=>(await list(call,query)).map(row=>row.accountId)
  const one=async(accountId,call=boss)=>(await list(call,'?accountId='+accountId))[0]
  const answer=(call,row,done='Phoned them',askedAt=row.askedAt)=>call('/contact-requests/'+row.id+'/answered','POST',{askedAt,done})
  const heard=async accountId=>(await app.db.prepare("SELECT title FROM buoy_inbox WHERE account_id=? AND source LIKE 'outreach-replied:%' ORDER BY created_at").bind(accountId).all()).results.map(row=>row.title)
  assert.deepEqual(await open(),[],'A message nobody answered is no request')
  assert.doesNotMatch((await page('/app/notifications')).html,/contact-requests/)

  // The customer reads only what is true, and only an active owner gets the notice.
  for(const mail of ['nobody','inactive','restricted','assigned'].map(name=>sent[name]).concat(played)){
   await tick()
   const said=await press(mail,replied),words=await said.text()
   assert.equal(said.status,200)
   assert.match(words,/Your request is recorded, and our team can see it\. No call or time is arranged yet/)
   assert.doesNotMatch(words,/We will get in touch/)
  }
  assert.deepEqual([await heard('nobody'),await heard('inactive'),await heard('played'),await heard('assigned')],[[],[],[],['Customer asked you to get in touch']])
  assert.deepEqual(await open(),['nobody','inactive','restricted','assigned','played'],'The longest wait comes first')
  assert.deepEqual((await list()).map(row=>[row.message,row.contactName,row.owner?.active??null,row.stopped,row.canAnswer]),[
   ['renewal','Ada nobody',null,false,true],['renewal','Ada inactive',false,false,true],['renewal','Ada restricted',true,false,true],['renewal','Ada assigned',true,false,true],['playbook','Lab lead',false,false,true]])
  assert.deepEqual((await boss('/state')).accounts.filter(a=>['nobody','inactive'].includes(a.id)).map(a=>a.ownerId).sort(),[leaver.id,null].sort(),'Nobody is assigned by asking')

  // Another press while it waits changes nothing and tells nobody twice.
  const first=await one('assigned');await tick()
  assert.equal((await press(sent.assigned,replied)).status,200)
  assert.deepEqual([await one('assigned'),(await heard('assigned')).length],[first,1])

  // Everybody reads what their accounts allow today, and no more.
  assert.deepEqual(await open(admin.call),await open())
  assert.deepEqual(await open(member.call),await open(),'A member without a profile reads every account')
  assert.deepEqual((await list(member.call)).filter(row=>row.canAnswer),[])
  const scoped=await list(csm.call)
  assert.deepEqual(scoped.map(({id,askedAt,...row})=>row),[{accountId:'restricted',accountName:'Lab restricted',message:'renewal',stopped:false,canAnswer:true}],'An assigned profile gets no names of people')
  const nobody=await one('nobody')
  assert.deepEqual(await open(csm.call,'?accountId=nobody'),[])
  assert.equal((await answer(csm.call,nobody)).status,404,'An account outside the profile stays unknown')
  assert.equal((await answer(csm.call,{...nobody,id:'unknown'})).status,404)
  assert.equal((await answer(member.call,nobody)).status,403)
  assert.equal((await app.request('/api/buoy/contact-requests')).status,401)
  for(const [cookie,seen,hidden] of [[app.cookie,/Lab nobody[\s\S]*Nobody owns this account[\s\S]*Lab inactive[\s\S]*Lee, is no longer active[\s\S]*Mark as answered/,/no such/],
   [member.cookie,/Lab nobody[\s\S]*can mark this as answered/,/Mark as answered/],[csm.cookie,/Lab restricted[\s\S]*Mark as answered/,/Lab nobody|Ada /]]){
   const {status,html}=await page('/app/notifications',cookie),panel=html.match(/<section class="panel" id="contact-requests">[\s\S]*?<\/section>/)[0]
   assert.equal(status,200)
   assert.match(panel,seen);assert.doesNotMatch(panel,hidden)
  }
  assert.match((await page('/app')).html,/5 customers asked you to get in touch and are waiting/)
  assert.match((await page('/app',csm.cookie)).html,/1 customer asked you to get in touch and is waiting/)
  assert.match((await page('/app/accounts/nobody')).html,/id="contact-requests"/)
  assert.match((await page('/app/accounts/restricted',csm.cookie)).html,/id="contact-requests"/)
  // A new owner and a new profile count at once.
  await give('nobody',csm.id);await give('restricted',owner)
  assert.deepEqual(await open(csm.call),['nobody'])
  await assign(csm,'support')
  assert.equal((await list(csm.call)).some(row=>row.canAnswer),false)
  assert.notEqual((await answer(csm.call,nobody)).status,200,'A profile that may not edit cannot close it')
  await assign(csm,'csm')

  // Closing it says what was done, for the exact request that was read.
  assert.equal((await answer(boss,nobody,' ')).status,400)
  assert.equal((await answer(boss,nobody,'Phoned',new Date(0).toISOString())).status,409)
  const form={action:'contact-answered',requestId:nobody.id,askedAt:nobody.askedAt}
  const refused=await submit('/app/accounts/nobody',csm.cookie,{...form,askedAt:'earlier',done:'Kept words'})
  assert.equal(refused.status,409)
  assert.match(refused.html,/asked again in the meantime[\s\S]*Kept words/)
  const saved=await submit('/app/accounts/nobody',csm.cookie,{...form,done:'Phoned Ada, meeting on Tuesday'})
  assert.equal(saved.status,303)
  assert.match((await page(saved.location,csm.cookie)).html,/Request marked as answered/)
  assert.deepEqual([await open(csm.call),(await answer(boss,nobody)).status],[[],409])
  assert.match((await page('/app/renewals')).html,/Dealt with [\s\S]{0,60}Phoned Ada, meeting on Tuesday/)
  const {entries}=await api('/audit?action=outreach.request-answered')
  assert.deepEqual(entries.map(row=>row.actor),['person:'+csm.id])
  assert.doesNotMatch(JSON.stringify(entries),/Phoned/)
  // Asking again after that opens it again, and the owner hears it again.
  assert.match(await (await app.request(link(sent.nobody))).text(),/marked as dealt with[\s\S]*Ask us to get in touch[\s\S]*Stop these messages/)
  assert.deepEqual(await open(csm.call),[],'Opening the page changes nothing')
  await tick()
  assert.match(await (await press(sent.nobody,replied)).text(),/Your request is recorded/)
  const again=await one('nobody')
  assert.ok(again.askedAt>nobody.askedAt)
  assert.deepEqual(await heard('nobody'),['Customer asked again that you get in touch'])
  assert.equal((await answer(boss,nobody)).status,409,'An answer to the earlier request does not close the new one')
  const both=await Promise.all([answer(boss,again),answer(csm.call,again)])
  assert.deepEqual(both.map(row=>row.status).sort().map(status=>status===200),[true,false],'Two people at once leave one record')
  // Both notes stay, on the way out too. What still waits has no day in the last column.
  const file=async name=>csvRows(await (await app.request('/api/buoy/company-files/'+name+'.csv',{cookie:app.cookie})).text())
  assert.deepEqual((await file('notes')).filter(row=>row[0]==='nobody'&&row[3].startsWith('Done for')).map(row=>row[4]),['Phoned Ada, meeting on Tuesday','Phoned them'])
  const [head,...messages]=await file('messages'),dealt=id=>messages.find(row=>row[0]===id).at(-1)
  assert.deepEqual([head.at(-1),dealt('nobody')>=again.askedAt,dealt('restricted')],['Dealt with at',true,''])

  // An answer that staff wrote down is no waiting request. The customer's own press afterwards is.
  const phoned=(await api('/outreach')).deliveries.find(d=>d.accountId==='phoned')
  await api('/outreach/'+phoned.deliveryId+'/answer','POST',{response:'replied'})
  await api('/outreach/'+phoned.deliveryId+'/answer','POST',{response:'replied'})
  assert.equal(await one('phoned'),undefined)
  await tick();await press(sent.phoned,replied)
  assert.equal((await one('phoned')).accountId,'phoned')
  await api('/outreach/'+phoned.deliveryId+'/answer','POST',{response:'replied'})
  assert.ok(await one('phoned'),'A repeated staff record never hides the customer’s own request')

  // Dealing with a request is no permission to write. Only a new recorded permission is, until the customer asks again.
  const review=await publishPlay(api,owner,'assigned',undefined,'Second play'),{id:second}=await review.contact()
  const permit=async()=>{for(const step of [{},{play_outreach:review.book.revision+':adoption'}])await values(second,'assigned',{email:'second@customer.example.test',...step})}
  const delivery=async()=>(await tool('buoy.playbook.list',{accountId:'assigned'})).plays.find(p=>p.name==='Second play').delivery
  await tick();await permit()
  assert.equal((await delivery()).ready,true)
  await answer(boss,await one('assigned'))
  await tick();await press(sent.assigned,replied)
  assert.match((await delivery()).reason,/customer answered/)
  const count=mails.length
  await answer(admin.call,await one('assigned'))
  assert.match((await delivery()).reason,/customer answered/,'Marked as answered, and still held')
  await tick();await permit()
  assert.equal((await delivery()).ready,true)
  assert.equal(mails.length,count,'None of this writes to the customer')

  // An opt-out ends the request that carried it. Another request of the same customer says not to write.
  const inactive=await one('inactive')
  const choices=await app.request(link(sent.inactive))
  assert.equal(choices.status,200)
  assert.match(await choices.text(),/name="response" value="stop"/)
  assert.deepEqual(await one('inactive'),inactive)
  const message=async id=>(await file('messages')).find(row=>row[0]===id)
  await tick();assert.match(await (await press(sent.inactive,stop)).text(),/You are opted out/)
  assert.equal(await one('inactive'),undefined)
  const stopped=await message('inactive')
  assert.deepEqual(stopped.slice(-3),['stop',new Date(time.now).toISOString(),''])
  await tick()
  const repeat=await press(sent.inactive,stop)
  assert.equal(repeat.status,200)
  assert.doesNotMatch(await repeat.text(),/name="response"/)
  assert.deepEqual(await message('inactive'),stopped)
  const contactRevision=async()=>(await lab.people()).records.find(row=>row.id===renewals.inactive.contactId).revision
  const beforePermission=await contactRevision()
  const refusedPermission=await boss('/renewals/'+renewals.inactive.id+'/permission','POST',{
   name:'Ada inactive',email:'inactive@customer.example.test',template:'check-in',source:'Earlier permission'})
  assert.equal(refusedPermission.status,409)
  assert.equal(await contactRevision(),beforePermission)
  assert.equal(await one('inactive'),undefined)
  const late=await answer(boss,inactive)
  assert.deepEqual([late.status,/asked for no more messages/.test(late.error??late.message)],[409,true])
  await press(sent.inactive,replied)
  assert.equal(await one('inactive'),undefined,'Nothing replaces an opt-out')
  assert.deepEqual(await message('inactive'),stopped)
  const separate=await one('played')
  assert.equal(separate.stopped,false)
  assert.equal((await press(sent.played,stop)).status,200)
  assert.deepEqual(await one('played'),{...separate,stopped:true})
  assert.match((await page('/app/accounts/played')).html,/No more messages:[\s\S]*Phone or meet them, do not write/)

  // An agent finds and closes requests with the rights of the person it works for.
  const day=n=>new Date(time.now+n*86400000).toISOString().slice(0,10)
  const book2=async()=>(await tool('buoy.renewals.list',{cohort:{metric:'worklist',from:day(0),to:day(1)}})).cohort
  const waiting=await book2()
  assert.deepEqual([waiting.contactRequests.map(row=>[row.accountId,row.message,row.ownerActive,row.stopped]),waiting.contactRequestsOmitted],
   [[['restricted','renewal',true,false],['played','playbook',false,true],['phoned','renewal',false,false]],0])
  assert.doesNotMatch(JSON.stringify(waiting.contactRequests),/Ada|lead/)
  const inspect=async id=>(await ask('tools/call',{name:'buoy.account.inspect',arguments:{accountId:id}},'account.inspect')).result.structuredContent.contactRequests
  const [play]=await inspect('played')
  assert.deepEqual([play.contactName,play.ownerActive,play.stopped],['Lab lead',false,true])
  const args={accountId:'played',requestId:play.requestId,askedAt:play.askedAt,done:'The owner phoned the lead',idempotency_key:randomUUID()}
  const close=(given=args,scope='task.complete')=>ask('tools/call',{name:'buoy.outreach.answered',arguments:given},scope)
  assert.deepEqual(await inspect('inactive'),[])
  assert.equal(code(await close({accountId:'inactive',requestId:inactive.id,askedAt:inactive.askedAt,done:'Too late',idempotency_key:randomUUID()})),'native_conflict')
  assert.equal(code(await close(args,'renewals.list outreach.send account.inspect')),'insufficient_scope')
  assert.equal(code(await close({...args,accountId:'phoned'})),'resource_unavailable','A request belongs to its own account')
  assert.equal(code(await close({...args,askedAt:nobody.askedAt})),'native_conflict')
  await app.setTeam([{id:'team-member',email:'team@example.test',role:'member',name:'Team member',invite:1}])
  const limited=await app.signed('task.complete','team-member',{email:'team@example.test',act:{sub:'member-agent',name:'Member agent'}})
  assert.ok(code(await rpc(app,limited,'tools/call',{name:'buoy.outreach.answered',arguments:args})),'A member’s agent closes no request')
  assert.equal((await one('played')).id,play.requestId)
  // Under a company that decides itself, the owner reads what would be recorded.
  await app.refresh({...autonomousPolicy(),rules:[{id:'all',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]})
  const held=await close();assert.equal(code(held),'approval_required')
  const path='/agents/api/approvals/'+held.result._meta['com.runeditrun/error'].approval.id
  const {approval:{revision,summary_sha256,summary}}=await (await app.request(path,{cookie:app.cookie})).json()
  assert.match(JSON.stringify(summary),/The owner phoned the lead[\s\S]*allows no new message/)
  assert.ok(await one('played'))
  assert.equal((await (await app.request(path+'/approve',{method:'POST',cookie:app.cookie,body:{revision,summary_sha256}})).json()).approval.state,'executed')
  assert.equal(await one('played'),undefined)
  // Two more wait for the owner while their customers leave.
  await tick();await press(sent.assigned,replied)
  const leaving=[]
  for(const accountId of ['restricted','assigned']){
   const {id,askedAt}=await one(accountId),wait=await close({accountId,requestId:id,askedAt,done:'Ada '+accountId+' wants a call',idempotency_key:randomUUID()})
   assert.equal(code(wait),'approval_required');leaving.push(wait.result._meta['com.runeditrun/error'].approval.id)
  }
  await app.refresh(mailAllowed())
  const [call]=await inspect('phoned'),free={...args,accountId:'phoned',requestId:call.requestId,askedAt:call.askedAt,done:'Called Ada back',idempotency_key:randomUUID()}
  const done=await close(free)
  assert.equal(code(done),undefined,JSON.stringify(done.result?.content))
  assert.equal(done.result.structuredContent.status,'answered')
  assert.deepEqual((await close(free)).result.structuredContent,done.result.structuredContent,'The same key returns the same receipt')
  assert.equal(code(await close({...free,idempotency_key:randomUUID()})),'native_conflict')
  const notes=async id=>(await app.db.prepare('SELECT done,answered_by AS by FROM buoy_contact_answers WHERE delivery_id=? ORDER BY asked_at').bind(id).all()).results
  assert.match((await notes(call.requestId)).at(-1).by,/^agent:.+\[person:.+\]$/)

  // A fresh request after a mark, withdrawn before the owner reads it. The earlier work remains.
  await give('phoned',owner)
  const signals=async()=>(await api('/notifications')).items.filter(item=>item.accountId==='phoned'&&item.type==='signal')
  await tick();assert.equal((await press(sent.phoned,replied)).status,200)
  const renewed=await one('phoned')
  assert.equal(renewed.id,call.requestId)
  assert.ok(renewed.askedAt>call.askedAt)
  assert.equal(code(await close({...free,idempotency_key:randomUUID()})),'native_conflict')
  assert.deepEqual(await one('phoned'),renewed)
  const pending=await signals()
  assert.deepEqual(pending.map(item=>item.createdAt),[renewed.askedAt])
  await tick();assert.equal((await press(sent.phoned,'List-Unsubscribe=One-Click')).status,200)
  assert.equal((await answer(boss,renewed)).status,409)
  assert.equal(await one('phoned'),undefined)
  assert.deepEqual(await inspect('phoned'),[])
  const withdrawn=await message('phoned')
  assert.deepEqual(withdrawn.slice(-3),['stop',new Date(time.now).toISOString(),''])
  assert.equal((await file('notes')).filter(row=>row[0]==='phoned'&&row[4]===free.done).length,1)
  const history=await signals()
  assert.deepEqual(history.map(item=>[item.createdAt,item.readAt,item.email]),[
   [withdrawn.at(-2),null,'pending'],[renewed.askedAt,null,'pending']])
  assert.equal(history[1].id,pending[0].id)
  assert.notEqual(history[0].id,history[1].id)

  // One person's export holds what was done for them. Erasing them takes the words out of the notes and of every copy
  // the door kept, and a request that still waits for the owner ends. Another person's name in a note is a choice.
  const kept=async words=>{
   const {results:tables}=await app.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'").all(),found=[]
   for(const {name} of tables)if(JSON.stringify((await app.db.prepare('SELECT * FROM "'+name+'"').all()).results).includes(words))found.push(name)
   return found
  }
  const privacy=async(id,name,also=()=>false)=>{
   const path='/customer-people/'+id+'/privacy/',{revision}=(await lab.people()).records.find(p=>p.id===id)
   const request={verificationMethod:'verified-offline',receivedDate:day(0),requesterReference:randomUUID()},given={revision,confirmation:name,request}
   const {records}=await api(path+'export','POST',given),{fingerprint,matches}=await api(path+'preview','POST',{revision,emails:[]})
   await api(path+'erase','POST',{...given,fingerprint,emails:[],redactions:matches.filter(also).map(match=>match.id)})
   return {notes:records.contactAnswers.map(row=>row.done),matches}
  }
  assert.deepEqual(await kept('phoned the lead'),['agent_door_approvals','buoy_contact_answers'])
  assert.deepEqual((await privacy(lead,'Lab lead')).notes,['The owner phoned the lead'])
  assert.deepEqual(await kept('phoned the lead'),[])
  assert.deepEqual((await notes(play.requestId)).map(row=>row.done),[''],'It stays recorded that somebody dealt with it')
  assert.deepEqual((await privacy(renewals.phoned.contactId,'Ada phoned')).notes.sort(),['Called Ada back','Staff recorded an answer given elsewhere.'])
  await tick();await press(sent.nobody,replied)
  await answer(boss,await one('nobody'),'Ada restricted took the call')
  const other=await privacy(renewals.restricted.contactId,'Ada restricted',match=>match.recordKind==='contact-answer')
  assert.deepEqual(other.matches.filter(match=>match.recordKind==='contact-answer').map(match=>match.after),['[redacted] took the call'])
  assert.deepEqual(await kept('Ada restricted'),[])
  const state=async id=>app.db.prepare('SELECT state FROM agent_door_approvals WHERE id=?').bind(id).first('state')
  assert.deepEqual([await state(leaving[0]),await state(leaving[1])],['expired','pending'])
  // The open request of an erased person still counts, without a name.
  assert.equal((await one('restricted')).contactName,null)
  // An erased account leaves nothing at all.
  assert.deepEqual(await kept('Ada assigned wants'),['agent_door_approvals'])
  await api('/accounts/assigned','DELETE',{confirmation:'Lab assigned'})
  assert.deepEqual([await kept('Ada assigned'),await state(leaving[1]),await one('assigned')],[[],'expired',undefined])
  await app.scheduled()
  assert.deepEqual((await signals()).map(item=>[item.id,item.email]),history.map(item=>[item.id,'accepted']))
  const staffMail=notices.filter(m=>m.text.includes(app.origin+'/app/accounts/phoned'))
  assert.deepEqual(staffMail.map(m=>m.to),['owner@example.test','owner@example.test'])
  assert.ok(notices.some(m=>/asked you to get in touch/.test(m.subject)),'The active owner still hears by mail')
  assert.deepEqual(mails.slice(count).filter(m=>m.to.endsWith('@customer.example.test')),[],'No customer was written to')
 }finally{await app.close()}
}
