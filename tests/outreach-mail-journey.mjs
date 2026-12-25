import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {publishPlay} from './signed-play-publication.mjs'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {code} from './retention-fixture.mjs'
import {outreachMail} from './outreach-mail-fixture.mjs'
import {offerLetter} from './offer-letter-journey.mjs'
import {renewalsTogether} from './renewals-together-journey.mjs'
import {secondPerson} from './outreach-second-person.mjs'

export async function outreachMailJourney({show=()=>{},root}={}){
 const lab=await outreachMail({show,root})
 const {app,api,owner,mails,notices,relay,time,ask,tool,read,cohort,values,customer,plan,attempt,link,press,text,settings}=lab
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
  // Somebody else there may get a second one. Ada gets none, by name or by address.
  time.now+=1000
  const allow=(name,email)=>app.request('/api/buoy/renewals/'+first.id+'/permission',{method:'POST',cookie:app.cookie,body:{name,email,template:'check-in',source:'Ada leaves'}})
  for(const [name,email] of [['Ada first','ada.new@customer.example.test'],['Someone','First@customer.example.test']]){
   const again=await allow(name,email)
   assert.equal(again.status,409)
   assert.match(await again.text(),/went out on \d{4}-\d\d-\d\d to Ada first\. Nobody gets two: a second one can only go to another person there\. Phone /)
  }
  assert.equal((await allow('Bo Later','bo@customer.example.test')).status,201)
  const [ada,bo]=['Ada first','Bo Later'].map(name=>async()=>(await read(first.id)).permissions.find(p=>p.body.startsWith('Hello '+name)))
  assert.match((await ada()).blocked,/had the message about this renewal, and nobody gets two/)
  const {blocked:none,contactRevision:successor}=await bo()
  assert.equal(none,null)

  // A lost answer stays uncertain, and is never repeated.
  relay.answer=()=>Response.json({},{status:500})
  const lost=await customer('lost'),uncertain=await attempt(lost,'provider answer lost')
  assert.equal(uncertain.result.status,'unconfirmed')
  relay.answer=()=>Response.json({},{status:401})
  assert.equal((await tool('buoy.outreach.send',uncertain.args,'same key again')).status,'unconfirmed')
  assert.equal(typeof await tool('buoy.outreach.send',{...uncertain.args,idempotency_key:randomUUID()},'new key after a lost answer'),'string')
  assert.equal(mails.length,2)
  // The mail service takes one and saving that fails. The agent does not read a refusal, and no key sends it again.
  relay.answer=()=>Response.json({messageId:'<u@relay.example.test>'},{status:202})
  const taken=await customer('taken'),handed=await plan(taken)
  await app.db.prepare("CREATE TRIGGER unsaved BEFORE UPDATE OF status ON buoy_outreach BEGIN SELECT RAISE(ABORT,'not saved'); END").run()
  const unsaved=await ask('tools/call',{name:'buoy.outreach.send',arguments:handed},'renewals.list outreach.send')
  await app.db.prepare('DROP TRIGGER unsaved').run()
  assert.equal(code(unsaved),'execution_failed')
  for(const idempotency_key of [handed.idempotency_key,randomUUID()])assert.equal(typeof await tool('buoy.outreach.send',{...handed,idempotency_key},'after the outcome was not saved'),'string')
  assert.deepEqual([(await read(taken.id)).delivery.status,mails.filter(m=>m.to==='taken@customer.example.test').length],['unconfirmed',1])
  mails.pop()
  relay.answer=()=>Response.json({},{status:401})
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
  // Her stop holds everybody there, so nobody is promised a message that could not leave.
  const nobody=await allow('Cy Later','cy@customer.example.test')
  assert.equal(nobody.status,409)
  assert.match(await nobody.text(),/Nobody at this customer can get this message\. Somebody at this customer said so on/)
  // Ada's stop holds the whole customer, so the message Bo was permitted never leaves.
  assert.deepEqual((await read(first.id)).permissions,[])
  assert.equal(typeof await tool('buoy.outreach.send',{...sentFirst.args,contactRevision:successor,idempotency_key:randomUUID()},'second person after a stop'),'string')
  assert.equal(mails.length,4)
  // The working list says it too, so nobody goes on waiting for an answer.
  const asked=async()=>{
   const day=n=>new Date(time.now+n*86400000).toISOString().slice(0,10)
   const {rows}=(await tool('buoy.renewals.list',{cohort:{metric:'worklist',from:day(0),to:day(60)}})).cohort
   return rows.flatMap(({name,signals})=>signals.filter(s=>s.kind==='message-answered').map(s=>[name,s.detail.replace(/\d{4}-\d\d-\d\d/,'DAY')]))
  }
  assert.deepEqual(await asked(),[['Lab first','On DAY the customer asked for no more messages. Buoy sends them none.']])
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
  assert.deepEqual((await asked()).filter(([name])=>name==='Lab refused'),[['Lab refused','On DAY the customer answered the message of this renewal, or asked you to get in touch.']])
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
  assert.deepEqual([done.denominator,done.refused,done.unconfirmed,done.responses],[3,0,2,2])
  const records=await api('/outreach')
  assert.equal(records.deliveries.length,6)
  // Staff recorded another answer first. The page promises a call only when the company was asked for one.
  await api('/outreach/'+records.deliveries.find(d=>d.accountId==='held').deliveryId+'/answer','POST',{response:'cancelled'})
  assert.match(await (await press(mails[4],'response=replied')).text(),/already have an answer[\s\S]*Stop these messages/)
  const screen=await (await app.request('/app/renewals',{cookie:app.cookie})).text()
  assert.match(screen,/Customer messages[\s\S]*This installation’s mail service/)

  // One text carries each customer's own saved offer. No risk has to be invented to send it.
  await settings({templates:{'check-in':{subject:'Our offer to {{account.name}}',body:'{{offer.price}} for {{offer.start}} to {{offer.end}}.\nLab Supply, 1 Quay Road'}}})
  const happy=await customer('happy','happy@customer.example.test',30,false),before=mails.length
  assert.equal((await read(happy.id)).permissions.length,0)
  const worried=await customer('worried'),unsaid=await read(worried.id)
  assert.match(unsaid.permissions[0].blocked,/saves the offer/)
  assert.equal(unsaid.permissions[0].body,null)
  assert.equal(typeof (await attempt(worried,'no offer saved')).result,'string')
  assert.equal(mails.length,before,'A text never leaves without its price')
  const {revision,renewalDate}=(await api('/renewals')).records.find(r=>r.id===happy.id)
  await api('/renewals/'+happy.id+'/paperwork','PUT',{revision,item:'offer',value:{decision:'offer',amountMinor:1250000,frequency:'annual',months:12},reference:'Same plan'})
  const told=(await attempt(happy)).result
  assert.equal(told.status,'accepted')
  assert.match(told.next,/buoy\.renewal\.offer_sent/,'The agent hears to record that the offer went out')
  const start=new Date(Date.parse(renewalDate)+86400000),end=new Date(start);end.setUTCFullYear(end.getUTCFullYear()+1);end.setUTCDate(end.getUTCDate()-1)
  assert.ok(mails.at(-1).text.startsWith(`12,500 USD for ${start.toISOString().slice(0,10)} to ${end.toISOString().slice(0,10)}.`))
  // Until somebody does, the answer is not told as if the customer had never heard of it.
  const left=await ask('tools/call',{name:'buoy.renewal.prepare',arguments:{accountId:happy.accountId,payload:{outcome:'churned',reason:'Left',evidence:'Letter',renewalId:happy.id,resultArrMinor:0},idempotency_key:randomUUID()}},'renewal.prepare')
  assert.match(left.result.structuredContent.approval.join('\n'),/Buoy wrote to the customer about this renewal on /)

  // The customer reads the first day the owner saved. Corrected terms hold the text until the offer is saved for them.
  const day=n=>new Date(time.now+n*86400000).toISOString().slice(0,10)
  const save=async()=>{
   const {revision}=(await api('/renewals')).records.find(r=>r.id===worried.id)
   await api('/renewals/'+worried.id+'/paperwork','PUT',{revision,item:'offer',value:{decision:'offer',amountMinor:1250000,frequency:'annual',months:12,firstDay:'2090-03-01'},reference:'Same plan'})
  }
  await save()
  const {revision:known}=(await api('/state')).accounts.find(a=>a.id===worried.accountId)
  await api('/accounts/'+worried.accountId+'/contract','POST',{revision:known,contract:{currency:'USD',contractStart:day(-300),contractEnd:day(64),corrects:day(-335),
   lines:[{product:'Service',quantity:1,amountMinor:12000,frequency:'annual',entitlements:'One'}],source:{reference:'Corrected order',confirmedOn:day(0)}}})
  assert.match((await read(worried.id)).permissions[0].blocked,/its terms were corrected/)
  const kept=mails.length
  assert.equal(typeof (await attempt(worried,'terms corrected since')).result,'string')
  assert.equal(mails.length,kept)
  time.now+=1000
  await save()
  assert.equal((await attempt(worried)).result.status,'accepted')
  assert.ok(mails.at(-1).text.startsWith('12,500 USD for 2090-03-01 to 2091-02-28.'))
  await offerLetter(lab)
  await renewalsTogether(lab)
  await settings()
  await secondPerson(lab)
  return {mails,notices,screen}
 }finally{await app.close()}
}
