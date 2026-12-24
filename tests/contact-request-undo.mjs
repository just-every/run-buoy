// Pass the separate, unmodified build root of the previous signed release.
// One store goes previous → current → previous → current with customers who asked for contact on both.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile,readdir,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {unstable_splitSqlQuery as splitSql} from 'wrangler'
import {pairedWorker} from './cohort-journey.mjs'
import {mailAllowed} from './outreach-mail-fixture.mjs'
import {reopenWorker} from './reopen-worker.mjs'
import {code,rpc} from './retention-fixture.mjs'

assert.ok(process.argv[2],'Pass the built previous release root')
const current=process.cwd(),previous=resolve(process.argv[2])
assert.notEqual(previous,current)
const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10)
const relay='https://relay.example.test/mail',mails=[],links={}
const take=async request=>{mails.push(await request.json());return Response.json({messageId:'<m@relay.example.test>'},{status:202})}
const settings={MAIL_PROVIDER:'rer',MAIL_FROM:'auth@example.test',MAIL_RELAY_URL:relay,MAIL_API_KEY:randomUUID()+randomUUID(),SESSION_SECRET:randomUUID()}
const app=await pairedWorker({root:previous,keepPersistence:true,mailSink:true,clock:Date.now,mailRelay:{url:relay,fetch:take},bindings:()=>settings,initialPolicy:mailAllowed()})
const {origin,directory,trust,cookie,signed}=app

function lab(request,submit){
 const api=async(path,method='GET',body)=>{const response=await request('/api/buoy'+path,{method,body,cookie}),value=await response.json();assert.ok(response.ok,method+' '+path+' '+response.status+' '+JSON.stringify(value));return value}
 const mcp=async(method,params)=>rpc({request},await signed('renewals.list outreach.send'),method,params)
 const renewal=async id=>(await api('/renewals')).records.find(row=>row.accountId===id)
 const send=async id=>{
  await api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(30),noticeDays:7,renewalEvidence:'Signed order',billing:null,support:null})
  const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
  await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'USD',contractStart:day(-335),contractEnd:day(30),
   lines:[{product:'Service',quantity:1,amountMinor:12000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed order',confirmedOn:day(-335)}}})
  const row=await renewal(id)
  await api('/renewals/'+row.id,'PUT',{revision:row.revision,stage:row.stage,ownerId:null,forecast:'at-risk',riskReasons:['Quiet']})
  await api('/renewals/'+row.id+'/permission','POST',{name:'Ada '+id,email:id+'@customer.example.test',template:'check-in',source:'Phone call'})
  const read=JSON.parse((await mcp('resources/read',{uri:'buoy://renewals/'+row.id})).result.contents[0].text),[found]=read.outreach.permissions
  const answer=await mcp('tools/call',{name:'buoy.outreach.send',arguments:{renewalId:row.id,renewalRevision:read.revision,contactRevision:found.contactRevision,template:'check-in',templateRevision:found.templateRevision,idempotency_key:randomUUID()}})
  assert.equal(code(answer),undefined,JSON.stringify(answer.result?.content??answer.error))
  links[id]=new URL(mails.at(-1).text.match(/https?:\/\/\S+\/outreach\/\S+/)[0]).pathname
 }
 const press=async(id,response='replied')=>{const answer=await submit(links[id],'response='+response);assert.equal(answer.status,200);return answer.text()}
 const said=async id=>(await api('/outreach')).deliveries.find(d=>d.accountId===id)
 const waiting=async()=>(await api('/contact-requests')).requests.map(row=>row.accountId).sort()
 const answer=async id=>{const [row]=(await api('/contact-requests?accountId='+id)).requests;return api('/contact-requests/'+row.id+'/answered','POST',{askedAt:row.askedAt,done:'Phoned '+id})}
 const pages=async()=>{for(const path of ['/app','/app/notifications','/app/renewals','/app/accounts/old'])assert.equal((await request(path,{cookie})).status,200,path)}
 return {api,send,press,said,waiting,answer,pages}
}
const form=dispatch=>(path,body)=>dispatch(origin+path,{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body})
async function open(root,run,prepare=async()=>{}){
 const {mf,request}=await reopenWorker({root,origin,directory,bindings:{...settings,...trust},outboundService:request=>request.url===relay?take(request):new Response(null,{status:500})})
 try{await prepare(await mf.getD1Database('DB'));await run(lab(request,form((...args)=>mf.dispatchFetch(...args))))}finally{await mf.dispose()}
}
const migrations=async root=>(await readdir(join(root,'migrations/core'))).filter(file=>file.endsWith('.sql')).sort()
async function upgrade(db){
 const old=new Set(await migrations(previous)),added=(await migrations(current)).filter(file=>!old.has(file))
 for(const file of added)await db.batch(splitSql(await readFile(join(current,'migrations/core',file),'utf8')).map(sql=>db.prepare(sql)))
}
try{
 try{
  const l=lab(app.request,form((url,options)=>app.dispatch(new Request(url,options))))
  await l.api('/outreach','PUT',{renewals:true,playbooks:false,templates:{'check-in':{subject:'Your renewal',body:'Your term ends {{account.renewalDate}}.\nLab, 1 Quay Road'}}})
  for(const id of ['old','noted','later'])await l.send(id)
  assert.match(await l.press('old'),/We will get in touch/)
  assert.equal(await app.db.prepare('SELECT count(*) AS n FROM buoy_inbox').first('n'),0,'The previous release promises contact and tells nobody')
  await l.api('/outreach/'+(await l.said('noted')).deliveryId+'/answer','POST',{response:'replied'})
 }finally{await app.close()}
 await open(current,async l=>{
  assert.deepEqual(await l.waiting(),['noted','old'],'Requests from before the upgrade are found at once')
  await l.press('later')
  assert.deepEqual(await l.waiting(),['later','noted','old'])
  await l.answer('old');await l.answer('noted')
  await l.send('fresh');await l.pages()
 },upgrade)
 await open(previous,async l=>{
  // The previous release knows nothing of the marks. Its pages, answers and opt-outs work as before.
  await l.pages()
  assert.deepEqual([(await l.said('old')).response,(await l.said('later')).response],['replied','replied'])
  assert.match(await l.press('later','stop'),/You are opted out/)
  assert.match(await l.press('fresh'),/We will get in touch/)
 })
 await open(current,async l=>{
  assert.deepEqual(await l.waiting(),['fresh'],'What was answered stays answered, and a request made in between is found')
  assert.equal((await l.said('old')).done,'Phoned old')
  await l.press('old')
  assert.deepEqual(await l.waiting(),['fresh','old'])
  await l.pages()
 })
 assert.equal(mails.length,4,'Nothing here wrote to a customer again')
 console.log('CONTACT REQUESTS PASS previous → current → previous → current')
}finally{await rm(directory,{recursive:true,force:true})}
