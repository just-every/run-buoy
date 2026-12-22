import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {publishPlay} from './signed-play-publication.mjs'
import {code} from './retention-fixture.mjs'
import {outreachMail} from './outreach-mail-fixture.mjs'

const refuse=body=>()=>Response.json(body,{status:403}),accept=()=>Response.json({messageId:'<r@relay.example.test>'},{status:202})
const forbidden={code:'business_mail_recipient_forbidden',reason:'outside_mail_off',message:'private-relay-text'}
const held='business_mail_recipient_forbidden:outside_mail_off'

/** The relay's own names reach the agent, and an opt-out belongs to the address. */
export async function outreachRefusalsJourney(){
 const lab=await outreachMail()
 const {app,api,owner,mails,relay,ask,tool,read,people,values,customer,plan,attempt,press,text,settings}=lab
 const again=args=>tool('buoy.outreach.send',{...args,idempotency_key:randomUUID()})
 const erase=async(id,name)=>{
  const {revision}=(await people()).records.find(p=>p.id===id),path='/customer-people/'+id+'/privacy/'
  const preview=await api(path+'preview','POST',{revision,emails:[]})
  await api(path+'erase','POST',{revision,confirmation:name,request:{verificationMethod:'verified-offline',receivedDate:new Date().toISOString().slice(0,10),
   requesterReference:randomUUID()},fingerprint:preview.fingerprint,emails:[],redactions:[]})
 }
 try{
  await settings()
  // The owner has mail to customers off at the relay: a draft that can go later.
  relay.answer=refuse(forbidden)
  const draft=await customer('draft'),first=await attempt(draft)
  assert.deepEqual([first.result.status,first.result.reason],['refused',held])
  assert.match(first.result.next,/Keep this message as a draft/)
  assert.ok(!JSON.stringify(first.result).includes('private-relay-text'))
  assert.ok(!('kind' in mails[0]))
  const waiting=await read(draft.id)
  assert.equal(waiting.delivery.next,first.result.next)
  assert.deepEqual([waiting.permissions[0].blocked,waiting.permissions[0].subject],[null,'Your Lab draft renewal'])
  assert.match(await (await app.request('/app/renewals',{cookie:app.cookie})).text(),/Keep this message as a draft/)
  relay.answer=accept
  assert.equal((await again(first.args)).status,'accepted')

  // An unknown name stays readable as itself, in either body shape.
  relay.answer=refuse({error:{code:'sender_paused'}})
  const unknown=await attempt(await customer('unknown'))
  assert.deepEqual([unknown.result.status,unknown.result.reason],['refused','sender_paused'])
  relay.answer=()=>new Response('<p>Refused</p>',{status:403})
  assert.equal((await again(unknown.args)).reason,'provider_rejected')

  // Both permanent refusals hold the person and the address everywhere.
  for(const [name,words] of [['opted_out',/asked for no more messages/],['did_not_ask',/did not ask for this/]]){
   const reason='business_mail_recipient_'+name,who=name.replaceAll('_','-')
   relay.answer=refuse({code:reason})
   const target=await customer(who),{args,result}=await attempt(target)
   assert.deepEqual([result.status,result.reason],['refused',reason])
   assert.match(result.next,words)
   relay.answer=accept
   const count=mails.length
   assert.equal(typeof await again(args),'string')
   await values(target.contactId,who,{email:'new-'+who+'@customer.example.test',renewal_outreach:target.id+':check-in'})
   assert.match((await read(target.id)).permissions[0].blocked,/Never write to them again/)
   assert.equal(typeof (await attempt(target)).result,'string')
   assert.equal(typeof (await attempt(await customer(who+'-again',who.toUpperCase()+'@Customer.example.test'))).result,'string')
   assert.equal(mails.length,count)
  }

  // A stop outlives the changed address, the contact and other spellings.
  const stopped=await customer('stopped')
  assert.equal((await attempt(stopped)).result.status,'accepted')
  await values(stopped.contactId,'stopped',{email:'moved@customer.example.test'})
  assert.equal((await press(mails.at(-1),'response=stop')).status,200)
  const count=mails.length
  assert.equal(typeof (await attempt(await customer('elsewhere','Stopped@customer.example.test'))).result,'string')
  await erase(stopped.contactId,'Ada stopped')
  assert.equal(typeof (await attempt(await customer('returned','stopped@customer.example.test'))).result,'string')
  const named=await customer('named','Ada <stopped@customer.example.test>')
  assert.match((await read(named.id)).permissions[0].blocked,/with nothing else/)
  assert.equal(typeof (await attempt(named)).result,'string')
  assert.equal(mails.length,count)

  // An approval binds the words the contact would read, and erasure takes them away.
  const agreed=await customer('agreed'),erased=await customer('erased')
  await app.refresh({...autonomousPolicy(),rules:[{id:'all',class:'*',do:'autonomous'},{id:'mail',class:'external',do:'approval',approver:['sponsor'],wait:'PT1H'}]})
  const request=async renewal=>{
   const answer=await ask('tools/call',{name:'buoy.outreach.send',arguments:await plan(renewal)},'renewals.list outreach.send')
   assert.equal(code(answer),'approval_required')
   const path='/agents/api/approvals/'+answer.result._meta['com.runeditrun/error'].approval.id
   const view=async()=>(await (await app.request(path,{cookie:app.cookie})).json()).approval
   return {view,approve:async({revision,summary_sha256})=>(await (await app.request(path+'/approve',{method:'POST',cookie:app.cookie,body:{revision,summary_sha256}})).json()).approval?.state}
  }
  const one=await request(agreed),shown=await one.view()
  assert.ok(shown.summary.items.includes('Recipient '+agreed.contactId))
  assert.ok(shown.summary.items.some(item=>item.startsWith('Hello Ada agreed,')))
  const {revision,renewalDate,noticeDays,renewalEvidence}=(await api('/state')).accounts.find(a=>a.id==='agreed')
  await api('/accounts/agreed','PUT',{id:'agreed',name:'Lab renamed',revision,renewalDate,noticeDays,renewalEvidence,billing:null,support:null})
  assert.notEqual(await one.approve(shown),'executed','A changed name ends the approval')
  const gone=await request(erased),before=await gone.view()
  await erase(erased.contactId,'Ada erased')
  assert.ok(!JSON.stringify(await gone.view()).includes('Ada erased'))
  assert.notEqual(await gone.approve(before),'executed')
  assert.equal(mails.length,count)
  await app.refresh()

  // A playbook keeps its draft on the step while the owner has mail off.
  await api('/accounts/unknown/owner','PUT',{ownerId:owner})
  const {book,contact}=await publishPlay(api,owner,'unknown'),{id}=await contact()
  await values(id,'unknown',{email:'lead@customer.example.test',play_outreach:book.revision+':adoption'})
  const {enroll}=(await tool('buoy.playbook.list',{accountId:'unknown'})).plays[0]
  const {runId}=await tool('buoy.playbook.enroll',{...enroll,idempotency_key:randomUUID()})
  const next=()=>tool('buoy.playbook.progress',{accountId:'unknown',runId})
  const send=async()=>tool('buoy.playbook.send',{...(await next()).next.args,idempotency_key:randomUUID()})
  await tool('buoy.playbook.advance',{...(await next()).next.args,idempotency_key:randomUUID()})
  relay.answer=refuse(forbidden)
  const kept=await send()
  assert.deepEqual([kept.status,kept.reason],['refused',held])
  await app.scheduled()
  const step=await next()
  assert.deepEqual([step.status,step.next.tool,step.handoff.deliveryId,step.handoff.reason],['running','buoy.playbook.send',null,held])
  relay.answer=refuse({code:'business_mail_recipient_opted_out'})
  assert.match((await send()).next,/Never write to them again/)
  assert.equal((await next()).status,'exited')
  // The same person cannot be reached by a renewal message either.
  const total=mails.length
  assert.equal(typeof (await attempt(await customer('lead','lead@customer.example.test'))).result,'string')
  assert.equal(mails.length,total)

  // A copy restored at another address starts with mail off.
  await app.db.prepare("UPDATE buoy_settings SET value=json_set(value,'$.origin','https://old.example.test') WHERE key='outreach-mail'").run()
  const {mail,routes}=await api('/outreach')
  assert.deepEqual([mail.renewals,mail.playbooks,routes.renewals.route,mail.templates['check-in'].subject],[false,false,'none',text.subject])
 }finally{await app.close()}
}
