import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {playFixture} from './play-fixture.mjs'
import {permit} from './outreach-fixture.mjs'

export async function outreachJourney(){
 const received=[],url='https://outreach.example.test/renewal',secret=randomUUID()
 const receiver=createServer(async(req,res)=>{
  const body=await new Response(req).json()
  if(req.headers.authorization!=='Bearer '+secret||req.headers['idempotency-key']!==body.deliveryId)return res.writeHead(403).end()
  received.push({body,key:req.headers['buoy-reply-key']})
  res.writeHead(202).end()
 })
 receiver.listen(0,'127.0.0.1');await once(receiver,'listening')
 let clock=Date.parse('2027-03-01T12:00Z'),app
 try{
  const fixture=await playFixture({clock:()=>clock,webhookReceiver:{url,localUrl:'http://127.0.0.1:'+receiver.address().port},
   bindings:()=>({BUOY_OUTREACH_URL:url,BUOY_OUTREACH_SECRET:secret})})
  app=fixture.app
  const {api,create}=fixture
  const {token}=await api('/agent-tokens','POST',{label:'Retention',scopes:['renewals.list','renewal.prepare','outreach.send']})
  const command=async(command,input,extra={},status=200)=>{
   const r=await app.request('/api/buoy/commands',{method:'POST',token,body:{command,input,...extra}})
   assert.equal(r.status,status,command);return r.json()
  }
  const signup=async accountId=>{
   await create(accountId)
   const {revision}=(await api('/state')).accounts.find(a=>a.id===accountId)
   await api('/accounts/'+accountId+'/contract','POST',{revision,contract:{currency:'USD',contractStart:'2026-04-01',contractEnd:'2027-03-31',
    lines:[{product:'Service',quantity:1,amountMinor:12000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed order',confirmedOn:'2026-04-01'}}})
   return permit(api,accountId)
  }
  const decide=async(accountId,renewalId,outcome)=>{
   const {id}=await command('renewal.prepare',{accountId,payload:{renewalId,outcome,resultArrMinor:outcome==='churned'?0:12000,reason:'Confirmed',evidence:'Signed response'}},{},201)
   await api('/proposals/'+id+'/approve','POST',{})
  }
  const args=await signup('retained'),key={idempotency_key:randomUUID()}
  const send=(input,status=200)=>command('outreach.send',input,{idempotency_key:randomUUID()},status)
  await send({...args,template:'review'},409)
  await api('/agents/settings','PUT',{disabled:true})
  await send(args,403)
  await api('/agents/settings','PUT',{disabled:false})
  // The policy names no customer messages, so the first one waits for the owner.
  // Buoy never saw the receiver's words or its address, and says so.
  const held=await command('outreach.send',args,key,202),path='/agents/api/approvals/'+held._meta['com.runeditrun/approval'].id
  assert.equal(received.length,0)
  const {approval:{revision,summary_sha256,summary}}=await (await app.request(path,{cookie:app.cookie})).json()
  assert.deepEqual([summary.text,summary.recipients],[undefined,undefined])
  assert.match(summary.items.join(' '),/receiver looks up the address and writes the words/)
  assert.equal((await app.request(path+'/approve',{method:'POST',cookie:app.cookie,body:{revision,summary_sha256,yes:'standing'}})).status,200)
  const delivery=await command('outreach.send',args,key)
  assert.equal(delivery.status,'accepted')
  assert.deepEqual(await command('outreach.send',args,key),delivery)
  await send(args,409)
  assert.equal(received[0].body.deliveryId,delivery.deliveryId)
  const reply=token=>app.request('/api/buoy/outreach/reply',{method:'POST',token,body:{deliveryId:delivery.deliveryId,response:'replied'}})
  assert.equal((await reply(token)).status,401)
  for(let i=0;i<2;i++)assert.equal((await reply(received[0].key)).status,204)
  // The lasting yes to first messages covers no second one, which waits and says so.
  clock+=1000
  const permitted=await app.request('/api/buoy/renewals/'+args.renewalId+'/permission',{method:'POST',cookie:app.cookie,
   body:{name:'Bo Later',email:'bo@customer.example.test',template:'check-in',source:'The first contact left'}})
  assert.equal(permitted.status,201)
  const {contactId}=await permitted.json(),successor=(await api('/customer-people')).records.find(p=>p.id===contactId)
  const later=await command('outreach.send',{...args,contactRevision:successor.revision},{idempotency_key:randomUUID()},202)
  const {approval:{summary:second}}=await (await app.request('/agents/api/approvals/'+later._meta['com.runeditrun/approval'].id,{cookie:app.cookie})).json()
  assert.match(second.items.join(' '),/receiver looks up the address and writes the words.*This is the second message about this renewal/)
  assert.equal(received.length,1)
  const cohort={metric:'outreach',template:'check-in',from:'2027-03-01',to:'2027-03-02'}
  const counts=async()=>(await command('renewals.list',{cohort})).cohort
  assert.equal((await counts()).unknown,1)
  clock+=2*86400000
  await decide('retained',args.renewalId,'renewed')
  const lost=await signup('cancelled')
  await decide('cancelled',lost.renewalId,'churned')
  await send(lost,409)
  assert.equal(received.length,1)
  const report=await counts()
  assert.deepEqual([report.denominator,report.responses,report.numerator,report.unknown],[1,1,1,0])
  assert.doesNotMatch(JSON.stringify(report),/retained|Signed|Fixture|@/)
  const manager=await api('/renewals/outreach?'+new URLSearchParams(cohort))
  assert.deepEqual(manager,report)
 }finally{await app?.close();receiver.close()}
}
