// Pass the separate, unmodified build root of the previous signed release.
// One store goes previous → current → previous → current with one record of each kind that only the current release writes.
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
const current=process.cwd(),previous=resolve(process.argv[2])
assert.notEqual(previous,current)
const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10)
// It is noon at this company whenever the rehearsal runs, so the weekly mail is due.
const ahead=12-new Date().getUTCHours(),timing={remindDaysBefore:2,escalateAfterDays:1,timeZone:ahead?'Etc/GMT'+(ahead>0?'-':'+')+Math.abs(ahead):'UTC'}
const relay='https://relay.example.test/mail',mails=[],stray=[]
const take=async request=>{mails.push(await request.json());return Response.json({messageId:'<m@relay.example.test>'},{status:202})}
const settings={MAIL_PROVIDER:'rer',MAIL_FROM:'auth@example.test',MAIL_RELAY_URL:relay,MAIL_API_KEY:randomUUID()+randomUUID(),SESSION_SECRET:randomUUID()}
const app=await pairedWorker({root:previous,keepPersistence:true,mailSink:true,clock:Date.now,mailRelay:{url:relay,fetch:take},bindings:()=>settings,initialPolicy:mailAllowed()})
const {origin,directory,trust,cookie,signed}=app,SCOPES='renewals.list outreach.send'
const to=address=>mails.filter(mail=>mail.to===address),letters=()=>mails.filter(mail=>mail.to!=='owner@example.test').map(mail=>mail.to)

function lab(request){
 const api=async(path,method='GET',body,expected)=>{const response=await request('/api/buoy'+path,{method,body,cookie}),value=await response.json();assert.ok(expected?response.status===expected:response.ok,method+' '+path+' '+response.status+' '+JSON.stringify(value));return value}
 const mcp=async(method,params)=>rpc({request},await signed(SCOPES),method,params)
 const row=async id=>(await api('/renewals')).records.find(r=>r.accountId===id)
 const read=async id=>JSON.parse((await mcp('resources/read',{uri:'buoy://renewals/'+(await row(id)).id})).result.contents[0].text)
 const permit=async(id,who)=>api('/renewals/'+(await row(id)).id+'/permission','POST',{name:who+' '+id,email:who.toLowerCase()+'.'+id+'@customer.example.test',template:'check-in',source:'Signed order'})
 const args=async(id,who)=>{
  const {revision,outreach}=await read(id),found=outreach.permissions.find(p=>p.body.startsWith('Hello '+who+' '))
  return {renewalId:(await row(id)).id,renewalRevision:revision,contactRevision:found.contactRevision,template:'check-in',templateRevision:found.templateRevision}
 }
 const send=async input=>mcp('tools/call',{name:'buoy.outreach.send',arguments:{...input,idempotency_key:randomUUID()}})
 const person=async(path,body)=>(await request('/agents/api/'+path,{method:body?'POST':'GET',body,cookie})).json()
 const customer=async(id,ends,noticeDays)=>{
  await api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(ends),noticeDays,renewalEvidence:'Order '+id,billing:null,support:null})
  const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
  await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'EUR',contractStart:day(ends-364),contractEnd:day(ends),
   lines:[{product:'Service',quantity:1,amountMinor:120000,frequency:'annual',entitlements:'One'}],source:{reference:'Order '+id,confirmedOn:day(-1)}}})
  const {id:renewal,revision:known,stage}=await row(id)
  await api('/renewals/'+renewal,'PUT',{revision:known,stage,ownerId:null,forecast:'at-risk',riskReasons:['Quiet']})
 }
 const pages=async()=>{for(const path of ['/app','/app/renewals','/app/accounts/gale'])assert.equal((await request(path,{cookie})).status,200,path)}
 const told=async()=>(await mcp('tools/call',{name:'buoy.renewals.list',arguments:{cohort:{metric:'notice_days',from:day(-1),to:day(15)}}})).result.structuredContent.cohort.rows.map(r=>[r.accountId,r.told.map(({mail})=>mail)])
 const press=async(mail,response)=>(await request(new URL(mail.text.match(/https?:\/\/\S+\/outreach\/\S+/)[0]).pathname,{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},raw:'response='+response})).status
 return {api,row,read,permit,args,send,person,customer,pages,told,press}
}
const once=[['dale',['accepted by the mail service']],['gale',['accepted by the mail service']]]
const everything={...heldPolicy(),rules:[{id:'all',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]}
const migrations=async root=>(await readdir(join(root,'migrations/core'))).filter(file=>file.endsWith('.sql')).sort()
async function upgrade(db){
 const old=new Set(await migrations(previous)),added=(await migrations(current)).filter(file=>!old.has(file))
 for(const file of added)await db.batch(splitSql(await readFile(join(current,'migrations/core',file),'utf8')).map(sql=>db.prepare(sql)))
 console.log('Applied '+added.join(', '))
}
async function open(root,run,prepare=async()=>{}){
 const {mf}=await reopenWorker({root,origin,directory,bindings:{...settings,...trust},outboundService:request=>{
  if(request.url===relay)return take(request)
  stray.push(request.url)
  return new Response(null,{status:500})
 }})
 const request=(path,{method='GET',body,raw,token,cookie,headers}={})=>mf.dispatchFetch(origin+path,{method,redirect:'manual',
  headers:{origin,...headers,...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{}),...(cookie?{cookie}:{})},...(body||raw?{body:raw??JSON.stringify(body)}:{})})
 const hourly=async()=>assert.equal((await (await mf.getWorker()).scheduled({cron:'0 * * * *',scheduledTime:new Date()})).outcome,'ok')
 const db=await mf.getD1Database('DB')
 try{await prepare(db);await run(lab(request),hourly,document=>app.refresh(document,{},mf),db)}finally{await mf.dispose()}
}
try{
 try{
  const l=lab(app.request)
  await l.api('/settings/tasks','PUT',timing)
  await l.api('/outreach','PUT',{renewals:true,playbooks:false,templates:{'check-in':{subject:'Our offer to {{account.name}}',body:'Hello {{contact.name}},\nyour term ends {{account.renewalDate}}.\nLab, 1 Quay Road'}}})
  for(const id of ['gale','dale'])await l.customer(id,30,25)
  await l.permit('gale','Ada')
  assert.equal(code(await l.send(await l.args('gale','Ada'))),undefined)
 }finally{await app.close()}
 assert.deepEqual(mails.map(mail=>mail.to),['ada.gale@customer.example.test'],'The previous release mails nobody about a last notice day')

 let waiting
 await open(current,async(l,hourly,refresh)=>{
  await hourly();await hourly()
  const [first,...more]=to('owner@example.test')
  assert.equal(more.length,0)
  assert.match(first.subject,/^2 last days to give notice by .*: 2,400 EUR a year$/)
  assert.deepEqual(await l.told(),once)
  // The letter from before the update counts as the first, and Bo gets the second.
  await l.permit('gale','Bo')
  assert.equal(code(await l.send(await l.args('gale','Bo'))),undefined)
  // One page for the offer and its message. Then a second one that waits for a person.
  await l.api('/outreach','PUT',{renewals:true,playbooks:false,templates:{'check-in':{subject:'Our offer to {{account.name}}',body:'Hello {{contact.name}},\n{{offer.price}} for {{offer.start}} to {{offer.end}}.\nLab, 1 Quay Road'}}})
  const letter={offer:{decision:'offer',amountMinor:130000,frequency:'annual',months:12},reference:'Price review',name:'Ada dale',email:'ada.dale@customer.example.test',template:'check-in',source:'She asked'}
  const path='/renewals/'+(await l.row('dale')).id+'/letter',{seal}=await l.api(path+'?letter='+encodeURIComponent(JSON.stringify(letter)))
  assert.equal((await l.api(path,'POST',{...letter,seal})).status,'accepted')
  await l.permit('dale','Bo')
  const second=await l.args('dale','Bo')
  await refresh(everything)
  const held=await l.send(second)
  assert.equal(code(held),'approval_required');waiting=held.result._meta['com.runeditrun/error'].approval.id
  await refresh(mailAllowed())
  assert.equal((await l.api('/settings/tasks','PUT',{...timing,noticeMail:false})).tasks.noticeMail,false)
  await l.pages()
 },upgrade)
 const sent=['ada.gale','bo.gale','ada.dale'].map(name=>name+'@customer.example.test')
 assert.deepEqual(letters(),sent)

 await open(previous,async(l,hourly)=>{
  const count=mails.length
  await hourly();await l.pages()
  assert.equal(mails.length,count,'The previous release mails nobody about a last notice day')
  // Both messages show, and no third leaves. The offer that went out with the letter reads as sent.
  const {outreach}=await l.read('gale')
  assert.deepEqual([outreach.delivery.status,(outreach.earlierDeliveries??[]).map(d=>d.status)],['accepted',['accepted']])
  const {offer}=await l.read('dale')
  assert.equal(offer.sent.sentOn,day(0))
  // A yes to the waiting second message sends nothing here.
  const {approval:{revision,summary_sha256}}=await l.person('approvals/'+waiting),answer=await l.person('approvals/'+waiting+'/approve',{revision,summary_sha256})
  console.log('The previous release answers the waiting second message with '+(answer.approval?.state??answer.error?.code??JSON.stringify(answer).slice(0,200)))
  assert.deepEqual(letters(),sent)
  // The second person's stop holds the whole customer, here and after the return.
  assert.ok(await l.press(to('bo.gale@customer.example.test')[0],'stop')<400)
  assert.deepEqual((await l.read('gale')).outreach.permissions,[])
  // Saving the reminder times here forgets that the weekly mail was switched off.
  await l.api('/settings/tasks','PUT',timing)
 })
 await open(current,async(l,hourly)=>{
  const count=mails.length
  await hourly();await l.pages()
  assert.equal(mails.length,count,'The week that was mailed stays mailed')
  assert.deepEqual(await l.told(),once)
  assert.equal((await l.api('/state')).settings.tasks.noticeMail,true,'The owner looks at the switch again')
  const {outreach}=await l.read('gale')
  assert.deepEqual([outreach.permissions,[outreach.delivery,...outreach.earlierDeliveries].map(d=>d.response)],[[],['stop',null]])
  await l.api('/renewals/'+(await l.row('gale')).id+'/permission','POST',{name:'Cy gale',email:'cy.gale@customer.example.test',template:'check-in',source:'Signed order'},409)
  assert.deepEqual(letters(),sent)
 })
 assert.deepEqual(stray,[],'Nothing else left the installation')
 console.log('Previous release → current → previous → current passed with a weekly notice mail, a second message, an offer letter, a waiting second message, a stop and the switch')
}finally{await rm(directory,{recursive:true,force:true})}
