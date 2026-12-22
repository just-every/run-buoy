import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pairedWorker} from './cohort-journey.mjs'
import {publishPlay} from './signed-play-publication.mjs'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {rpc,code} from './retention-fixture.mjs'

// One installation with only its own mail service. The fake is the Business
// relay at the network edge: it refuses attachments, as the real one does.
export async function outreachMailJourney({show=()=>{},root}={}){
 const url='https://relay.example.test/mail',key=randomUUID()+randomUUID(),mails=[],notices=[]
 let answer=()=>Response.json({messageId:'<m@relay.example.test>'},{status:202}),clock=Date.now()
 const mailRelay={url,async fetch(request){
  const body=await request.json()
  assert.equal(request.headers.get('authorization'),'Bearer '+key)
  assert.ok(!('attachments' in body))
  ;(body.to==='owner@example.test'?notices:mails).push(body)
  return answer()
 }}
 const app=await pairedWorker({root,mailRelay,mailSink:true,clock:()=>clock,
  bindings:()=>({MAIL_PROVIDER:'rer',MAIL_RELAY_URL:url,MAIL_API_KEY:key})})
 try{
  const {api}=app,owner=(await api('/state')).operator.id,day=n=>new Date(clock+n*86400000).toISOString().slice(0,10)
  const ask=async(method,params,scope)=>rpc(app,await app.signed(scope),method,params)
  const tool=async(name,args,label=name)=>{
   const answer=await ask('tools/call',{name,arguments:args},'renewals.list outreach.send playbook.list playbook.enroll playbook.progress playbook.advance playbook.send')
   const result=code(answer)??answer.result.structuredContent
   show(label,args,code(answer)?answer.error??answer.result:result)
   return result
  }
  const read=async id=>JSON.parse((await ask('resources/read',{uri:'buoy://renewals/'+id},'renewals.list')).result.contents[0].text).outreach
  const cohort=async()=>(await tool('buoy.renewals.list',{cohort:{metric:'outreach',template:'check-in',from:day(0),to:day(1)}})).cohort
  const people=()=>api('/customer-people')
  const values=async(id,accountId,values)=>api('/customer-people/'+id+'/fields','PUT',{revision:(await people()).records.find(p=>p.id===id).revision,
   values,sourceAccountId:accountId,source:'Signed order'})
  await api('/customer-fields','POST',{key:'email',label:'Email address',type:'text'})
  await api('/customer-fields','POST',{key:'renewal_outreach',label:'Permitted renewal and template',type:'text'})
  // Staff record the customer, the term, its risk, the contact and permission.
  const customer=async(id,email=id+'@customer.example.test')=>{
   await api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(30),noticeDays:7,renewalEvidence:'Signed order',billing:null,support:null})
   const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
   await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'USD',contractStart:day(-335),contractEnd:day(30),
    lines:[{product:'Service',quantity:1,amountMinor:12000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed order',confirmedOn:day(-335)}}})
   const row=(await api('/renewals')).records.find(r=>r.accountId===id)
   await api('/renewals/'+row.id,'PUT',{revision:row.revision,stage:row.stage,ownerId:null,forecast:'at-risk',riskReasons:['Quiet since May']})
   const contact=await api('/customer-people','POST',{kind:'contact',name:'Ada '+id,accountIds:[id],source:'Signed order'})
   await values(contact.id,id,{email,renewal_outreach:row.id+':check-in'})
   return {id:row.id,contactId:contact.id,accountId:id}
  }
  // The agent copies only what the renewal resource tells it.
  const plan=async renewal=>{
   const {revision}=JSON.parse((await ask('resources/read',{uri:'buoy://renewals/'+renewal.id},'renewals.list')).result.contents[0].text)
   const outreach=await read(renewal.id)
   show('renewal resource outreach','buoy://renewals/'+renewal.id,outreach)
   const permission=outreach.permissions[0]??{contactRevision:'none',template:'check-in',templateRevision:'none'}
   return {renewalId:renewal.id,renewalRevision:revision,contactRevision:permission.contactRevision,template:permission.template,
    ...(permission.templateRevision?{templateRevision:permission.templateRevision}:{}),idempotency_key:randomUUID()}
  }
  const attempt=async(renewal,label)=>{
   const args=await plan(renewal)
   return {args,result:await tool('buoy.outreach.send',args,label)}
  }
  const first=await customer('first')
  const {result}=await attempt(first,'before the owner turns mail on')
  if(root)return {result,mails}
  assert.equal(typeof result,'string')
  assert.equal(mails.length,0,'An installation sends nothing until its owner turns this on')
  assert.equal((await read(first.id)).route.route,'none')

  const text={subject:'Your {{account.name}} renewal',body:'Hello {{contact.name}},\nyour term ends {{account.renewalDate}}. <b>How is it going?</b>\nLab Supply, 1 Quay Road'}
  const settings=extra=>api('/outreach','PUT',{renewals:true,playbooks:true,templates:{'check-in':text},...extra})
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
  answer=()=>Response.json({},{status:500})
  const lost=await customer('lost'),uncertain=await attempt(lost,'provider answer lost')
  assert.equal(uncertain.result.status,'unconfirmed')
  answer=()=>Response.json({},{status:401})
  assert.equal((await tool('buoy.outreach.send',uncertain.args,'same key again')).status,'unconfirmed')
  assert.equal(typeof await tool('buoy.outreach.send',{...uncertain.args,idempotency_key:randomUUID()},'new key after a lost answer'),'string')
  assert.equal(mails.length,2)
  // A refusal sent nothing, so a new request may follow once it is fixed.
  const refused=await customer('refused'),no=await attempt(refused,'mail service refuses')
  assert.equal(no.result.status,'refused')
  assert.equal(no.result.reason,'provider_rejected')
  answer=()=>Response.json({messageId:'<n@relay.example.test>'},{status:202})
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
  const link=body=>new URL(body.text.match(/https?:\/\/\S+\/outreach\/\S+/)[0]).pathname
  assert.ok(mails[0].listUnsubscribe.includes(link(mails[0]))&&mails[0].listUnsubscribePost)
  const page=await app.request(link(mails[0]))
  assert.equal(page.status,200)
  assert.match(await page.text(),/Stop these messages/)
  assert.equal((await read(first.id)).delivery.response,null)
  const press=(mail,body)=>app.dispatch(new Request(app.origin+link(mail),{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body}))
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
   assert.ok(summary.items.includes(wording),'The approver reads the text that would be sent')
   return async()=>(await (await app.request(path+'/approve',{method:'POST',cookie:app.cookie,body:{revision,summary_sha256}})).json()).approval?.state
  }
  const approve=await decide('Renewing {{account.name}}')
  await settings()
  assert.notEqual(await approve(),'executed')
  assert.equal(mails.length,4)
  assert.equal(await (await decide(text.subject))(),'executed')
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
  clock+=1000
  assert.equal((await press(mails[3],'response=replied')).status,200)
  assert.match((await play()).delivery.reason,/customer answered/)
  // A person answers the customer, then records permission again.
  clock+=1000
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
  return {mails,notices,screen}
 }finally{await app.close()}
}
