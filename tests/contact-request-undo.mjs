// Pass the separate, unmodified build root of the previous signed release, and the one before it to start there.
// One store goes (older →) previous → current → previous → current with customers who asked for contact on each,
// and one record of each kind that only the current release writes.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile,readdir,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {unstable_splitSqlQuery as splitSql} from 'wrangler'
import {heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {mailAllowed} from './outreach-mail-fixture.mjs'
import {reopenWorker} from './reopen-worker.mjs'
import {code,rpc} from './retention-fixture.mjs'

assert.ok(process.argv[2],'Pass the built previous release root')
const current=process.cwd(),previous=resolve(process.argv[2]),first=resolve(process.argv[3]??process.argv[2])
assert.notEqual(previous,current)
const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10)
const relay='https://relay.example.test/mail',mails=[],links={},everything={...heldPolicy(),rules:[{id:'all',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]}
const take=async request=>{mails.push(await request.json());return Response.json({messageId:'<m@relay.example.test>'},{status:202})}
const settings={MAIL_PROVIDER:'rer',MAIL_FROM:'auth@example.test',MAIL_RELAY_URL:relay,MAIL_API_KEY:randomUUID()+randomUUID(),SESSION_SECRET:randomUUID()}
const app=await pairedWorker({root:first,keepPersistence:true,mailSink:true,clock:Date.now,mailRelay:{url:relay,fetch:take},bindings:()=>settings,initialPolicy:mailAllowed()})
const {origin,directory,trust,cookie,signed}=app

function lab(request,submit){
 const api=async(path,method='GET',body)=>{const response=await request('/api/buoy'+path,{method,body,cookie}),value=await response.json();assert.ok(response.ok,method+' '+path+' '+response.status+' '+JSON.stringify(value));return value}
 const mcp=async(method,params,scope='renewals.list outreach.send')=>rpc({request},await signed(scope),method,params)
 const renewal=async id=>(await api('/renewals')).records.find(row=>row.accountId===id)
 const write=async(id,name)=>{
  const row=await renewal(id)
  await api('/renewals/'+row.id+'/permission','POST',{name:name+' '+id,email:name.toLowerCase()+'.'+id+'@customer.example.test',template:'check-in',source:'Phone call'})
  const read=JSON.parse((await mcp('resources/read',{uri:'buoy://renewals/'+row.id})).result.contents[0].text),found=read.outreach.permissions.find(row=>!row.blocked)
  const answer=await mcp('tools/call',{name:'buoy.outreach.send',arguments:{renewalId:row.id,renewalRevision:read.revision,contactRevision:found.contactRevision,template:'check-in',templateRevision:found.templateRevision,idempotency_key:randomUUID()}})
  assert.equal(code(answer),undefined,JSON.stringify(answer.result?.content??answer.error))
  links[id+' '+name]=new URL(mails.at(-1).text.match(/https?:\/\/\S+\/outreach\/\S+/)[0]).pathname
 }
 const send=async id=>{
  await api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(30),noticeDays:7,renewalEvidence:'Signed order',billing:null,support:null})
  const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
  await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'USD',contractStart:day(-335),contractEnd:day(30),
   lines:[{product:'Service',quantity:1,amountMinor:12000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed order',confirmedOn:day(-335)}}})
  const row=await renewal(id)
  await api('/renewals/'+row.id,'PUT',{revision:row.revision,stage:row.stage,ownerId:null,forecast:'at-risk',riskReasons:['Quiet']})
  await write(id,'Ada')
 }
 const press=async(id,response='replied',name='Ada')=>{const answer=await submit(links[id+' '+name],'response='+response);assert.equal(answer.status,200);return answer.text()}
 const said=async id=>(await api('/outreach')).deliveries.find(d=>d.accountId===id)
 const record=async id=>api('/outreach/'+(await said(id)).deliveryId+'/answer','POST',{response:'replied'})
 const open=async id=>(await api('/contact-requests'+(id?'?accountId='+id:''))).requests
 const waiting=async()=>(await open()).map(row=>row.contactName).sort()
 const answer=async id=>{for(const row of await open(id))await api('/contact-requests/'+row.id+'/answered','POST',{askedAt:row.askedAt,done:'Phoned '+row.contactName})}
 // What an agent records about the one request of an account.
 const close=async id=>{const [{id:requestId,askedAt}]=await open(id);return mcp('tools/call',{name:'buoy.outreach.answered',arguments:{accountId:id,requestId,askedAt,done:'The owner met Ada '+id,idempotency_key:randomUUID()}},'task.complete')}
 const approval=async(id,body)=>(await request('/agents/api/approvals/'+id+(body?'/approve':''),{method:body?'POST':'GET',body,cookie})).json()
 const erase=async name=>{
  const {id,revision}=(await api('/customer-people')).records.find(person=>person.name===name),path='/customer-people/'+id+'/privacy/',{fingerprint}=await api(path+'preview','POST',{revision,emails:[]})
  await api(path+'erase','POST',{revision,confirmation:name,request:{verificationMethod:'verified-offline',receivedDate:day(0),requesterReference:randomUUID()},fingerprint,emails:[],redactions:[]})
 }
 const pages=async()=>{for(const path of ['/app','/app/notifications','/app/renewals','/app/accounts/old','/agents'])assert.equal((await request(path,{cookie})).status,200,path)}
 return {api,send,write,press,said,record,waiting,answer,close,approval,erase,pages}
}
const form=dispatch=>(path,body)=>dispatch(origin+path,{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body})
async function open(root,run,before){
 const {mf,request}=await reopenWorker({root,origin,directory,bindings:{...settings,...trust},outboundService:request=>request.url===relay?take(request):new Response(null,{status:500})})
 try{
  const db=await mf.getD1Database('DB')
  if(before)await upgrade(db,before,root)
  await run(lab(request,form((...args)=>mf.dispatchFetch(...args))),db,document=>app.refresh(document,{},mf))
 }finally{await mf.dispose()}
}
const migrations=async root=>(await readdir(join(root,'migrations/core'))).filter(file=>file.endsWith('.sql')).sort()
async function upgrade(db,from,to){
 const old=new Set(await migrations(from)),added=(await migrations(to)).filter(file=>!old.has(file))
 for(const file of added)await db.batch(splitSql(await readFile(join(to,'migrations/core',file),'utf8')).map(sql=>db.prepare(sql)))
 console.log('Applied '+added.join(', '))
}
const notes=async db=>(await db.prepare("SELECT done FROM buoy_contact_answers ORDER BY done").all()).results.map(row=>row.done)
const copies=async(db,words)=>db.prepare('SELECT count(*) AS n FROM agent_door_approvals WHERE instr(saved,?)>0').bind(words).first('n')
/** The previous release: a second person at the same customer gets a message and asks for contact too. */
async function second(l){
 await l.pages()
 await l.write('old','Bo')
 assert.match(await l.press('old','replied','Bo'),/We will get in touch/)
}
try{
 try{
  const l=lab(app.request,form((url,options)=>app.dispatch(new Request(url,options))))
  await l.api('/outreach','PUT',{renewals:true,playbooks:false,templates:{'check-in':{subject:'Your renewal',body:'Your term ends {{account.renewalDate}}.\nLab, 1 Quay Road'}}})
  for(const id of ['old','noted','later','met'])await l.send(id)
  assert.match(await l.press('old'),/We will get in touch/)
  assert.equal(await app.db.prepare('SELECT count(*) AS n FROM buoy_inbox').first('n'),0,'That release promises contact and tells nobody')
  await l.record('noted')
  if(first===previous)await second(l)
 }finally{await app.close()}
 if(first!==previous)await open(previous,second,first)

 let held
 await open(current,async(l,db,refresh)=>{
  assert.deepEqual(await l.waiting(),['Ada noted','Ada old','Bo old'],'Requests from before the upgrade are found at once, and each person once')
  await l.press('old');await l.press('later');await l.press('met')
  assert.deepEqual(await l.waiting(),['Ada later','Ada met','Ada noted','Ada old','Bo old'])
  // One of each: what staff did, what an agent recorded, an answer that staff heard elsewhere, and an agent's that waits.
  await l.answer('old');await l.answer('noted')
  await refresh(everything)
  for(const id of ['met','later']){
   const wait=await l.close(id);assert.equal(code(wait),'approval_required')
   held=wait.result._meta['com.runeditrun/error'].approval.id
   if(id==='met'){const {approval}=await l.approval(held),yes=await l.approval(held,{revision:approval.revision,summary_sha256:approval.summary_sha256});assert.equal(yes.approval.state,'executed')}
  }
  await refresh(mailAllowed())
  await l.send('fresh');await l.send('told');await l.record('told');await l.pages()
  assert.deepEqual(await notes(db),['Phoned Ada noted','Phoned Ada old','Phoned Bo old','Staff recorded an answer given elsewhere.','The owner met Ada met'])
  assert.deepEqual(await l.waiting(),['Ada later'])
 },previous)
 await open(previous,async(l,db)=>{
  // The previous release knows nothing of the marks. Its pages, answers and opt-outs work as before.
  await l.pages()
  assert.deepEqual([(await l.said('old')).response,(await l.said('later')).response],['replied','replied'])
  assert.match(await l.press('fresh'),/We will get in touch/)
  // It has no such tool, so a yes to what an agent left waiting records nothing.
  const {approval:{revision,summary_sha256}}=await l.approval(held),yes=await l.approval(held,{revision,summary_sha256})
  console.log('The previous release answers the waiting record with '+(yes.approval?.state??yes.error?.code??JSON.stringify(yes).slice(0,200)))
  assert.equal((await notes(db)).length,5)
  // Erasing a contact or an account here takes their words along as well.
  assert.deepEqual([await copies(db,'met Ada met'),await copies(db,'met Ada later')],[1,1])
  await l.erase('Ada met')
  await l.api('/accounts/later','DELETE',{confirmation:'Lab later'})
  assert.deepEqual([await copies(db,'met Ada met'),await copies(db,'met Ada later')],[0,0])
  assert.deepEqual(await notes(db),['','Phoned Ada noted','Phoned Ada old','Phoned Bo old','Staff recorded an answer given elsewhere.'])
  assert.match(await l.press('noted','stop'),/You are opted out/)
 })
 await open(current,async(l,db)=>{
  assert.deepEqual(await l.waiting(),['Ada fresh'],'What was answered stays answered, and a request made in between is found')
  assert.equal((await l.api('/outreach')).deliveries.filter(d=>/^Phoned (Ada|Bo) old$/.test(d.done)).length,2)
  await l.press('old')
  assert.deepEqual(await l.waiting(),['Ada fresh','Ada old'])
  await l.answer('old')
  assert.equal((await notes(db)).filter(done=>done==='Phoned Ada old').length,2,'Asking again keeps what was done the first time')
  await l.pages()
 })
 assert.equal(mails.length,7,'Nothing here wrote to a customer again')
 console.log('CONTACT REQUESTS PASS '+(first===previous?'':'older → ')+'previous → current → previous → current')
}finally{await rm(directory,{recursive:true,force:true})}
