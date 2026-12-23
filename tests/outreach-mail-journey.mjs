import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {publishPlay} from './signed-play-publication.mjs'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {code} from './retention-fixture.mjs'
import {outreachMail} from './outreach-mail-fixture.mjs'

export async function outreachMailJourney({show=()=>{},root}={}){
 const lab=await outreachMail({show,root})
 const {app,api,owner,mails,notices,relay,time,ask,tool,read,cohort,people,values,customer,plan,attempt,link,press,text,settings}=lab
 try{
  const first=await customer('first')
  const {result}=await attempt(first,'before the owner turns mail on')
  if(root)return {result,mails}
  assert.equal(typeof result,'string')
  assert.equal(mails.length,0,'An installation sends nothing until its owner turns this on')
  assert.equal((await read(first.id)).route.route,'none')
  assert.match((await read(first.id)).route.reason,/The owner can turn on sending/)

  await settings()
  const sentFirst=await attempt(first)
  assert.equal(sentFirst.result.status,'accepted')
  assert.equal(sentFirst.result.route,'mail')
  assert.deepEqual([mails.length,mails[0].to,mails[0].subject],[1,'first@customer.example.test','Your Lab first renewal'])
  assert.match(mails[0].text,/Hello Ada first,\nyour term ends/)
  assert.match(mails[0].html,/&lt;b&gt;/)
  // The same key returns the same receipt. A new key cannot send another.
  assert.deepEqual(await tool('buoy.outreach.send',sentFirst.args,'same key again'),sentFirst.result)
  assert.equal(typeof await tool('buoy.outreach.send',{...sentFirst.args,idempotency_key:randomUUID()},'new key, same renewal'),'string')
  assert.equal(mails.length,1)

  // A lost answer stays uncertain, and is never repeated.
  relay.answer=()=>Response.json({},{status:500})
  const lost=await customer('lost'),uncertain=await attempt(lost,'provider answer lost')
  assert.equal(uncertain.result.status,'unconfirmed')
  relay.answer=()=>Response.json({},{status:401})
  assert.equal((await tool('buoy.outreach.send',uncertain.args,'same key again')).status,'unconfirmed')
  assert.equal(typeof await tool('buoy.outreach.send',{...uncertain.args,idempotency_key:randomUUID()},'new key after a lost answer'),'string')
  assert.equal(mails.length,2)
  // A refusal sent nothing, so a new request may follow once it is fixed.
  const refused=await customer('refused'),no=await attempt(refused,'mail service refuses')
  assert.equal(no.result.status,'refused')
  assert.equal(no.result.reason,'provider_rejected')
  relay.answer=()=>Response.json({messageId:'<n@relay.example.test>'},{status:202})
  const partial=await cohort()
  assert.deepEqual([partial.denominator,partial.refused,partial.refusals],[1,1,[{reason:'provider_rejected',count:1}]])
  // New wording needs a new read: approval of the old text does not carry.
  await settings({templates:{'check-in':{...text,subject:'Renewing {{account.name}}'}}})
  assert.equal(typeof await tool('buoy.outreach.send',{...no.args,idempotency_key:randomUUID()},'old approved text'),'string')
  assert.equal(mails.length,3)
  await app.request('/api/buoy/agents/settings',{method:'PUT',cookie:app.cookie,body:{disabled:true}})
  assert.equal(typeof await tool('buoy.outreach.send',{...no.args,idempotency_key:randomUUID()},'while stopped'),'string')
  await api('/agents/settings','PUT',{disabled:false})
  // Two agents ask at once. One mail leaves.
  const race=await plan(refused)
  const both=await Promise.all([1,2].map(()=>tool('buoy.outreach.send',{...race,idempotency_key:randomUUID()},'two at once')))
  assert.equal(both.filter(r=>r.status==='accepted').length,1)
  assert.deepEqual([mails.length,mails[3].subject],[4,'Renewing Lab refused'])

  // The customer opens the link, which changes nothing, then opts out.
  assert.ok(mails[0].listUnsubscribe.includes(link(mails[0]))&&mails[0].listUnsubscribePost)
  const page=await app.request(link(mails[0]))
  assert.equal(page.status,200)
  assert.match(await page.text(),/Stop these messages/)
  assert.equal((await read(first.id)).delivery.response,null)
  assert.equal((await press(mails[0],'List-Unsubscribe=One-Click')).status,200)
  assert.equal((await read(first.id)).delivery.response,'stop')
  assert.equal((await app.request('/outreach/'+'a'.repeat(72))).status,404)
  // The same person on another account is opted out there as well.
  const second=await customer('second','First@customer.example.test'),blocked=await attempt(second,'opted out elsewhere')
  assert.equal(typeof blocked.result,'string')
  assert.match((await read(second.id)).permissions[0].blocked,/no more messages/)

  // An approval shows the exact text, and new wording ends it.
  const held=await customer('held')
  await app.refresh({...autonomousPolicy(),rules:[{id:'all',class:'*',do:'autonomous'},{id:'mail',class:'external',do:'approval',approver:['sponsor'],wait:'PT1H'}]})
  const decide=async wording=>{
   const args=await plan(held),answer=await ask('tools/call',{name:'buoy.outreach.send',arguments:args},'renewals.list outreach.send')
   assert.equal(code(answer),'approval_required')
   const path='/agents/api/approvals/'+answer.result._meta['com.runeditrun/error'].approval.id
   const {approval:{revision,summary_sha256,summary}}=await (await app.request(path,{cookie:app.cookie})).json()
   assert.ok(summary.text.startsWith('Subject: '+wording+'\n\nHello Ada held,'),'The approver reads the text that would be sent')
   assert.deepEqual(summary.recipients,['held@customer.example.test'])
   return async()=>(await (await app.request(path+'/approve',{method:'POST',cookie:app.cookie,body:{revision,summary_sha256}})).json()).approval?.state
  }
  const approve=await decide('Renewing Lab held')
  await settings()
  assert.notEqual(await approve(),'executed')
  assert.equal(mails.length,4)
  assert.equal(await (await decide('Your Lab held renewal'))(),'executed')
  assert.equal(mails.length,5)
  await app.refresh()

  // A playbook uses the same route. The list says what holds its message.
  await api('/accounts/refused/owner','PUT',{ownerId:owner})
  const {book,contact}=await publishPlay(api,owner,'refused'),{id}=await contact()
  const permit=(allowed=true)=>values(id,'refused',{email:'lead@customer.example.test',...(allowed?{play_outreach:book.revision+':adoption'}:{})})
  const play=async()=>(await tool('buoy.playbook.list',{accountId:'refused'})).plays[0]
  assert.match((await play()).delivery.reason,/Record the contact’s address/)
  await permit()
  assert.equal((await play()).delivery.ready,true)
  time.now+=1000
  assert.equal((await press(mails[3],'response=replied')).status,200)
  assert.match((await play()).delivery.reason,/customer answered/)
  // A person answers the customer, then records permission again.
  time.now+=1000
  await permit(false)
  await permit()
  const {enroll,delivery}=await play()
  assert.equal(delivery.ready,true)
  const {runId}=await tool('buoy.playbook.enroll',{...enroll,idempotency_key:randomUUID()})
  const next=async()=>tool('buoy.playbook.progress',{accountId:'refused',runId})
  await tool('buoy.playbook.advance',{...(await next()).next.args,idempotency_key:randomUUID()})
  const ready=await next(),args={...ready.next?.args,idempotency_key:randomUUID()}
  assert.equal(ready.next?.tool,'buoy.playbook.send',ready.reason)
  const sent=await tool('buoy.playbook.send',args)
  assert.deepEqual([sent.status,sent.route,mails.length],['accepted','mail',6])
  assert.deepEqual(await tool('buoy.playbook.send',args,'same key again'),sent)
  assert.equal((await next()).handoff.route,'mail')
  assert.equal(mails.length,6)
  assert.equal((await press(mails[5],'response=stop')).status,200)
  assert.equal(await play(),undefined)

  await app.scheduled()
  assert.ok(notices.some(m=>/asked you to get in touch/.test(m.subject)),'The account owner hears of the reply')
  const done=await cohort()
  assert.deepEqual([done.denominator,done.refused,done.unconfirmed,done.responses],[3,0,1,2])
  const records=await api('/outreach')
  assert.equal(records.deliveries.length,5)
  const screen=await (await app.request('/app/renewals',{cookie:app.cookie})).text()
  assert.match(screen,/Customer messages[\s\S]*This installation’s mail service/)

  // One form on the renewal records what the agent needs, and sends nothing.
  const day=n=>new Date(time.now+n*86400000).toISOString().slice(0,10)
  const allow=async(id,email,extra={})=>{
   await api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(30),noticeDays:7,renewalEvidence:'Signed order',billing:null,support:null})
   const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
   await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'USD',contractStart:day(-335),contractEnd:day(30),
    lines:[{product:'Service',quantity:1,amountMinor:12000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed order',confirmedOn:day(-335)}}})
   const row=(await api('/renewals')).records.find(r=>r.accountId===id)
   // The agent is told where the form is, and the owner finds it there.
   const page=new URL((await read(row.id)).permit.page)
   assert.match(await (await app.request(page.pathname+page.search,{cookie:app.cookie})).text(),new RegExp('id="'+page.hash.slice(1)+'"'))
   const post=fields=>app.dispatch(new Request(app.origin+'/app/renewals',{method:'POST',redirect:'manual',headers:{origin:app.origin,cookie:app.cookie,'content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({action:'outreach-permit',renewalId:row.id,accountId:id,revision:row.revision,name:'Ada '+id,email,template:'check-in',source:'Said yes by phone',reason:'No answer since May',agreed:'on',...fields})}))
   return {renewal:{id:row.id},status:(await post(extra)).status,post}
  }
  const contacts=async id=>(await people()).records.filter(p=>p.accountIds.includes(id))
  const unsaid=await allow('unsaid','unsaid@customer.example.test',{agreed:''})
  assert.equal(unsaid.status,400,'Without the contact’s yes nothing is recorded')
  assert.deepEqual([await contacts('unsaid'),(await read(unsaid.renewal.id)).permissions],[[],[]])
  assert.equal((await unsaid.post({})).status,303)
  assert.equal(mails.length,6)
  assert.equal((await attempt(unsaid.renewal,'allowed with one form')).result.status,'accepted')
  assert.deepEqual([mails.length,mails[6].to,(await contacts('unsaid')).length],[7,'unsaid@customer.example.test',1])
  // The form does not lift an earlier opt-out.
  const stopped=await allow('stopped','first@customer.example.test')
  assert.equal(stopped.status,303)
  assert.match((await read(stopped.renewal.id)).permissions[0].blocked,/no more messages/)
  assert.equal(typeof (await attempt(stopped.renewal,'opted out, then allowed')).result,'string')
  assert.equal(mails.length,7)
  return {mails,notices,screen}
 }finally{await app.close()}
}
