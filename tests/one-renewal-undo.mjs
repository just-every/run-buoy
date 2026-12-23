// Pass the separate, unmodified build root of the previous signed release.
// One store goes previous → current → previous → current with agreements that the previous release counts twice.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile,readdir,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {unstable_splitSqlQuery as splitSql} from 'wrangler'
import {billingFixtureKey} from './billing-fixture.mjs'
import {heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {importClient} from './import-door-client.mjs'
import {mailAllowed} from './outreach-mail-fixture.mjs'
import {reopenWorker} from './reopen-worker.mjs'
import {code,rpc} from './retention-fixture.mjs'
import {stripeEdge} from './stripe-edge.mjs'

assert.ok(process.argv[2],'Pass the built previous release root')
const current=process.cwd(),previous=resolve(process.argv[2])
assert.notEqual(previous,current)
const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10)
const relay='https://relay.example.test/mail',mails=[],stray=[]
const take=async request=>{mails.push(await request.json());return Response.json({messageId:'<m@relay.example.test>'},{status:202})}
const yearly=(id,amount)=>[{id:'sub-'+id,start:day(-334),end:day(31),amount}]
const stripe=stripeEdge({'cus-alder':yearly('alder',900000),'cus-birch':yearly('birch',1350000)})
const settings={MAIL_PROVIDER:'rer',MAIL_FROM:'auth@example.test',MAIL_RELAY_URL:relay,MAIL_API_KEY:randomUUID()+randomUUID(),SESSION_SECRET:randomUUID()}
const app=await pairedWorker({root:previous,keepPersistence:true,mailSink:true,clock:Date.now,mailRelay:{url:relay,fetch:take},providerFetch:stripe,bindings:()=>settings,initialPolicy:mailAllowed()})
const {origin,directory,trust,cookie,signed}=app
const SCOPES='renewals.list renewals.forecast account.inspect account.contract outreach.send import.plan',STOPS='stops:read stops:write'
// Two customers from a sheet: a colleague who signs in only later, a wish for no surveys, and a wish for no mail that is taken back here.
const columns={id:'No',name:'Company',renewalDate:'Last day',noticeDays:'Notice',contactName:'Contact',contactEmail:'Email',askedForNoMail:'No mail',askedForNoSurveys:'No surveys',ownerEmail:'Ours'}
const sheet=Object.values(columns).join(',')+`\n1,Harbour Vets,${day(200)},30,Mira Holt,mira@harbour.example,,true,Tess@example.test\n2,Stone Dental,${day(200)},30,Oren Pike,oren@stone.example,true,,\n`

function lab(request){
 const api=async(path,method='GET',body)=>{const response=await request('/api/buoy'+path,{method,body,cookie}),value=await response.json();assert.ok(response.ok,method+' '+path+' '+response.status+' '+JSON.stringify(value));return value}
 const mcp=async(method,params)=>rpc({request},await signed(SCOPES),method,params)
 const call=async(name,args)=>mcp('tools/call',{name:'buoy.'+name,arguments:{...args,...(/list|forecast/.test(name)?{}:{idempotency_key:randomUUID()})}})
 const revision=async id=>(await api('/state')).accounts.find(a=>a.id===id).revision
 const contract=async(id,contractStart,contractEnd,amountMinor,extra)=>api('/accounts/'+id+'/contract','POST',{revision:await revision(id),contract:{currency:'USD',contractStart,contractEnd,
  lines:[{product:'Service',quantity:1,amountMinor,frequency:'annual',entitlements:'One'}],source:{reference:'Order '+id,confirmedOn:day(0)},...extra}})
 const rows=async id=>(await api('/renewals')).records.filter(r=>r.accountId===id)
 const send=async(renewal,person)=>{
  await api('/customer-people/'+person+'/fields','PUT',{revision:(await api('/customer-people')).records.find(p=>p.id===person).revision,values:{email:'ada@customer.example.test',renewal_outreach:renewal+':check-in'},sourceAccountId:'gale',source:'Signed order'})
  const {revision,outreach}=JSON.parse((await mcp('resources/read',{uri:'buoy://renewals/'+renewal})).result.contents[0].text),[found]=outreach.permissions
  return call('outreach.send',{renewalId:renewal,renewalRevision:revision,contactRevision:found.contactRevision,template:'check-in',templateRevision:found.templateRevision})
 }
 const figures=async()=>{
  const months=new Set([30,31,60].map(n=>day(n).slice(0,8)+'01')),read=[]
  for(const start of months)read.push((await call('renewals.forecast',{period:'month',start})).result.structuredContent.summary)
  return {count:read.reduce((sum,s)=>sum+s.count,0),expected:read.reduce((sum,s)=>sum+s.expectedUsdMinor,0),doubt:read.reduce((sum,s)=>sum+(s.inQuestionUsdMinor??0),0)}
 }
 const pages=async()=>{for(const path of ['/app/renewals','/app/forecast','/app/accounts/gale'])assert.equal((await request(path,{cookie})).status,200,path)}
 const stops=async(name,args,scope=STOPS)=>(await rpc({request},await signed(scope),'tools/call',{name:'buoy.'+name,arguments:args}))
 const heard=async()=>(await stops('stops.read',{})).result.structuredContent.stops.map(({email,at})=>[email,at.slice(0,10)]).sort()
 const door=importClient((path,options)=>request(path,{...options,headers:{...options?.headers,'x-buoy-import-source':'csv'}}),cookie)
 const plan=async(mapping=columns)=>{const answer=await call('import.plan',{source:'csv',format:'csv',export:sheet,columns:mapping,dateOrder:'iso'});assert.equal(code(answer),undefined,JSON.stringify(answer.result?.content??answer.error));return answer.result.structuredContent}
 const move=async({reviewUrl})=>door.apply(await door.planUpload(new URL(reviewUrl).searchParams.get('upload')))
 const named=async name=>(await api('/state')).accounts.find(a=>a.name===name)
 const person=async(path,body)=>(await request('/agents/api/'+path,{method:body?'POST':'GET',body,cookie})).json()
 return {api,call,revision,contract,rows,send,figures,pages,stops,heard,plan,move,named,person,mcp}
}
const everything={...heldPolicy(),rules:[{id:'all',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]}
const migrations=async root=>(await readdir(join(root,'migrations/core'))).filter(file=>file.endsWith('.sql')).sort()
async function upgrade(db){
 const old=new Set(await migrations(previous))
 for(const file of await migrations(current))if(!old.has(file))await db.batch(splitSql(await readFile(join(current,'migrations/core',file),'utf8')).map(sql=>db.prepare(sql)))
}
async function open(root,run,prepare=async()=>{}){
 const {mf,request}=await reopenWorker({root,origin,directory,bindings:{...settings,...trust},outboundService:request=>{
  if(request.url===relay)return take(request)
  if(new URL(request.url).origin==='https://api.stripe.com')return stripe(request)
  stray.push(request.url)
  return new Response(null,{status:500})
 }})
 const hourly=async()=>assert.equal((await (await mf.getWorker()).scheduled({cron:'0 * * * *',scheduledTime:new Date()})).outcome,'ok')
 const db=await mf.getD1Database('DB')
 try{await prepare(db);await hourly();await run(lab(request),hourly,db,document=>app.refresh(document,{},mf))}finally{await mf.dispose()}
}
const reply=async(request,mail)=>{
 const path=new URL(mail.text.match(/https?:\/\/\S+\/outreach\/\S+/)[0]).pathname
 return (await request(path,{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body:'response=replied'})).status
}
try{
 try{
  const l=lab(app.request)
  for(const [id,amount] of [['alder',900000],['birch',1200000],['gale',1200000]]){
   await l.api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(30),noticeDays:7,renewalEvidence:'Order '+id,billing:null,support:null})
   await l.contract(id,day(-335),day(30),amount)
  }
  const billing='/billing/'+(await l.api('/connections','POST',{name:'Lab subscriptions',key:billingFixtureKey})).id
  for(const id of ['alder','birch']){const {token}=await l.api(billing+'/bindings/preview','POST',{customerId:'cus-'+id,accountId:id});await l.api(billing+'/bindings','POST',{token})}
  for(let read=0;read<2;read++)await l.api(billing+'/sync','POST',{})
  // Two renewals of one customer, a letter on each, then the correction that leaves both behind.
  await l.api('/outreach','PUT',{renewals:true,playbooks:false,templates:{'check-in':{subject:'Your renewal',body:'Your term ends {{account.renewalDate}}.\nLab, 1 Quay Road'}}})
  for(const [key,label] of [['email','Email address'],['renewal_outreach','Permitted renewal and template']])await l.api('/customer-fields','POST',{key,label,type:'text'})
  const {id:person}=await l.api('/customer-people','POST',{kind:'contact',name:'Ada',accountIds:['gale'],source:'Signed order'})
  const risk=async row=>l.api('/renewals/'+row.id,'PUT',{revision:row.revision,stage:row.stage,ownerId:null,forecast:'at-risk',riskReasons:['Quiet']})
  const [first]=await l.rows('gale');await risk(first)
  assert.equal(code(await l.send(first.id,person)),undefined)
  await l.contract('gale',day(31),day(60),1200000)
  const second=(await l.rows('gale')).find(r=>r.id!==first.id);await risk(second)
  assert.equal(code(await l.send(second.id,person)),undefined)
  await l.contract('gale',day(31),day(60),1200000,{corrects:day(-335)})
  assert.deepEqual(await l.figures(),{count:6,expected:2*900000+1200000+1350000+2*1200000,doubt:0},'The previous release counts them twice')
 }finally{await app.close()}
 assert.equal(mails.length,2)

 let kept,stopped,waiting,again
 const tess='00000000-0000-4000-8000-000000000001'
 await open(current,async(l,hourly,db,refresh)=>{
  assert.deepEqual(await l.figures(),{count:3,expected:900000+1200000+1200000,doubt:1350000},'The first hour after the upgrade joins what is one agreement and asks about the rest')
  const answered=await l.call('renewal.agreement',{accountId:'birch',accountRevision:await l.revision('birch'),subscriptionId:'sub-birch',answer:'stripe',evidence:'Order birch, page 2'})
  assert.equal(code(answered),undefined,JSON.stringify(answered.result?.content))
  await hourly();await l.pages()
  kept=await l.figures()
  assert.deepEqual(kept,{count:3,expected:900000+1350000+1200000,doubt:0})
  // The other new records: a wish for no surveys, a yes that a sheet leaves alone, a stop heard by phone, one said again, an owner who came later.
  await l.move(await l.plan())
  await l.api('/outreach/lift','POST',{email:'oren@stone.example',confirmed:true})
  assert.equal((await l.plan()).state,'nothing-new')
  await l.api('/accounts/'+(await l.named('Harbour Vets')).id+'/no-mail','POST',{name:'Mira Holt',email:''})
  for(const at of [day(-40),day(-1)])assert.equal((await l.stops('stops.take',{stops:[{email:'lena@quay.example',at,said_to:'Platter'}],idempotency_key:randomUUID()})).result.structuredContent.taken,1)
  await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,'tess@example.test','Tess Nolan','member','active',?)").bind(tess,Date.now()).run()
  await hourly()
  assert.equal((await l.named('Harbour Vets')).ownerId,tess)
  assert.equal(await db.prepare('SELECT count(*) AS n FROM buoy_survey_stops').first('n'),2)
  stopped=await l.heard()
  assert.deepEqual(stopped,[['mira@harbour.example',day(0)]])
  await refresh(everything)
  const asked=await l.call('renewal.agreement',{accountId:'birch',accountRevision:await l.revision('birch'),subscriptionId:'sub-birch',answer:'two',evidence:'Order birch, page 3'})
  assert.equal(code(asked),'approval_required');waiting=asked.result._meta['com.runeditrun/error'].approval.id
  await refresh(mailAllowed())
 },upgrade)
 await open(previous,async(l,hourly,db)=>{
  // Every stop still counts and is read out, the yes and the late owner stay, and a request for the new call changes nothing.
  assert.deepEqual(await l.heard(),stopped)
  assert.equal((await l.named('Harbour Vets')).ownerId,tess)
  assert.equal((await l.stops('stops.take',{stops:[{email:'lena@quay.example',at:day(0),said_to:'Platter'}],idempotency_key:randomUUID()})).result.structuredContent.already,1)
  const {approval:{revision,summary_sha256}}=await l.person('approvals/'+waiting)
  assert.notEqual((await l.person('approvals/'+waiting+'/approve',{revision,summary_sha256})).approval?.state,'executed')
  assert.equal(await db.prepare("SELECT answer FROM buoy_agreement_answers").first('answer'),'stripe')
  // It does not know the yes beside a sheet: the same sheet offers to put the stop back, so that waits for the way back.
  const {askedForNoSurveys:_,...older}=columns
  again=await l.plan(older)
  assert.equal(again.state,'waiting-for-owner')
  // It knows no answers, so it reads the subscription beside the contract again. Nothing is lost or refused.
  await hourly();await l.pages()
  const {count}=await l.figures()
  assert.ok(count>=3)
  assert.equal((await l.rows('gale')).length,1)
  console.log('The previous release counts '+count+' renewals of the same store')
 })
 await open(current,async(l,_,db)=>{
  assert.deepEqual(await l.figures(),kept,'The answer still stands')
  assert.deepEqual(await l.heard(),stopped)
  assert.equal((await l.named('Harbour Vets')).ownerId,tess)
  await l.move(again)
  assert.deepEqual(await l.heard(),stopped,'A move planned by the previous release does not take the yes back either')
  assert.equal(await db.prepare('SELECT count(*) AS n FROM buoy_survey_stops').first('n'),2,'Nor does a move without the column for surveys end a wish for none')
  await l.pages()
 })
 // Both letters still take their answer after the whole way round.
 const last=await reopenWorker({root:current,origin,directory,bindings:{...settings,...trust},outboundService:()=>new Response(null,{status:500})})
 try{for(const mail of mails)assert.ok(await reply((path,init)=>last.mf.dispatchFetch(origin+path,{...init,redirect:'manual'}),mail)<400)}finally{await last.mf.dispose()}
 assert.deepEqual(stray,[],'Nothing else left the installation')
 console.log('Previous release → current → previous → current passed with joined renewals, two letters, an answered question, a wish for no surveys, stops heard by phone and said again, a yes beside a sheet and a late owner')
}finally{await rm(directory,{recursive:true,force:true})}
