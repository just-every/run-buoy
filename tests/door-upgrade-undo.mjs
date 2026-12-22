// Pass the separate, unmodified build root of the previous signed release.
// One store goes previous → current → previous, with work and a moved company waiting.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readdir,readFile,rm} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {join,resolve} from 'node:path'
import {unstable_splitSqlQuery as splitSql} from 'wrangler'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {movedCompany} from './move-in-upgrade.mjs'
import {permit} from './outreach-fixture.mjs'
import {code,rpc} from './retention-fixture.mjs'

assert.ok(process.argv[2],'Pass the built previous release root')
const current=process.cwd(),previous=resolve(process.argv[2])
assert.notEqual(previous,current)
const url='https://outreach.example.test/renewal',received=[],stray=[]
const receiver={url,async fetch(request){
 received.push({...await request.json(),reply:request.headers.get('buoy-reply-key')})
 return new Response(null,{status:202})
}}
// A working mail service is connected throughout. It must never be used.
const settings={BUOY_OUTREACH_URL:url,BUOY_OUTREACH_SECRET:randomUUID(),SESSION_SECRET:randomUUID(),
 MAIL_PROVIDER:'resend',MAIL_FROM:'auth@example.test',MAIL_API_KEY:'test-only-provider-key'}
const scopes='renewals.list outreach.send account.save account.inspect'
const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10)
const policy=rule=>({...autonomousPolicy(),rules:[{id:'all',class:'*',...rule}],reviewers:['sponsor']})
const held=policy({do:'approval',approver:['sponsor'],wait:'PT1H'}),reviewed=policy({do:'review'})
const result=answer=>{
 assert.equal(code(answer),undefined)
 return answer.result.structuredContent
}
const save=id=>['buoy.account.save',{accountId:id,name:'Lab '+id,renewalDate:day(90),noticeDays:7,renewalEvidence:'Signed order',idempotency_key:randomUUID()}]
const migrations=async root=>(await readdir(join(root,'migrations/core'))).filter(f=>f.endsWith('.sql')).sort()

const app=await pairedWorker({root:previous,keepPersistence:true,mailSink:true,clock:Date.now,mailRelay:receiver,bindings:()=>settings})
const {origin,directory,trust,cookie,signed}=app

async function open(root,run){
 const {Miniflare,convertV4MiniflareOptions}=createRequire(createRequire(join(root,'package.json')).resolve('wrangler/package.json'))('miniflare')
 const server=join(root,'dist/server'),config=JSON.parse(await readFile(join(server,'wrangler.json'),'utf8')),db=config.d1_databases.find(d=>d.binding==='DB')
 const files=[config.main,...(await readdir(join(server,'assets'))).filter(f=>f.endsWith('.js')).map(f=>'assets/'+f)]
 const mf=new Miniflare({...convertV4MiniflareOptions({
  host:'127.0.0.1',port:Number(new URL(origin).port),https:true,modulesRoot:server,
  modules:files.map(file=>({type:'ESModule',path:join(server,file)})),
  compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
  d1Databases:{DB:db.preview_database_id??db.database_id??db.binding},
  bindings:{AUTH_LOCAL:'false',OWNER_EMAIL:'owner@example.test',SETUP_TOKEN:randomUUID(),...settings,...trust,AUTH_ORIGIN:origin},
  outboundService:request=>{
   if(request.url===url)return receiver.fetch(request)
   stray.push(request.url)
   return new Response(null,{status:500})
  },
 }),resourcePersistencePath:join(directory,'state')})
 const request=(path,{method='GET',body,token,cookie:session,headers}={})=>mf.dispatchFetch(origin+path,{method,redirect:'manual',
  headers:{origin,...headers,...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{}),...(session?{cookie:session}:{})},
  ...(body?{body:JSON.stringify(body)}:{})})
 try{await run(lab(request,document=>app.refresh(document,{},mf)),await mf.getD1Database('DB'),request)}finally{await mf.dispose()}
}

// Everything the agent and the person do, against whichever build is running.
function lab(request,refresh){
 const person=async(path,method='GET',body)=>{
  const response=await request(path,{method,body,cookie}),value=await response.json()
  assert.ok(response.ok,method+' '+path+' '+response.status+' '+JSON.stringify(value))
  return value
 }
 const api=(path,...rest)=>person('/api/buoy'+path,...rest)
 const call=async(name,args)=>rpc({request},await signed(scopes),'tools/call',{name,arguments:args})
 const hold=async(name,args)=>{
  const answer=await call(name,args)
  assert.equal(code(answer),'approval_required')
  return {name,args,id:answer.result._meta['com.runeditrun/error'].approval.id}
 }
 // Approve what an earlier build held, twice, then collect the one receipt.
 const approve=async({name,args,id})=>{
  const path='/agents/api/approvals/'+id,{approval}=await person(path)
  assert.equal(approval.state,'pending')
  assert.ok(approval.summary.items.length)
  const body={revision:approval.revision,summary_sha256:approval.summary_sha256}
  const press=()=>request(path+'/approve',{method:'POST',cookie,body})
  assert.equal((await (await press()).json()).approval.state,'executed')
  await (await press()).body?.cancel()
  assert.equal((await person(path)).approval.state,'executed')
  const receipt=(await call(name,args)).result.structuredContent
  assert.deepEqual((await call(name,args)).result.structuredContent,receipt)
  return receipt
 }
 const review=async id=>{
  await refresh(reviewed)
  const [name,args]=save(id),receipt=result(await call(name,args))
  const open=(await person('/agents/api/reviews')).reviews.filter(r=>r.state==='open')
  assert.equal(open.length,1)
  return {name,args,receipt,id:open[0].id}
 }
 const decide=async({id})=>{
  const waiting=async()=>(await person('/agents/api/reviews')).reviews.find(r=>r.id===id)
  assert.ok((await waiting()).summary.items.length)
  assert.equal((await person('/agents/api/reviews/'+id+'/reviewed','POST',{})).review.state,'reviewed')
  assert.notEqual((await waiting())?.state,'open')
 }
 const credential=async()=>(await api('/agent-tokens','POST',{label:'Reader',scopes:['renewals.list'],dataClasses:['account','billing','support']})).token
 const list=async token=>{
  const response=await request('/api/buoy/commands',{method:'POST',token,body:{command:'renewals.list',input:{}}})
  assert.equal(response.status,200)
  return (await response.json()).accounts.map(a=>a.id??a.accountId)
 }
 const customer=async id=>{
  await api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(30),noticeDays:7,renewalEvidence:'Signed order',billing:null,support:null})
  const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
  await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'USD',contractStart:day(-335),contractEnd:day(30),
   lines:[{product:'Service',quantity:1,amountMinor:12000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed order',confirmedOn:day(-335)}}})
  return permit(api,id)
 }
 const send=async id=>['buoy.outreach.send',{...await customer(id),idempotency_key:randomUUID()}]
 const reply=async({reply:token,deliveryId},response)=>assert.equal((await request('/api/buoy/outreach/reply',{method:'POST',token,body:{deliveryId,response}})).status,204)
 const outreach=async id=>JSON.parse((await rpc({request},await signed(scopes),'resources/read',{uri:'buoy://renewals/'+id})).result.contents[0].text).outreach
 const replay=async({name,args,receipt})=>assert.deepEqual(result(await call(name,args)),receipt)
 const pending=async suffix=>({review:await review('review-'+suffix),
  ...(await refresh(held),{account:await hold(...save('held-'+suffix)),message:await hold(...await send('message-'+suffix)),token:await credential()})})
 return {api,call,autonomous:()=>refresh(autonomousPolicy()),hold,approve,decide,list,send,reply,outreach,replay,pending,refresh}
}
// Work left waiting by one build is finished by the other.
async function finish(l,work,stopped){
 const sent=received.length,account=await l.approve(work.account),message=await l.approve(work.message)
 assert.equal(account.status,'created')
 assert.equal((await l.api('/state')).accounts.filter(a=>a.id===account.id).length,1)
 assert.equal(message.status,'accepted')
 assert.deepEqual(received.slice(sent).map(r=>r.deliveryId),[message.deliveryId])
 await l.decide(work.review)
 // Under an approval rule the door withholds earlier autonomous results.
 await l.refresh(autonomousPolicy())
 await l.replay(work.review)
 await l.replay(stopped)
 assert.ok((await l.list(work.token)).includes('stopped'))
 const {delivery,permissions}=await l.outreach(stopped.args.renewalId)
 assert.equal(delivery.response,'stop')
 assert.deepEqual(permissions,[])
 assert.equal(typeof code(await l.call(stopped.name,{...stopped.args,idempotency_key:randomUUID()})),'string')
}

const moved=movedCompany({cookie,day,permit})
try{
 let stopped,before,after
 try{
  const l=lab(app.request,app.refresh),[name,args]=await l.send('stopped')
  stopped={name,args,receipt:result(await l.call(name,args))}
  await l.reply(received[0],'stop')
  before=await l.pending('before')
  // Both builds refuse an argument the tool does not declare.
  const [tool,fields]=save('undeclared')
  assert.equal(code(await l.call(tool,{...fields,subscription:null})),'undeclared_arguments')
  assert.deepEqual([received.length,app.mails],[1,[]])
 }finally{await app.close()}

 const old=new Set(await migrations(previous)),added=(await migrations(current)).filter(f=>!old.has(f))
 await open(current,async(l,db,request)=>{
  for(const file of added)await db.batch(splitSql(await readFile(join(current,'migrations/core',file),'utf8')).map(sql=>db.prepare(sql)))
  // The upgrade connects nobody's mail, although the service is ready.
  const {mail,mailProblem,routes}=await l.api('/outreach')
  assert.deepEqual([mail.renewals,mail.playbooks,mailProblem,routes.renewals.route],[false,false,null,'receiver'])
  await finish(l,before,stopped)
  await moved.arrive(l,request)
  after=await l.pending('after')
 })
 await open(previous,async l=>{
  await finish(l,after,stopped)
  await l.replay(before.review)
  assert.ok((await l.list(before.token)).includes('held-after'))
  await moved.previous(l)
 })
 await open(current,async l=>{
  await l.replay(after.review)
  assert.equal((await l.api('/outreach')).mail.renewals,false)
  await moved.again(l)
  assert.equal(received.length,3)
 })
 assert.deepEqual(stray,[],'No mail left the installation in either direction')
 console.log('Previous release → current with '+added.join(', ')+' → previous → current passed, with a moved company')
}finally{await rm(directory,{recursive:true,force:true})}
