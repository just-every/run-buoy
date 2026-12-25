import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {publishPlay} from './signed-play-publication.mjs'
import {condition,playConfig,playFixture} from './play-fixture.mjs'
import {code} from './retention-fixture.mjs'
import {outreachMail} from './outreach-mail-fixture.mjs'

const today=()=>new Date().toISOString().slice(0,10)
const why=answer=>answer.result?.content?.[0]?.text??JSON.stringify(answer)
async function stopsLab(options){
 const lab=await outreachMail(options),{app,ask,people,api}=lab
 const call=async(name,args)=>{
  const answer=await ask('tools/call',{name:'buoy.stops.'+name,arguments:name==='take'?{...args,idempotency_key:randomUUID()}:args},'stops:read stops:write')
  assert.equal(code(answer),undefined,why(answer))
  return answer.result.structuredContent
 }
 const read=since=>call('read',since===undefined?{}:{since}),take=(stops,since)=>call('take',{stops,...(since===undefined?{}:{since})})
 const send=args=>ask('tools/call',{name:'buoy.outreach.send',arguments:{...args,idempotency_key:randomUUID()}},'renewals.list outreach.send')
 const lift=email=>app.request('/api/buoy/outreach/lift',{method:'POST',cookie:app.cookie,body:{email,confirmed:true}})
 const erase=async(id,name)=>{
  const {revision}=(await people()).records.find(p=>p.id===id),path='/customer-people/'+id+'/privacy/'
  const {fingerprint}=await api(path+'preview','POST',{revision,emails:[]})
  await api(path+'erase','POST',{revision,confirmation:name,request:{verificationMethod:'verified-offline',receivedDate:today(),requesterReference:randomUUID()},fingerprint,emails:[],redactions:[]})
 }
 const kept=async()=>JSON.stringify((await app.db.prepare('SELECT * FROM buoy_mail_optouts').all()).results)
 return {...lab,readStops:read,take,sendAs:send,lift,erase,kept}
}

/** An installation without the company's relay: stops travel with the agent. */
export async function companyStopsJourney(){
 const lab=await stopsLab(),{app,api,owner,mails,notices,customer,attempt,plan,press,settings,values,ask,tool,readStops,take,sendAs,lift,erase,kept}=lab
 try{
  await settings()
  // Nothing yet, and an empty list is fine.
  const empty=await readStops()
  assert.deepEqual(empty,{stops:[],mark:'0',more:false,address_unknown:0})
  assert.deepEqual(await take([]),{taken:0,already:0,newer_yes:[],unreadable:[]})
  assert.equal(code(await ask('tools/call',{name:'buoy.stops.read',arguments:{since:'yesterday'}},'stops:read')),'invalid_arguments')

  // The customer's own stop is read with its day and place.
  const first=await customer('first')
  assert.equal((await attempt(first)).result.status,'accepted')
  assert.equal((await press(mails[0],'response=stop')).status,200)
  const heard=await readStops(''),own=heard.stops[0]
  assert.deepEqual([heard.stops.length,own.email,own.at.slice(0,10),own.said_to],[1,'first@customer.example.test',today(),'Buoy, the stop link in a message'])
  assert.deepEqual(await readStops(heard.mark),{stops:[],mark:heard.mark,more:false,address_unknown:0})
  // Another spelling is the same person, and the first record keeps its day and words.
  assert.deepEqual(await take([{email:' Ada <FIRST@Customer.Example.test> ',at:'2026-03-31',said_to:'Platter'}]),{taken:0,already:1,newer_yes:[],unreadable:[]})
  assert.deepEqual((await readStops()).stops,[own])
  assert.match(why(await sendAs(await plan(await customer('again','First@customer.example.test')))),new RegExp('no more messages.*'+today()+'.*the stop link in a message.*Nothing was sent'))

  // A message a person was asked to approve does not leave once the stop arrives.
  const said={at:'2026-03-31',said_to:'Platter, the stop link in a message'}
  const held=await customer('held'),later=await customer('later')
  await app.refresh({...autonomousPolicy(),rules:[{id:'all',class:'*',do:'autonomous'},{id:'mail',class:'external',do:'approval',approver:['sponsor'],wait:'PT1H'}]})
  const waiting=await sendAs(await plan(held)),prepared=await plan(later)
  assert.equal(code(waiting),'approval_required')
  const path='/agents/api/approvals/'+waiting.result._meta['com.runeditrun/error'].approval.id
  const {approval:{revision,summary_sha256}}=await (await app.request(path,{cookie:app.cookie})).json()
  const count=mails.length,round=await take([{email:'HELD@customer.example.test',...said},{email:'later@customer.example.test',...said},{email:'not an address',...said},
   {email:'x@customer.example.test',at:'soon',said_to:'Platter'},{email:'y@customer.example.test',at:'2026-03-31',said_to:' '}],heard.mark)
  // One answer carries the round: what was taken, what cannot be read, and nothing that was just given.
  assert.deepEqual([round.taken,round.already,round.unreadable,round.stops],[2,0,[{row:2,why:'address'},{row:3,why:'day'},{row:4,why:'said_to'}],[]])
  assert.deepEqual((await readStops(round.mark)).stops,[])
  // Both were recorded in one moment, and a reader with the older mark gets both.
  assert.deepEqual((await readStops(heard.mark)).stops.map(row=>[row.email,row.at,row.said_to]),['held','later'].map(id=>[id+'@customer.example.test','2026-03-31T23:59:59.999Z',said.said_to]))
  const decided=await (await app.request(path+'/approve',{method:'POST',cookie:app.cookie,body:{revision,summary_sha256}})).json()
  assert.notEqual(decided.approval?.state,'executed')
  await app.refresh()
  assert.match(why(await sendAs(prepared)),/no more messages.*2026-03-31.*Platter, the stop link in a message.*Nothing was sent/)
  assert.equal(mails.length,count)
  assert.deepEqual(await take([{email:'held@customer.example.test',...said}]),{taken:0,already:1,newer_yes:[],unreadable:[]})
  // A stop from elsewhere is one person's. Somebody else at the same customer still gets theirs.
  const {id:bo}=await api('/customer-people','POST',{kind:'contact',name:'Bo held',accountIds:['held'],source:'Signed order'})
  await values(bo,'held',{email:'bo@customer.example.test',renewal_outreach:held.id+':check-in'})
  const {permissions}=await lab.read(held.id),open=permissions.filter(row=>!row.blocked)
  assert.deepEqual([permissions.length,open.length],[2,1])
  assert.equal(code(await sendAs({...await plan(held),contactRevision:open[0].contactRevision})),undefined)
  assert.deepEqual([mails.length,mails.at(-1).to],[count+1,'bo@customer.example.test'])
  const audit=await api('/audit?action=outreach.stops-taken')
  assert.equal(audit.entries.length,1)
  assert.match(audit.entries[0].actor,/^agent:\S+ for person:/)
  assert.ok(!JSON.stringify(audit).includes('customer.example.test'))

  // The owner records that a person asked for mail again. An older stop does not undo it, a later one does.
  assert.deepEqual(await (await lift('Later@customer.example.test')).json(),{lifted:true,optedOutHere:false})
  const late=await take([{email:'later@customer.example.test',...said}])
  assert.deepEqual([late.taken,late.already,late.newer_yes.map(row=>[row.email,row.yes_at.slice(0,10)])],[0,0,[['later@customer.example.test',today()]]])
  assert.ok(!(await readStops()).stops.some(row=>row.email.startsWith('later@')))
  assert.equal((await attempt(later)).result.status,'accepted')
  const newer=await take([{email:'later@customer.example.test',at:new Date(Date.now()+60000).toISOString(),said_to:'By phone'}])
  assert.deepEqual([newer.taken,newer.newer_yes],[1,[]])
  // Lifting the last stop never lets a new one slip under a reader's mark.
  assert.deepEqual((await readStops(round.mark)).stops.map(row=>row.email),['later@customer.example.test'])
  assert.equal((await lift('first@customer.example.test')).status,404)

  // A playbook message that is ready to go does not go.
  await api('/accounts/later/owner','PUT',{ownerId:owner})
  const {book,contact}=await publishPlay(api,owner,'later'),{id}=await contact()
  await values(id,'later',{email:'lead@customer.example.test',play_outreach:book.revision+':adoption'})
  const {enroll}=(await tool('buoy.playbook.list',{accountId:'later'})).plays[0]
  const {runId}=await tool('buoy.playbook.enroll',{...enroll,idempotency_key:randomUUID()})
  const next=()=>tool('buoy.playbook.progress',{accountId:'later',runId})
  await tool('buoy.playbook.advance',{...(await next()).next.args,idempotency_key:randomUUID()})
  const ready=await next()
  assert.equal(ready.next?.tool,'buoy.playbook.send',ready.reason)
  assert.equal((await take([{email:'lead@customer.example.test',at:'2026-05-01',said_to:'Nectar, a reply'}])).taken,1)
  const before=mails.length,refused=await ask('tools/call',{name:'buoy.playbook.send',arguments:{...ready.next.args,idempotency_key:randomUUID()}},'playbook.send')
  assert.ok(code(refused))
  assert.match((await next()).delivery.reason,/2026-05-01: Nectar, a reply/)
  assert.equal(mails.length,before)

  // A message from before 0101 names no contact, and one release filed its stop without the person. The update finds who it was.
  const long=await customer('long'),{result:past}=await attempt(long)
  await app.db.prepare("UPDATE buoy_outreach SET contact_id=NULL,address_hash=NULL,route='receiver',response='stop',responded_at='2026-02-03T04:05:06.000Z' WHERE id=?").bind(past.deliveryId).run()
  const nameless=await readStops()
  assert.equal(nameless.address_unknown,1)
  assert.equal((await attempt(await customer('sister','long@customer.example.test'))).result.status,'accepted','Without the person the stop reaches one account')
  // So it does for a message whose renewal became part of another. The permission still names the one that is gone.
  const taken=await customer('taken'),into=await customer('into')
  await values(into.contactId,'into',{email:'into@customer.example.test'})
  const {result:beside}=await attempt(taken)
  await app.db.batch([
   app.db.prepare("INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at) VALUES('joined-lab',?,'joined',?,'{}','system:renewals','Lab','2026-02-01T00:00:00.000Z')").bind(into.id,JSON.stringify({id:taken.id})),
   app.db.prepare("UPDATE buoy_outreach SET contact_id=NULL,address_hash=NULL,route='receiver',response='stop',responded_at='2026-02-04T04:05:06.000Z',renewal_id=NULL,joined_id=? WHERE id=?").bind(into.id,beside.deliveryId)])
  await app.db.prepare(await readFile('migrations/core/0107_buoy_outreach_contacts.sql','utf8')).run()
  const found=await readStops(nameless.mark)
  assert.deepEqual([found.address_unknown,found.stops.map(row=>[row.email,row.at.slice(0,10)])],[0,[['long@customer.example.test','2026-02-03'],['taken@customer.example.test','2026-02-04']]])
  assert.match(why(await sendAs(await plan(await customer('cousin','long@customer.example.test')))),/no more messages.*Nothing was sent/)
  // They say it again elsewhere. That is one later stop of the same person, and still one.
  assert.equal((await take([{email:'long@customer.example.test',at:'2026-05-03',said_to:'By phone'}])).taken,1)
  assert.deepEqual((await readStops(found.mark)).stops.map(row=>[row.email,row.said_to]),[['long@customer.example.test','By phone']])
  assert.equal((await readStops()).stops.filter(row=>row.email==='long@customer.example.test').length,1)

  // An answer that staff write down counts the same. A stop for an address nobody has recorded yet is read once it is.
  const phoned=await customer('phoned'),{result}=await attempt(phoned)
  await api('/outreach/'+result.deliveryId+'/answer','POST',{response:'stop'})
  assert.equal((await readStops()).stops.at(-1).said_to,'Buoy, an answer that staff recorded')
  const stranger=await take([{email:'stranger@customer.example.test',...said}],'')
  assert.equal(stranger.address_unknown,1)
  assert.ok(!stranger.stops.some(row=>row.email.startsWith('stranger@')))
  await customer('stranger')
  const named=await readStops(stranger.mark)
  assert.deepEqual(named.stops.map(row=>row.email),['stranger@customer.example.test'])

  // They say yes to another tool, and stop again here. Whoever holds the older mark hears of it, once, also when two agents bring it at one moment.
  const again={email:'stranger@customer.example.test',at:'2026-04-08T10:00:00.000Z',said_to:'Nectar, a reply'}
  assert.deepEqual((await Promise.all([take([again]),take([again])])).map(({taken,already})=>[taken,already]).sort(),[[0,1],[1,0]])
  const relisted=await readStops(named.mark)
  assert.deepEqual(relisted.stops,[again])
  // So does a tool that brings the first stop in the same call.
  const {already,stops:news}=await take([{email:again.email,...said}],named.mark)
  assert.deepEqual([already,news],[1,[again]])
  assert.deepEqual(await readStops(relisted.mark),{...relisted,stops:[]})
  assert.equal((await readStops()).stops.filter(row=>row.email===again.email).length,1)
  // The person's own link counts the same, and today given as a day alone is one stop however often it is brought.
  const {result:{status}}=await attempt(await customer('twice')),letter=mails.at(-1)
  assert.equal(status,'accepted')
  await take([{email:'twice@customer.example.test',...said}])
  const {mark:once}=await readStops()
  await press(letter,'response=stop')
  assert.deepEqual((await readStops(once)).stops.map(row=>[row.email,row.said_to]),[['twice@customer.example.test','Buoy, the stop link in a message']])
  const phone={email:again.email,at:today(),said_to:'By phone'}
  assert.deepEqual([(await take([phone])).taken,(await take([phone])).already],[1,1])

  // An apostrophe is part of an address like any other letter.
  const apostrophe="pat.o'brien@customer.example.test",pat=await plan(await customer('pat',apostrophe)),letterCount=mails.length
  assert.equal((await take([{email:apostrophe,...said}])).taken,1)
  assert.equal((await readStops()).stops.at(-1).email,apostrophe)
  assert.match(why(await sendAs(pat)),/no more messages.*2026-03-31.*Nothing was sent/)
  assert.equal(mails.length,letterCount)
  // The person whose address is what follows the apostrophe is somebody else.
  assert.equal((await take([{email:'brien@customer.example.test',...said}])).taken,1)
  assert.equal((await attempt(await customer('lee',"lee.o'brien@customer.example.test"))).result.status,'accepted')
  assert.equal(mails.length,letterCount+1)
  // An older Buoy kept a moved-in stop under what it read behind the apostrophe. It still holds.
  const kim=await plan(await customer('kim',"kim.o'neil@customer.example.test"))
  await app.db.prepare("INSERT INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at) VALUES(?,NULL,'moved-in','2026-01-02T03:04:05.000Z')")
   .bind(createHash('sha256').update('mail-address:neil@customer.example.test').digest('hex')).run()
  assert.equal((await readStops()).stops.at(-1).email,"kim.o'neil@customer.example.test")
  assert.match(why(await sendAs(kim)),/no more messages.*No day is known for it, and it holds here since 2026-01-02: The product used before Buoy.*Nothing was sent/)
  assert.equal(mails.length,letterCount+1)

  // An erased person stays stopped, by a one-way mark alone.
  await erase(held.contactId,'Ada held')
  const gone=await readStops('')
  assert.ok(!gone.stops.some(row=>row.email.startsWith('held@')))
  assert.equal(gone.address_unknown,2,'The erased person and brien@, whom Buoy never knew')
  assert.equal((await take([{email:'held@customer.example.test',...said}])).already,1)
  assert.equal((await take([{email:'held@customer.example.test',at:'2026-05-02',said_to:'Ada by phone'}])).taken,1)
  assert.equal((await readStops()).address_unknown,2)
  assert.doesNotMatch(await kept(),/@|Ada/)

  // The person's own sign-in mail still goes. A reminder by mail does not, and stays in Buoy.
  const offset=((12-new Date().getUTCHours()+36)%24)-12,dueDate=new Date(Date.now()+offset*3600000).toISOString().slice(0,10)
  await api('/settings/tasks','PUT',{remindDaysBefore:1,escalateAfterDays:2,timeZone:offset?`Etc/GMT${offset>0?'-':'+'}${Math.abs(offset)}`:'UTC'})
  await api('/accounts','POST',{id:'work',name:'Lab work',renewalDate:dueDate,noticeDays:0,renewalEvidence:'Signed order',billing:null,
   support:{observedAt:today(),reference:'Lab incident',openTickets:2,urgentTickets:1}})
  const assign=async title=>{
   const {id}=await api('/proposals','POST',{accountId:'work',kind:'playbook',payload:{title,dueDate}},201)
   await api('/proposals/'+id+'/approve','POST',{})
  }
  const remind=async title=>{
   await app.scheduled()
   return [notices.filter(mail=>mail.subject==='Due today: '+title).length,(await api('/state')).notifications.find(row=>row.title===title)?.emailLabel]
  }
  await assign('Call the lead')
  assert.deepEqual(await remind('Call the lead'),[1,'Email accepted by the mail provider'])
  // The next task and the daily digest are both waiting when the stop arrives.
  await assign('Write the recap')
  await api('/notifications/preferences','PUT',{frequency:'daily',modes:{mention:'digest',assignment:'digest',signal:'digest',approval:'digest'}})
  assert.equal((await take([{email:'owner@example.test',...said}])).taken,1)
  assert.deepEqual(await remind('Write the recap'),[0,'Email not sent: the person is no longer active or asked for no more mail'])
  assert.deepEqual((await api('/notifications')).digests.map(({email})=>email),['no-recipient'])
  assert.ok(!notices.some(mail=>mail.subject.includes('digest')))
  const letters=notices.length
  assert.equal((await app.request('/auth/magic-link',{method:'POST',body:{email:'owner@example.test'}})).status,202)
  assert.equal(notices.length,letters+1)

  // A thousand old stops fit in one call, and more than a thousand are read in parts without a gap.
  const many=Array.from({length:1000},(_,n)=>({email:`old${n}@list.example.test`,at:'2024-02-29',said_to:'The old newsletter list'}))
  const at=(await readStops()).mark,bulk=await take(many)
  assert.deepEqual([bulk.taken,bulk.already],[1000,0])
  assert.equal((await take(many)).already,1000)
  const extra=many.slice(0,5).map((row,n)=>({...row,email:`more${n}@list.example.test`}))
  assert.equal((await take(extra)).taken,5)
  await app.db.batch([...many,...extra].flatMap(({email},n)=>[
   app.db.prepare("INSERT INTO buoy_customer_people(id,kind,name,revision,created_at) VALUES(?,'contact',?,'r',?)").bind('list-'+n,'List '+n,today()),
   app.db.prepare("INSERT INTO buoy_customer_values(person_id,document) VALUES(?,json_object('email',?))").bind('list-'+n,email)]))
  const one=await readStops(at),two=await readStops(one.mark)
  assert.deepEqual([one.stops.length,one.more,two.stops.length,two.more],[1000,true,5,false])
  assert.equal(new Set([...one.stops,...two.stops].map(row=>row.email)).size,1005)

  // An installation without a Business grants the same two calls on a credential of its own.
  const {token}=await api('/agent-tokens','POST',{label:'Stop carrier',scopes:['stops:read','stops:write']})
  const local=async(name,args)=>(await app.request('/mcp',{method:'POST',token,headers:{'MCP-Protocol-Version':'2025-11-25','Mcp-Method':'tools/call','Mcp-Name':name},body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}}})).json()
  assert.equal((await local('buoy.stops.take',{stops:[],idempotency_key:randomUUID()})).result?.structuredContent.taken,0)
  assert.equal((await local('buoy.stops.read',{since:two.mark})).result?.structuredContent.stops.length,0)
 }finally{await app.close()}
}

/** What staff send themselves: a reviewed playbook draft and a survey invitation. */
export async function staffLetterStopsJourney(){
 const take=async(app,api,email)=>{
  const {token}=await api('/agent-tokens','POST',{label:'Stop carrier',scopes:['stops:write']}),name='buoy.stops.take'
  const args={stops:[{email,at:'2026-03-31',said_to:'Platter, the stop link in a message'}],idempotency_key:randomUUID()}
  const answer=await (await app.request('/mcp',{method:'POST',token,headers:{'MCP-Protocol-Version':'2025-11-25','Mcp-Method':'tools/call','Mcp-Name':name},body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}}})).json()
  assert.equal(answer.result?.structuredContent.taken,1,why(answer))
 }
 const refused=async response=>{
  assert.equal(response.status,409)
  assert.match(await response.text(),/no more messages.*2026-03-31: Platter, the stop link in a message.*Nothing was sent/)
 }
 const drafts=await playFixture()
 try{
  const {app,api,ownerId,create}=drafts,accountId=await create('stopped-draft'),address='csm@example.test'
  await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email:address,displayName:'Draft CSM',role:'member'}})
  const cookie=await app.signIn(address),csm=(await api('/state','GET',undefined,{cookie})).operator.id
  await api('/accounts/'+accountId+'/owner','PUT',{ownerId:csm})
  await api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId:csm,roleId:'csm',sharedAccountIds:[]})
  const {id}=await api('/customer-people','POST',{name:'Avery',kind:'contact',accountIds:[accountId],source:'Reviewed roster'})
  await api('/customer-fields','POST',{key:'email',label:'Email address',type:'text'})
  const {revision}=(await api('/customer-people')).records.find(p=>p.id===id)
  await api('/customer-people/'+id+'/fields','PUT',{revision,values:{email:'avery@customer.example.test'},sourceAccountId:accountId,source:'Reviewed roster'})
  const step={id:'draft',kind:'email-draft',title:'Draft an intro',template:{subject:'An intro',body:'Hi {{contact.name}}'}}
  const book=await api('/playbooks','POST',{config:playConfig(ownerId,{steps:[step]})})
  const run=await api('/playbooks/'+book.id+'/enroll','POST',{accountId,operationKey:'stopped-intro'})
  await app.scheduled()
  const path='/accounts/'+accountId+'/playbook-email-drafts',read=async()=>(await api(path,'GET',undefined,{cookie})).drafts[0]
  const act=(revision,action,extra={})=>app.request('/api/buoy'+path+'/'+run.id,{cookie,method:'POST',body:{revision,action,...extra}})
  const before=await read()
  assert.equal(before.content.body,'Hi Avery')
  assert.equal((await act(before.revision,'check-draft')).status,204)
  await take(app,api,'avery@customer.example.test')
  const after=await read()
  assert.equal(after.content,null)
  await refused(await act(after.revision,'check-draft'))
  await refused(await act(after.revision,'review',{contactId:id}))
 }finally{await drafts.app.close()}

 const surveys=await playFixture({secure:false,bindings:()=>({MAIL_PROVIDER:'development'})})
 try{
  const {app,api,ownerId,create}=surveys,accountId=await create('stopped-survey')
  const {id:personId}=await api('/customer-people','POST',{kind:'contact',name:'Survey contact',accountIds:[accountId],source:'Reviewed roster'})
  const book=await api('/playbooks','POST',{config:playConfig(ownerId,{name:'Detractor follow-up',entry:condition('survey.nps','lt',0)})})
  const invite=()=>app.request('/api/buoy/accounts/'+accountId+'/nps-invitations',{method:'POST',cookie:app.cookie,body:{personId,email:'Feedback@example.test',playbookId:book.id}})
  await take(app,api,'feedback@example.test')
  await refused(await invite())
  // The owner writes down that they asked for mail again, and the same invitation goes.
  await api('/outreach/lift','POST',{email:'feedback@example.test',confirmed:true})
  assert.ok((await invite()).ok)
 }finally{await surveys.app.close()}
}

/** With a Business its mail relay is the one list: Buoy tells it, and asks it before each letter. */
export async function relayStopsJourney(){
 const told=[],asked=[],known=new Map(),state={down:false}
 const outside=(path,body)=>{
  if(state.down)return Response.json({},{status:503})
  if(path==='opt-outs'){told.push(...body.opt_outs);return Response.json({invalid:[]})}
  assert.equal(path,'status')
  asked.push(...body.emails)
  const stopped=body.emails.filter(email=>known.has(email))
  return Response.json({outside:'on',opted_out:stopped,opt_outs:stopped.map(email=>({email,at:known.get(email)})),sends:[]})
 }
 const lab=await stopsLab({outside}),{app,api,mails,relay,customer,attempt,plan,press,settings,readStops,take,sendAs,lift,kept}=lab
 const until=async(check,label)=>{for(let n=0;n<100;n++){if(check())return;await wait(50)}assert.fail(label)}
 try{
  await settings()
  // The relay is down while the customer stops. Nothing is lost, and it is told once.
  const first=await customer('first')
  assert.equal((await attempt(first)).result.status,'accepted')
  assert.deepEqual([...new Set(asked)],['first@customer.example.test'])
  state.down=true
  assert.equal((await press(mails[0],'response=stop')).status,200)
  await app.scheduled()
  assert.deepEqual(told,[])
  state.down=false
  const {stops:[own],mark}=await readStops()
  await app.scheduled()
  assert.deepEqual(told,[{email:own.email,at:own.at}])
  await app.scheduled()
  assert.equal(told.length,1)
  // While it is up it hears of a stop at once, also of one an agent brings.
  const second=await customer('second')
  assert.equal((await attempt(second)).result.status,'accepted')
  await press(mails.at(-1),'List-Unsubscribe=One-Click')
  await until(()=>told.length===2,'The relay hears of the stop without waiting for the hourly job')
  await customer('third')
  await take([{email:'Third@customer.example.test',at:'2026-04-01T10:00:00+02:00',said_to:'By phone'}])
  assert.deepEqual(told.at(-1),{email:'third@customer.example.test',at:'2026-04-01T08:00:00.000Z'})
  // Buoy need not know the person. It keeps the address only until the relay has heard it.
  state.down=true
  await take([{email:'stranger@elsewhere.example.test',at:'2026-04-02T08:00:00Z',said_to:'By phone'}])
  assert.ok((await kept()).includes('stranger@elsewhere.example.test'))
  state.down=false
  await app.scheduled()
  await app.scheduled()
  assert.deepEqual(told.slice(3),[{email:'stranger@elsewhere.example.test',at:'2026-04-02T08:00:00.000Z'}])
  assert.ok(!(await kept()).includes('@'))
  // From before the relay was connected only a mark is left. Given once more, the relay hears it with the first day, and only once.
  const early={email:'early@elsewhere.example.test',at:'2026-01-02',said_to:'By phone'}
  await app.db.prepare("INSERT INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at) VALUES(?,NULL,json_object('from','taken','at','2026-01-02T23:59:59.999Z','said_to','Platter'),'2026-01-03T00:00:00.000Z')")
   .bind(createHash('sha256').update('mail-address:'+early.email).digest('hex')).run()
  for(let turn=0;turn<2;turn++)assert.equal((await take([early])).already,1)
  assert.deepEqual(told.splice(4),[{email:early.email,at:'2026-01-02T23:59:59.999Z'}])
  // A later stop is told again, once, of somebody Buoy knows and of somebody it does not.
  const more=[early.email,'third@customer.example.test'].map(email=>({email,at:'2026-04-08T10:00:00.000Z',said_to:'Nectar, a reply'}))
  assert.deepEqual([(await take(more)).taken,(await take(more)).already],[2,2])
  assert.deepEqual(told.splice(4).map(row=>row.email+row.at).sort(),more.map(row=>row.email+row.at))
  assert.ok(!(await kept()).includes('@'))

  // What a colleague hears by phone is told the same way: later than the stop before it, and for a caller Buoy does not know.
  const heard=(name,email)=>api('/accounts/third/no-mail','POST',{name,email},201)
  await heard('Ada third','')
  await until(()=>told.length===5,'The relay hears of a stop by phone at once')
  assert.deepEqual(told.splice(4).map(row=>[row.email,row.at.slice(0,10)]),[['third@customer.example.test',today()]])
  state.down=true
  await heard('A caller','Caller@elsewhere.example.test')
  await app.scheduled()
  assert.ok((await kept()).includes('caller@elsewhere.example.test'))
  state.down=false
  await app.scheduled()
  assert.deepEqual(told.splice(4).map(row=>row.email),['caller@elsewhere.example.test'])
  assert.ok(!(await kept()).includes('@'))

  // Somebody who stopped another tool gets no letter. Buoy keeps the relay's time and does not tell it back.
  known.set('fourth@customer.example.test','2026-02-03T04:05:06.000Z')
  const fourth=await customer('fourth'),args=await plan(fourth),count=mails.length
  assert.match(why(await sendAs(args)),/no more messages.*2026-02-03: The company’s mail relay.*Nothing was sent/)
  assert.equal(mails.length,count)
  assert.deepEqual((await readStops(mark)).stops.at(-1),{email:'fourth@customer.example.test',at:'2026-02-03T04:05:06.000Z',said_to:'The company’s mail relay'})
  await app.scheduled()
  assert.equal(told.length,4)

  // A later yes here stays, but the relay still refuses, and Buoy says so.
  const fifth=await customer('fifth')
  await take([{email:'fifth@customer.example.test',at:'2026-01-05',said_to:'Platter'}])
  known.set('fifth@customer.example.test','2026-01-05T23:59:59.999Z')
  assert.equal((await lift('fifth@customer.example.test')).status,200)
  assert.match(why(await sendAs(await plan(fifth))),/relay holds a stop this person gave on 2026-01-05.*cannot be taken back.*Nothing was sent/)
  assert.ok(!(await readStops()).stops.some(row=>row.email.startsWith('fifth@')))
  assert.equal(mails.length,count)

  // Without an answer the letter goes on, the relay refuses it, and that is a stop here too.
  state.down=true
  relay.answer=()=>Response.json({code:'business_mail_recipient_opted_out'},{status:403})
  const sixth=await attempt(await customer('sixth'))
  assert.equal(sixth.result.reason,'business_mail_recipient_opted_out')
  assert.deepEqual((await readStops()).stops.at(-1).said_to,'The company’s mail relay')
  state.down=false
  const total=told.length
  await app.scheduled()
  assert.equal(told.length,total)

  // The relay refuses a letter to somebody who stopped, and only mail marked as sign-in passes. So a colleague or a customer who stopped still gets in.
  const team=['colleague@example.test','champion@lab.example.test','owner@example.test'],passed=[]
  relay.answer=mail=>{
   if(team.includes(mail.to)&&mail.kind!=='auth')return Response.json({code:'business_mail_recipient_opted_out'},{status:403})
   passed.push([mail.to,mail.kind])
   return Response.json({messageId:'<t@relay.example.test>'},{status:202})
  }
  await take(team.map(email=>({email,at:'2026-04-03',said_to:'By phone'})))
  const invited=await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email:team[0],displayName:'A colleague',role:'member'}})
  assert.ok(invited.ok,await invited.text())
  await api('/portal-invitations','POST',{email:team[1],displayName:'Customer champion'})
  assert.equal((await app.request('/auth/magic-link',{method:'POST',body:{email:team[2]}})).status,202)
  await until(()=>passed.length===3,'The invitations and the sign-in link pass the relay')
  assert.deepEqual(passed,team.map(email=>[email,'auth']))
  // A customer letter never carries that mark.
  assert.equal((await attempt(await customer('seventh'))).result.status,'accepted')
  assert.ok(mails.filter(mail=>mail.to.endsWith('@customer.example.test')).every(mail=>!('kind' in mail)))
 }finally{await app.close()}
}
