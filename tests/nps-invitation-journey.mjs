import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {condition,playConfig,playFixture} from './play-fixture.mjs'

export async function npsInvitationJourney(){
 const start=Date.now(),day=86400000
 let clock=start
 const {app,api,ownerId,create,state}=await playFixture({
  secure:false,bindings:()=>({MAIL_PROVIDER:'development'}),clock:()=>clock,
 })
 const {origin,request,cookie}=app
 const form=(path,body,headers={})=>app.dispatch(new Request(origin+path,{
  method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded',...headers},body,
 }))
 const status=async(response,expected)=>assert.equal((await response).status,expected)
 try{
  const accountId=await create('nps-invitation-account'),otherId=await create('nps-invitation-other')
  const contact=await api('/customer-people','POST',{kind:'contact',name:'Survey contact',accountIds:[accountId,otherId],source:'Confirmed contact directory'})
  const user=await api('/customer-people','POST',{kind:'user',name:'Product user',accountIds:[accountId],source:'Confirmed user directory'})
  const config=playConfig(ownerId,{name:'Detractor follow-up',entry:condition('survey.nps','lt',0)})
  const book=await api('/playbooks','POST',{config})
  const input={personId:contact.id,email:'feedback@example.test',playbookId:book.id}
  const accountPath='/app/accounts/'+accountId,door=id=>'/api/buoy/accounts/'+id+'/nps-invitations'
  const send=(id,body=input,headers={})=>request(door(id),{method:'POST',body,cookie,headers})
  await status(request(door(accountId),{method:'POST',body:input}),401)
  await status(send(accountId,input,{origin:'https://foreign.invalid'}),403)
  await status(send(accountId,{...input,personId:user.id}),409)
  await status(send(accountId,{...input,playbookId:'missing-playbook'}),409)
  await app.db.prepare(`WITH RECURSIVE copies(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM copies WHERE n<100)
   INSERT INTO rer_mail_development_outbox(id,created_at,message) SELECT 'base-mail-'||n,?,'{}' FROM copies`).bind(start).run()

  const account=await request(accountPath,{cookie})
  assert.equal(account.status,200)
  assert.match(await account.text(),/Send NPS invitation/)
  const queued=await form(accountPath,new URLSearchParams({
   action:'nps-invite',npsContact:contact.id,npsEmail:input.email,npsPlaybook:book.id,
  }),{cookie})
  assert.equal(queued.status,303)
  assert.ok(queued.headers.get('location').endsWith('#nps-outbox'))
  assert.equal(await app.db.prepare('SELECT count(*) AS n FROM rer_mail_development_outbox').first('n'),100,'Survey captures preserve the existing development mail outbox')
  assert.equal(await app.db.prepare("SELECT count(*) AS n FROM rer_mail_development_outbox WHERE id LIKE 'base-mail-%'").first('n'),100)
  const outbox=await request(accountPath,{cookie})
  assert.equal(outbox.status,200)
  const link=(await outbox.text()).match(/href="(\/survey\/[^"]+)" rel="noreferrer">Open survey form/)
  assert.ok(link,'The account page opens the form from the local outbox')
  const path=link[1]
  const otherOutbox=await api('/accounts/'+otherId+'/nps-invitations')
  assert.deepEqual(otherOutbox.messages,[],'A shared contact does not share outbox messages')
  assert.deepEqual((await state(accountId)).runs,[],'Sending the survey does not enroll an account')

  const page=await request(path)
  assert.equal(page.status,200)
  assert.equal(page.headers.get('cache-control'),'no-store')
  assert.match(await page.text(),/Your score \(0–10\)/)
  await status(form(path,'score=3',{origin:'https://foreign.invalid'}),403)
  await status(form(path,'score=11'),400)
  const replies=await Promise.all([form(path,'score=3'),form(path,'score=3')])
  for(const reply of replies)assert.equal(reply.status,200)
  assert.ok((await Promise.all(replies.map(r=>r.text()))).some(html=>html.includes('Your response was already recorded.')))
  const replay=await form(path,'score=10')
  assert.equal(replay.status,200)
  assert.match(await replay.text(),/Your response was already recorded/)

  const timeline=await api('/accounts/'+accountId+'/activity?kind=survey-response')
  assert.equal(timeline.records.length,1)
  assert.equal(timeline.records[0].personId,contact.id)
  assert.equal(timeline.records[0].title,'Relationship survey nps 3')
  assert.equal(timeline.records[0].reference,'Local NPS invitation')
  assert.deepEqual((await api('/accounts/'+otherId+'/activity?kind=survey-response')).records,[])
  const personTimeline=await request('/app/customer-people?person='+contact.id,{cookie})
  assert.match(await personTimeline.text(),/Relationship survey · NPS 3/)
  const survey=(await api('/surveys')).accounts.find(a=>a.accountId===accountId)
  assert.equal(survey.nps,-100)
  assert.equal(survey.npsResponses,1)
  assert.equal(survey.responses[0].sourceKind,'local-invitation')

  const runs=(await state(accountId)).runs
  assert.equal(runs.length,1,'A detractor response and its replays start exactly one run')
  assert.equal(runs[0].playbook_id,book.id)
  assert.equal(runs[0].version_id,book.revision)
  assert.equal(runs[0].status,'approval','The normal runner prepares the first step')
  const enrolled=runs[0].events.filter(event=>event.status==='enrolled')
  assert.equal(enrolled.length,1)
  assert.equal(enrolled[0].inputs.trigger,'survey-detractor')
  assert.deepEqual((await state(otherId)).runs,[])

  for(const id of [accountId,otherId]){
   const throttled=await send(id)
   assert.equal(throttled.status,409)
   assert.match((await throttled.json()).error,/within 90 days/)
  }
  const audit=(await api('/audit?action=survey.invitation-sent')).entries
  assert.equal(audit.length,1)
  assert.equal(audit[0].actor,'person:'+ownerId)
  assert.ok(Date.parse(audit[0].occurredAt))
  assert.ok(audit[0].subject!==accountId&&!JSON.stringify(audit).includes(input.email))
  const [message]=(await api('/accounts/'+accountId+'/nps-invitations')).messages
  assert.ok(message.answered)
  assert.equal(message.path,null)
  const privacy='/customer-people/'+contact.id+'/privacy/'
  const person=(await api('/customer-people')).records.find(p=>p.id===contact.id)
  const privacyRequest={revision:person.revision,confirmation:person.name,request:{
   verificationMethod:'verified-offline',receivedDate:new Date(start).toISOString().slice(0,10),requesterReference:randomUUID(),
  }}
  const exported=await api(privacy+'export','POST',privacyRequest)
  assert.equal(exported.records.npsInvitations.length,1)
  assert.equal(exported.records.npsInvitations[0].recipient,input.email)
  assert.equal(exported.records.npsInvitations[0].playbook_revision,book.revision)
  assert.ok(!JSON.stringify(exported).includes(path))
  assert.ok(!Object.hasOwn(exported.records.npsInvitations[0],'token_hash'))

  const promoter=await api('/customer-people','POST',{kind:'contact',name:'Promoter contact',accountIds:[otherId],source:'Confirmed contact directory'})
  const promoterBook=await api('/playbooks','POST',{config:playConfig(ownerId)})
  const promoterInput={personId:promoter.id,email:'promoter@example.test',playbookId:promoterBook.id}
  const sends=await Promise.all([send(otherId,promoterInput),send(otherId,promoterInput)])
  assert.deepEqual(sends.map(r=>r.status).sort(),[201,409],'A concurrent send can capture only one invitation')
  const promoterOutbox=(await api('/accounts/'+otherId+'/nps-invitations')).messages
  assert.equal(promoterOutbox.length,1)
  await status(form(promoterOutbox[0].path,'score=9'),200)
  assert.deepEqual((await state(otherId)).runs,[],'Promoters do not start detractor follow-up')

  const laterContact=await api('/customer-people','POST',{kind:'contact',name:'Later contact',accountIds:[otherId],source:'Confirmed contact directory'})
  await status(send(otherId,{personId:laterContact.id,email:'later@example.test',playbookId:promoterBook.id}),201)
  const laterPath=(await api('/accounts/'+otherId+'/nps-invitations')).messages.find(m=>m.email==='later@example.test').path
  await api('/playbooks','POST',{id:promoterBook.id,revision:promoterBook.revision,config:playConfig(ownerId,{name:'Republished follow-up'})})
  await status(form(laterPath,'score=3'),200)
  assert.deepEqual((await state(otherId)).runs,[],'An earlier invitation cannot start a republished playbook')
  const laterTimeline=await api('/accounts/'+otherId+'/activity?kind=survey-response')
  assert.ok(laterTimeline.records.some(r=>r.personId===laterContact.id&&r.title==='Relationship survey nps 3'))

  clock=start+7*day
  await status(request(path),404)
  clock=start
  // Age the saved send without aging the staff session used to issue the next one.
  const ageSend=sentAt=>app.db.prepare('UPDATE buoy_nps_invitations SET sent_at=? WHERE person_id=?').bind(sentAt,contact.id).run()
  await ageSend(start-90*day+1)
  await status(send(otherId),409)
  await ageSend(start-90*day)
  await status(send(otherId),201)
  const freshPath=(await api('/accounts/'+otherId+'/nps-invitations')).messages.find(m=>m.email===input.email).path
  const preview=await api(privacy+'preview','POST',{revision:person.revision,emails:[]})
  const erased=await api(privacy+'erase','POST',{...privacyRequest,fingerprint:preview.fingerprint,emails:[],redactions:[]})
  assert.equal(erased.receipt.counts.npsInvitations,2)
  await status(request(freshPath),404)
  assert.equal((await api('/accounts/'+otherId+'/nps-invitations')).messages.some(m=>m.email===input.email),false)
  assert.equal(await app.db.prepare("SELECT count(*) AS n FROM buoy_nps_reply_keys WHERE json_extract(message,'$.to[0]')=?").bind(input.email).first('n'),0)

  const heldContact=await api('/customer-people','POST',{kind:'contact',name:'Held survey contact',accountIds:[otherId],source:'Confirmed contact directory'})
  const heldPrivacy='/customer-people/'+heldContact.id+'/privacy/'
  const currentHeldPerson=() => api('/customer-people').then(data=>data.records.find(p=>p.id===heldContact.id))
  const beforeHold=await currentHeldPerson()
  await api(heldPrivacy+'hold','POST',{revision:beforeHold.revision,confirmation:beforeHold.name,operation:'set',reason:'legal-obligation'})
  await status(send(otherId,{personId:heldContact.id,email:'held@example.test',playbookId:book.id}),201)
  await app.db.prepare('UPDATE buoy_nps_invitations SET sent_at=? WHERE person_id=?').bind(start-7*day,heldContact.id).run()

  const revokedContact=await api('/customer-people','POST',{kind:'contact',name:'Revoked sender contact',accountIds:[otherId],source:'Confirmed contact directory'})
  await status(send(otherId,{personId:revokedContact.id,email:'revoked@example.test',playbookId:book.id}),201)
  const heldPerson=await currentHeldPerson()
  const heldExport=await api(heldPrivacy+'export','POST',{...privacyRequest,revision:heldPerson.revision,confirmation:heldPerson.name})
  assert.equal(heldExport.records.npsInvitations[0].recipient,null)
  const heldVersion=heldExport.records.heldVersions.find(v=>v.record_kind==='buoy_nps_invitations')
  assert.equal(JSON.parse(heldVersion.document).recipient,'held@example.test','Legal hold preserves recipient evidence after the local capture expires')
  const revokedPath=(await api('/accounts/'+otherId+'/nps-invitations')).messages.find(m=>m.email==='revoked@example.test').path
  // Model a native authority change independently of the anonymous reply.
  await app.db.prepare('UPDATE oa_operators SET version=version+1 WHERE id=?').bind(ownerId).run()
  await status(form(revokedPath,'score=3'),200)
  assert.equal(await app.db.prepare('SELECT count(*) AS n FROM buoy_playbook_runs WHERE account_id=?').bind(otherId).first('n'),0)
  assert.equal(await app.db.prepare('SELECT value FROM buoy_survey_responses WHERE person_id=?').bind(revokedContact.id).first('value'),3)
  assert.deepEqual(app.outbound,[],'The invitations were captured locally without contacting a provider')
 }finally{await app.close()}
}
