// Pass the separate, unmodified build root of the previous signed release.
// One store goes previous → current → previous → current with one stop of each kind, a later yes, a credential and a request that waits.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {importClient} from './import-door-client.mjs'
import {mailAllowed} from './outreach-mail-fixture.mjs'
import {reopenWorker} from './reopen-worker.mjs'
import {code,rpc} from './retention-fixture.mjs'

assert.ok(process.argv[2],'Pass the built previous release root')
const current=process.cwd(),previous=resolve(process.argv[2])
assert.notEqual(previous,current)
const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10)
const host='https://relay.example.test/api/managed-mail/',told=[],mails=[],stopped=new Map(),stray=[]
/** The company's relay: it refuses everybody who stopped, except mail marked as sign-in. */
async function relay(request){
 const body=await request.json(),path=request.url.slice(host.length)
 if(path==='outside/opt-outs'){for(const row of body.opt_outs){told.push(row.email);stopped.set(row.email,row.at)};return Response.json({invalid:[]})}
 if(path==='outside/status'){
  const held=body.emails.filter(email=>stopped.has(email))
  return Response.json({outside:'on',opted_out:held,opt_outs:held.map(email=>({email,at:stopped.get(email)})),sends:[]})
 }
 assert.equal(path,'send')
 if(stopped.has(body.to)&&body.kind!=='auth')return Response.json({code:'business_mail_recipient_opted_out'},{status:403})
 mails.push(body)
 return Response.json({messageId:'<m@relay.example.test>'},{status:202})
}
const settings={MAIL_PROVIDER:'rer',MAIL_FROM:'auth@example.test',MAIL_RELAY_URL:host+'send',MAIL_API_KEY:randomUUID()+randomUUID(),SESSION_SECRET:randomUUID()}
const scopes='renewals.list outreach.send import.plan',stops='stops:read stops:write'
const columns={id:'No',name:'Company',renewalDate:'Last day',noticeDays:'Notice',contactName:'Contact',contactEmail:'Email',askedForNoMail:'No mail'}
const sheet=Object.values(columns).join(',')+`\n1,Stone Dental,${day(80)},30,Oren Pike,oren@stone.example,true\n`
const address=id=>id+'@customer.example.test',said={at:'2026-03-31',said_to:'Platter'}

const app=await pairedWorker({root:previous,keepPersistence:true,mailSink:true,clock:Date.now,mailRelay:{url:host+'send',outside:host+'outside/',fetch:relay},bindings:()=>settings,initialPolicy:mailAllowed()})
const {origin,directory,trust,cookie,signed}=app
async function open(root,run){
 const {mf,request}=await reopenWorker({root,origin,directory,bindings:{...settings,...trust},outboundService:request=>{
  if(request.url.startsWith(host))return relay(request)
  stray.push(request.url)
  return new Response(null,{status:500})
 }})
 const form=(path,body)=>mf.dispatchFetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body})
 try{await run(lab(request,document=>app.refresh(document,{},mf),form),await mf.getD1Database('DB'))}finally{await mf.dispose()}
}
function lab(request,refresh,form){
 const answer=(path,method='GET',body)=>request('/api/buoy'+path,{method,body,cookie})
 const api=async(...rest)=>{const response=await answer(...rest),value=await response.json();assert.ok(response.ok,rest.slice(0,2)+' '+response.status+' '+JSON.stringify(value));return value}
 const call=async(name,args,scope=scopes)=>rpc({request},await signed(scope),'tools/call',{name:'buoy.'+name,arguments:{...args,...(name==='stops.read'?{}:{idempotency_key:args.idempotency_key??randomUUID()})}})
 const done=async(...rest)=>{const result=await call(...rest);assert.equal(code(result),undefined,rest[0]+' '+JSON.stringify(result.result?.content??result.error));return result.result.structuredContent}
 const renewal=async id=>(await api('/renewals')).records.find(row=>row.accountId===id)
 const customer=async id=>{
  await api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(30),noticeDays:7,renewalEvidence:'Signed order',billing:null,support:null})
  const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
  await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'USD',contractStart:day(-335),contractEnd:day(30),
   lines:[{product:'Service',quantity:1,amountMinor:12000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed order',confirmedOn:day(-335)}}})
  const row=await renewal(id)
  await api('/renewals/'+row.id,'PUT',{revision:row.revision,stage:row.stage,ownerId:null,forecast:'at-risk',riskReasons:['Quiet since May']})
  await api('/renewals/'+row.id+'/permission','POST',{name:'Ada '+id,email:address(id),template:'check-in',source:'Phone call'})
 }
 /** Whether the one message to this customer leaves, as the agent is told. */
 const letter=async id=>{
  const {id:renewalId}=await renewal(id),{revision,outreach:{permissions:[permission]}}=JSON.parse((await rpc({request},await signed(scopes),'resources/read',{uri:'buoy://renewals/'+renewalId})).result.contents[0].text),count=mails.length
  const sent=await call('outreach.send',{renewalId,renewalRevision:revision,contactRevision:permission.contactRevision,template:permission.template,templateRevision:permission.templateRevision})
  assert.equal(mails.length-count,sent.result?.structuredContent?.status==='accepted'?1:0,JSON.stringify(sent))
  return mails.length>count
 }
 const press=async()=>assert.equal((await form(new URL(mails.at(-1).text.match(/https?:\/\/\S+\/outreach\/\S+/)[0]).pathname,'response=stop')).status,200)
 const lift=async email=>(await answer('/outreach/lift','POST',{email,confirmed:true})).status
 const signIn=async()=>{
  const count=mails.length
  const asked=await request('/auth/magic-link',{method:'POST',body:{email:'owner@example.test'}})
  for(let n=0;asked.ok&&n<20&&mails.length===count;n++)await wait(50)
  return mails.length>count
 }
 const door=importClient((path,options)=>request(path,{...options,headers:{...options?.headers,'x-buoy-import-source':'csv'}}),cookie)
 const move=async text=>door.apply(await door.planUpload(new URL((await done('import.plan',{source:'csv',format:'csv',export:text,columns,dateOrder:'iso'})).reviewUrl).searchParams.get('upload')))
 const local=async()=>{
  const response=await request('/mcp',{method:'POST',token:kept.token,headers:{'MCP-Protocol-Version':'2025-11-25','Mcp-Method':'tools/call','Mcp-Name':'buoy.stops.read'},body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'buoy.stops.read',arguments:{}}}})
  return (await response.json()).result?.structuredContent?.stops.length
 }
 const person=async(path,method='GET',body)=>(await request('/agents/api/'+path,{method,body,cookie})).json()
 const page=async path=>(await request(path,{cookie})).status
 return {page,api,call,done,renewal,customer,letter,press,lift,signIn,move,local,person,refresh}
}
const kept={}
try{
 try{
  const l=lab(app.request)
  for(const id of ['own','taken','relayed','again','free'])await l.customer(id)
  await l.api('/outreach','PUT',{renewals:true,playbooks:false,templates:{'check-in':{subject:'Your renewal',body:'Hello {{contact.name}}.\nLab Supply, 1 Quay Road'}}})
 }finally{await app.close()}

 await open(current,async(l,db)=>{
  // The person's own stop, one that another tool took, one the relay holds, one from a sheet, and one with a later yes.
  assert.ok(await l.letter('own'));await l.press()
  await l.done('stops.take',{stops:['taken','again'].map(id=>({email:address(id),...said}))},stops)
  stopped.delete(address('again'));assert.equal(await l.lift(address('again')),200)
  stopped.set(address('relayed'),'2026-02-03T04:05:06.000Z');assert.ok(!await l.letter('relayed'))
  await l.move(sheet)
  await l.done('stops.take',{stops:[{email:'owner@example.test',...said}]},stops)
  assert.ok(await l.signIn(),'A person who stopped still gets a sign-in link')
  kept.token=(await l.api('/agent-tokens','POST',{label:'Stop carrier',scopes:['stops:read','stops:write']})).token
  await l.refresh({...heldPolicy(),rules:[{id:'all',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]})
  const asked=await l.call('stops.take',{stops:[{email:address('free'),...said}]},stops);assert.equal(code(asked),'approval_required',JSON.stringify(asked))
  kept.approval=asked.result._meta['com.runeditrun/error'].approval.id
  await l.refresh(mailAllowed())
  kept.read=await l.done('stops.read',{},stops);kept.told=told.length
  assert.deepEqual(kept.read.stops.map(({email})=>email).sort(),['oren@stone.example',address('own'),'owner@example.test',address('relayed'),address('taken')])
  assert.deepEqual((await db.prepare("SELECT DISTINCT json_extract(reason,'$.from') AS kind FROM buoy_mail_optouts WHERE json_valid(reason) ORDER BY kind").all()).results.map(row=>row.kind),['moved-in','relay','stop','taken'])
 })

 await open(previous,async l=>{
  // Every stop still holds a customer letter, and the yes stays a yes.
  for(const id of ['taken','relayed'])assert.ok(!await l.letter(id),id)
  assert.ok(await l.letter('again'))
  // It lifts none of them, whoever recorded them.
  assert.deepEqual([await l.lift(address('taken')),await l.lift('oren@stone.example')],[404,404])
  // The page with the credential opens. It knows neither call, and a request that waits for one changes nothing.
  assert.equal(await l.page('/agents'),200)
  assert.ok(code(await l.call('stops.read',{},stops)));assert.equal(await l.local(),undefined)
  const {approval:{revision,summary_sha256}}=await l.person('approvals/'+kept.approval)
  assert.notEqual((await l.person('approvals/'+kept.approval+'/approve','POST',{revision,summary_sha256})).approval?.state,'executed')
  // Its sign-in mail carries no mark, so the relay refuses it for a person who stopped.
  assert.ok(!await l.signIn(),'With a relay such a person is told that no sign-in link can be sent')
  // A stop given here is not told to the relay until the newer version runs again.
  assert.ok(await l.letter('free'));await l.press()
  assert.equal(told.length,kept.told)
 })

 await open(current,async(l,db)=>{
  const now=await l.done('stops.read',{since:kept.read.mark},stops)
  assert.deepEqual(now.stops.map(({email,at})=>[email,at.slice(0,10)]),[[address('free'),day(0)]])
  assert.deepEqual((await l.done('stops.read',{},stops)).stops.filter(({email})=>email!==address('free')),kept.read.stops)
  assert.equal(await l.local(),kept.read.stops.length+1)
  await wait(200);await l.done('stops.take',{stops:[]},stops)
  assert.deepEqual(told.slice(kept.told),[address('free')])
  assert.ok(await l.signIn())
  assert.deepEqual([await l.lift(address('taken')),await l.lift('oren@stone.example')],[200,200])
  assert.equal(await db.prepare("SELECT count(*) AS n FROM buoy_settings WHERE key LIKE 'mail-yes:%'").first('n'),3)
 })
 assert.deepEqual(stray,[],'Nothing left the installation')
 console.log('Previous release → current → previous → current passed with every kind of stop, a later yes, a stop credential and a waiting request')
}finally{await rm(directory,{recursive:true,force:true})}
