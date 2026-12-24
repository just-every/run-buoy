import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {code} from './retention-fixture.mjs'

const name='buoy.outreach.send',scope='renewals.list outreach.send'
/** The rule most companies have. It names no customer messages. */
const open={...autonomousPolicy(),rules:[{id:'all',class:'*',do:'autonomous'}],reviewers:['sponsor']}

/** The person at the customer leaves, and the successor gets a message with a yes of their own. */
export async function secondPerson(lab){
 const {app,api,mails,relay,time,ask,tool,read,cohort,people,values,customer,plan,attempt,press,settings}=lab
 const accept=relay.answer,later=()=>{time.now+=1000}
 const permit=async(renewal,who)=>{
  later()
  const answer=await app.request('/api/buoy/renewals/'+renewal.id+'/permission',{method:'POST',cookie:app.cookie,
   body:{name:who+' '+renewal.accountId,email:who.toLowerCase()+'.'+renewal.accountId+'@customer.example.test',template:'check-in',source:'Ada leaves'}})
  const text=await answer.text()
  later()
  return {status:answer.status,text}
 }
 const entry=async(renewal,who)=>(await read(renewal.id)).permissions.find(p=>p.body.startsWith('Hello '+who+' '))
 const args=async(renewal,who)=>{
  const {contactRevision,template,templateRevision}=await entry(renewal,who)
  return {...await plan(renewal),contactRevision,template,templateRevision}
 }
 const send=async input=>{
  const answer=await ask('tools/call',{name,arguments:{...input,idempotency_key:randomUUID()}},scope)
  return {code:code(answer),result:answer.result?.structuredContent,error:answer.result?._meta?.['com.runeditrun/error']}
 }
 const request=async(path,body)=>(await app.request('/agents/api/'+path,{method:body?'POST':'GET',cookie:app.cookie,body})).json()
 const approve=async(held,yes)=>{
  const path='approvals/'+held.error.approval.id,{approval:{revision,summary_sha256}}=await request(path)
  return (await request(path+'/approve',{revision,summary_sha256,yes})).approval?.state
 }
 await settings()
 const start=await cohort()

 // Cy was permitted before the first message and never used it. That permission does not come alive.
 const leaver=await customer('leaver'),cy=await api('/customer-people','POST',{kind:'contact',name:'Cy leaver',accountIds:['leaver'],source:'Signed order'})
 await values(cy.id,'leaver',{email:'cy.leaver@customer.example.test',renewal_outreach:leaver.id+':check-in'})
 later()
 const ada=await args(leaver,'Ada')
 assert.equal((await send(ada)).result.status,'accepted')
 const count=mails.length
 later()
 assert.match((await entry(leaver,'Cy')).blocked,/older than the first message/)
 assert.equal((await send(await args(leaver,'Cy'))).code,'native_conflict')
 assert.equal((await send(ada)).code,'native_conflict')
 assert.equal(mails.length,count)

 // The owner's lasting yes to first messages does not cover a second one, which waits for a person.
 await app.refresh(open)
 const lasting=await send(await plan(await customer('lasting')))
 assert.equal(await approve(lasting,'standing'),'executed')
 assert.equal((await send(await plan(await customer('covered')))).result.status,'accepted')
 const {tools}=(await ask('tools/list',{},scope)).result,kinds=tools.find(t=>t.name===name)._meta['com.runeditrun/standing']
 assert.deepEqual(['mail','mail-second'].map(end=>kinds.find(k=>k.surface==='buoy.outreach.'+end).yes),['standing','needed'])
 assert.equal((await permit(leaver,'Cy')).status,201,'Staff say it again after the first message')
 assert.equal((await entry(leaver,'Cy')).blocked,null)
 const before=mails.length,held=await send(await args(leaver,'Cy'))
 assert.deepEqual([held.code,mails.length],['approval_required',before])
 const {summary}=(await request('approvals/'+held.error.approval.id)).approval
 assert.deepEqual(summary.recipients,['cy.leaver@customer.example.test'])
 assert.match(summary.items[2],/^This is the second message about this renewal\. The first was accepted on \d{4}-\d\d-\d\d for Ada leaver \(/)
 // The owner's Today shows the same: whom it is for, every word, that it is the second, and what a lasting yes would cover.
 const {tool:taker,arguments:business}=held.error.business_request
 const {ask:shown}=await app.pull('native-approval-read',{manager:business.actor,approval:business.id,decision:business.decision})
 assert.deepEqual([taker,shown.title,shown.subject,shown.to],['native_approval.reference','Send a renewal check-in','Cy leaver at Lab leaver',summary.recipients])
 assert.match(shown.text,/Hello Cy leaver,/)
 assert.match(shown.lines.join('\n'),/This is the second message about this renewal\. The first was accepted on \S+ for Ada leaver/)
 assert.match(shown.allows,/^Agents may send a second message about a renewal .*only to another person/)
 assert.equal(await approve(held,'once'),'executed')
 assert.deepEqual([mails.length,mails.at(-1).to],[before+1,'cy.leaver@customer.example.test'])
 const both=await read(leaver.id)
 const [first]=both.earlierDeliveries
 assert.deepEqual([both.delivery.status,first.status,both.delivery.requestedAt>first.requestedAt,both.permissions],['accepted','accepted',true,[]])

 // There is no third, for anybody.
 const third=await permit(leaver,'Di')
 assert.equal(third.status,409)
 assert.match(third.text,/Two messages about this renewal went out, on \S+ to Ada leaver and on \S+ to Cy leaver\. Buoy sends no third\./)
 const di=await api('/customer-people','POST',{kind:'contact',name:'Di leaver',accountIds:['leaver'],source:'Signed order'})
 await values(di.id,'leaver',{email:'di.leaver@customer.example.test',renewal_outreach:leaver.id+':check-in'})
 const {revision}=(await people()).records.find(p=>p.id===di.id)
 assert.equal((await send({...ada,contactRevision:revision})).code,'native_conflict')
 assert.equal(mails.length,before+1)

 // Whoever asks for the second one, and erases the first person meanwhile, the request keeps no trace of them.
 const erased=await customer('erased')
 assert.equal((await send(await args(erased,'Ada'))).result.status,'accepted')
 await permit(erased,'Bo')
 const waiting=await send(await args(erased,'Bo')),{revision:known}=(await people()).records.find(p=>p.id===erased.contactId),path='/customer-people/'+erased.contactId+'/privacy/'
 assert.equal(waiting.code,'approval_required')
 const {fingerprint}=await api(path+'preview','POST',{revision:known,emails:[]})
 await api(path+'erase','POST',{revision:known,confirmation:'Ada erased',request:{verificationMethod:'verified-offline',receivedDate:new Date(time.now).toISOString().slice(0,10),requesterReference:randomUUID()},fingerprint,emails:[],redactions:[]})
 const {approval}=await request('approvals/'+waiting.error.approval.id)
 assert.equal(approval.state,'expired')
 assert.doesNotMatch(JSON.stringify(approval),/Ada erased/)
 assert.match((await entry(erased,'Bo')).blocked,/record of the person who had the first message is gone/)
 assert.equal((await permit(erased,'Bo')).status,409)

 // A policy that names customer messages is the yes. Two agents ask for two successors at once, and one mail leaves.
 await app.refresh()
 const pair=await customer('pair')
 assert.equal((await attempt(pair)).result.status,'accepted')
 assert.equal((await press(mails.at(-1),'response=replied')).status,200)
 assert.deepEqual([(await permit(pair,'Bo')).status,(await permit(pair,'Di')).status],[201,201])
 const race=await Promise.all(['Bo','Di'].map(who=>args(pair,who))),sent=mails.length
 // The mail service's refusal sent nothing, and leaves the second turn open.
 relay.answer=()=>Response.json({},{status:403})
 assert.equal((await send(race[0])).result.status,'refused')
 assert.deepEqual([(await read(pair.id)).delivery.status,(await read(pair.id)).earlierDeliveries[0].response],['refused','replied'])
 // The one that went out keeps the renewal's place, so an earlier version does not take the renewal as open again.
 const kept=async()=>(await app.db.prepare('SELECT status,renewal_id IS NOT NULL AS place FROM buoy_outreach WHERE ? IN (renewal_id,joined_id) ORDER BY requested_at').bind(pair.id).all()).results
 assert.deepEqual(await kept(),[{status:'accepted',place:1},{status:'http-error',place:0}])
 relay.answer=accept
 const answers=await Promise.all(race.map(send))
 assert.equal(answers.filter(a=>a.result?.status==='accepted').length,1)
 assert.equal(mails.length,sent+2)
 assert.deepEqual(await kept(),[{status:'accepted',place:0},{status:'accepted',place:1}])

 // A renewal counts once, with the answer it got. The successor's stop holds everybody.
 const done=await cohort()
 assert.deepEqual([done.denominator-start.denominator,done.responses-start.responses],[5,1])
 later()
 assert.equal((await press(mails.at(-1),'response=stop')).status,200)
 assert.deepEqual((await read(pair.id)).permissions,[])
 const stopped=await cohort()
 assert.deepEqual([stopped.denominator,stopped.responses-start.responses,stopped.stops-start.stops],[done.denominator,1,1])
 const day=n=>new Date(time.now+n*86400000).toISOString().slice(0,10)
 const {rows}=(await tool('buoy.renewals.list',{cohort:{metric:'worklist',from:day(0),to:day(60)}})).cohort
 assert.match(rows.find(row=>row.name==='Lab pair').signals.find(s=>s.kind==='message-answered').detail,/asked for no more messages/)

 // Two renewals become one after Ada had her message about the first. The permissions that named the second one come along.
 const early=await customer('merged'),latest=async()=>(await api('/state')).accounts.find(a=>a.id==='merged').revision
 const terms=async extra=>api('/accounts/merged/contract','POST',{revision:await latest(),contract:{currency:'USD',contractStart:day(31),contractEnd:day(60),
  lines:[{product:'Service',quantity:1,amountMinor:12000,frequency:'annual',entitlements:'One'}],source:{reference:'Order 2',confirmedOn:day(-1)},...extra}})
 const renewals=async()=>(await api('/renewals')).records.filter(r=>r.accountId==='merged')
 assert.equal((await permit(early,'Cy')).status,201)
 assert.equal((await send(await args(early,'Ada'))).result.status,'accepted')
 const adaMail=mails.at(-1)
 await terms()
 const next=(await renewals()).find(r=>r.id!==early.id)
 await api('/renewals/'+next.id,'PUT',{revision:next.revision,stage:next.stage,ownerId:null,forecast:'at-risk',riskReasons:['Buyer left']})
 await values(early.contactId,'merged',{email:'merged@customer.example.test',renewal_outreach:next.id+':check-in'})
 for(const who of ['Bo','Di'])assert.equal((await permit({...early,id:next.id},who)).status,201)
 await terms({corrects:day(-335)})
 const [one,...more]=await renewals(),joined={...early,id:one.id},left=mails.length
 assert.equal(more.length,0)
 assert.match((await entry(joined,'Ada')).blocked,/nobody gets two/)
 assert.match((await entry(joined,'Cy')).blocked,/older than the first message/)
 // Bo says stop by telephone and another tool brings it. The agent that read the renewal before gets a refusal.
 const bo=await args(joined,'Bo')
 later()
 const heard=await ask('tools/call',{name:'buoy.stops.take',arguments:{stops:[{email:'bo.merged@customer.example.test',at:day(0),said_to:'By phone'}],idempotency_key:randomUUID()}},'stops:write')
 assert.equal(heard.result.structuredContent.taken,1)
 for(const who of ['Ada','Cy'])assert.equal((await send(await args(joined,who))).code,'native_conflict')
 assert.equal((await send(bo)).code,'native_conflict')
 assert.equal((await permit(joined,'Bo')).status,409)
 assert.equal(mails.length,left)
 // Di may have it, and that was the last one.
 assert.equal((await send(await args(joined,'Di'))).result.status,'accepted')
 assert.deepEqual([mails.length,mails.at(-1).to],[left+1,'di.merged@customer.example.test'])
 const {delivery,earlierDeliveries}=await read(joined.id)
 assert.deepEqual([delivery.status,earlierDeliveries.map(d=>d.status)],['accepted',['accepted']])
 assert.equal((await permit(joined,'Eve')).status,409)

 // Both people ask for contact, Ada through the link from before the two renewals became one. Each request waits once
 // and ends by itself. Bo's stop by telephone is Bo's alone, and asking opens no third message.
 const sentMails=mails.length,requests=async()=>(await api('/contact-requests?accountId=merged')).requests
 for(const mail of [adaMail,mails.at(-1),adaMail]){later();await app.request('/health');assert.match(await (await press(mail,'response=replied')).text(),/Your request is recorded/)}
 const [asked,last,...others]=await requests()
 assert.deepEqual([asked.contactName,last.contactName,asked.stopped,last.stopped,others],['Ada merged','Di merged',false,false,[]])
 const answer=({id,askedAt})=>api('/contact-requests/'+id+'/answered','POST',{askedAt,done:'Phoned'})
 await answer(asked)
 assert.deepEqual((await requests()).map(row=>row.id),[last.id])
 later();await app.request('/health');await press(adaMail,'response=replied')
 assert.deepEqual((await requests()).map(row=>row.contactName),['Di merged','Ada merged'])
 for(const row of await requests())await answer(row)
 assert.deepEqual(await requests(),[])
 assert.equal((await permit(joined,'Eve')).status,409)
 assert.equal(mails.length,sentMails)
}
