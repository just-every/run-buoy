// Pass the separate, unmodified build root of the previous signed release.
// One store goes previous → current → previous → current with one record of each kind the current release adds.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {importClient} from './import-door-client.mjs'
import {reopenWorker} from './reopen-worker.mjs'
import {code,rpc} from './retention-fixture.mjs'

assert.ok(process.argv[2],'Pass the built previous release root')
const current=process.cwd(),previous=resolve(process.argv[2])
assert.notEqual(previous,current)
const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10)
const settings={SESSION_SECRET:randomUUID()},stray=[]
const scopes='renewals.list account.inspect account.save account.contract import.plan import.read'
const columns={id:'No',name:'Company',renewalDate:'Last day',noticeDays:'Notice',contactName:'Contact',contactEmail:'Email',askedForNoMail:'No mail',contractAmount:'Per year',contractCurrency:'Money',note:'Remarks',ownerEmail:'Ours'}
const heading=Object.values(columns).join(',')+'\n'
const first=heading+`1,Harbour Vets,${day(34)},30,Mira Holt,mira@harbour.example,,1200,EUR,Asked for a call,owner@example.test\n`+
 `2,Stone Dental,${day(80)},,Oren Pike,oren@stone.example,true,900,EUR,,\n`+'3,No Date,,30,Pia Reed,pia@nodate.example,true,100,EUR,,\n'
const second=first+`4,Late Joiner,${day(90)},30,Ada Noor,ada@late.example,true,300,EUR,,\n`

const app=await pairedWorker({root:previous,keepPersistence:true,mailSink:true,clock:Date.now,bindings:()=>settings,initialPolicy:autonomousPolicy()})
const {origin,directory,trust,cookie,signed}=app
async function open(root,run){
 const {mf,request}=await reopenWorker({root,origin,directory,bindings:{...settings,...trust},outboundService:request=>{stray.push(request.url);return new Response(null,{status:500})}})
 try{await run(lab(request,document=>app.refresh(document,{},mf)))}finally{await mf.dispose()}
}
function lab(request,refresh){
 const answer=(path,method='GET',body)=>request('/api/buoy'+path,{method,body,cookie})
 const api=async(...rest)=>{const response=await answer(...rest),value=await response.json();assert.ok(response.ok,rest.slice(0,2)+' '+response.status+' '+JSON.stringify(value));return value}
 const call=async(name,args)=>rpc({request},await signed(scopes),'tools/call',{name:'buoy.'+name,arguments:{...args,...(/list|inspect|read/.test(name)?{}:{idempotency_key:args.idempotency_key??randomUUID()})}})
 const done=async(name,args)=>{const result=await call(name,args);assert.equal(code(result),undefined,name+' '+JSON.stringify(result.result?.content??result.error));return result.result.structuredContent}
 const account=async name=>(await api('/state')).accounts.find(a=>a.name===name)
 const customer=async(id,extra={})=>{
  const {revision}=await done('account.save',{accountId:id,name:id,renewalDate:day(34),noticeDays:30,renewalEvidence:'Order '+id,...extra})
  return done('account.contract',{accountId:id,accountRevision:revision,contract:{currency:'USD',contractStart:day(-330),contractEnd:day(34),
   lines:[{product:'Seats',quantity:10,amountMinor:120000,frequency:'annual',entitlements:'Ten seats'}],source:{reference:'Order '+id,confirmedOn:day(-330)}}})
 }
 const door=importClient((path,options)=>request(path,{...options,headers:{...options?.headers,'x-buoy-import-source':'csv'}}),cookie)
 const plan=text=>call('import.plan',{source:'csv',format:'csv',export:text,columns,dateOrder:'iso'})
 const person=async(path,method='GET',body)=>(await request('/agents/api/'+path,{method,body,cookie})).json()
 /** Whether staff could record a permission for this address on the renewal of the oldest customer. */
 const permission=async(name,email)=>{
  const {id}=(await api('/renewals')).records.find(r=>r.accountId==='old')
  return (await answer('/renewals/'+id+'/permission','POST',{name,email,template:'check-in',source:'Phone call'})).status
 }
 const figures=async()=>{
  const {accounts,tasks}=await api('/state'),{records}=await api('/renewals')
  return {accounts:accounts.map(({name,renewalDate,noticeDays,ownerId,moveIn,handovers})=>({name,renewalDate,noticeDays,ownerId,moveIn,handovers})),tasks:tasks.length,
   renewals:records.map(({name,renewalDate,ownerId,expectedArrMinor})=>({name,renewalDate,ownerId,expectedArrMinor}))}
 }
 return {answer,api,call,done,account,customer,door,plan,person,permission,figures,refresh}
}
const kept={}
const uploadOf=answer=>new URL(answer.result.structuredContent.reviewUrl).searchParams.get('upload')
try{
 try{const l=lab(app.request);for(const id of ['old','held'])await l.customer(id)}finally{await app.close()}

 await open(current,async l=>{
  // A company moves over from its sheet, and a later sheet waits for the owner.
  const moved=await l.plan(first);assert.equal(code(moved),undefined)
  await l.door.apply(await l.door.planUpload(uploadOf(moved)))
  const waits=await l.plan(second);assert.equal(code(waits),undefined)
  kept.upload=uploadOf(waits);kept.waiting=await l.door.planUpload(kept.upload)
  // An agent brings one customer in for its person, gives that person another, and a third waits for a yes.
  await l.customer('mine',{owner:'sponsor'})
  await l.done('account.save',{accountId:'old',accountRevision:(await l.account('old')).revision,owner:'sponsor'})
  await l.refresh({...heldPolicy(),rules:[{id:'all',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]})
  kept.args={accountId:'held',accountRevision:(await l.account('held')).revision,owner:'sponsor',idempotency_key:randomUUID()}
  const asked=await l.call('account.save',kept.args);assert.equal(code(asked),'approval_required')
  kept.approval=asked.result._meta['com.runeditrun/error'].approval.id
  await l.refresh(autonomousPolicy())
  kept.before=await l.figures()
  const {operator}=await l.api('/state')
  assert.deepEqual(kept.before.accounts.filter(a=>a.ownerId===operator.id).map(a=>a.name).sort(),['Harbour Vets','mine','old'])
  assert.deepEqual(kept.before.renewals.filter(r=>r.ownerId===operator.id).length,2)
  assert.equal(await l.permission('Oren Pike','oren@stone.example'),409)
 })

 await open(previous,async l=>{
  assert.deepEqual(await l.figures(),kept.before,'Customers, people, prices, remarks, owners and renewals read the same')
  // Every wish for no mail holds, for the customer who did not arrive too.
  for(const [name,email] of [['Oren Pike','oren@stone.example'],['Pia Reed','pia@nodate.example']])assert.equal(await l.permission(name,email),409,name)
  assert.equal((await l.done('import.read',{source:'csv'})).totals.contacts,2)
  // It keeps what came with a customer through an edit.
  const {id,name,renewalDate,renewalEvidence,revision,moveIn}=await l.account('Stone Dental')
  await l.api('/accounts/'+id,'PUT',{id,name,renewalDate,renewalEvidence,billing:null,support:null,revision,noticeDays:14})
  assert.deepEqual((await l.account('Stone Dental')).moveIn,moveIn)
  // It takes no person, price or owner from an agent, and says so. A waiting request changes nothing.
  assert.equal(code(await l.plan(second)),'invalid_arguments')
  assert.equal(code(await l.call('account.save',{...kept.args,idempotency_key:randomUUID()})),'undeclared_arguments')
  const {approval:{revision:asked,summary_sha256}}=await l.person('approvals/'+kept.approval)
  assert.equal((await l.person('approvals/'+kept.approval+'/approve','POST',{revision:asked,summary_sha256})).approval.state,'refused')
  assert.equal((await l.account('held')).ownerId,null)
  // Why a waiting sheet is approved or discarded before going back: approved here, its new wish for no mail is lost.
  await l.door.apply(kept.waiting)
  assert.equal(await l.permission('Ada Noor','ada@late.example'),201)
  kept.after=await l.figures()
 })

 await open(current,async l=>{
  assert.deepEqual(await l.figures(),kept.after)
  // A corrected sheet, approved once more, brings the lost wish back.
  assert.equal(await l.permission('Ada Noor','ada@late.example'),201)
  const again=await l.plan(second.replace('Asked for a call','Asked for a second call'));assert.equal(code(again),undefined,JSON.stringify(again.result.content))
  await l.door.apply(await l.door.planUpload(uploadOf(again)))
  assert.equal(await l.permission('Ada Noor','ada@late.example'),409)
  // The refused owner is asked for again with a new key.
  await l.done('account.save',{...kept.args,idempotency_key:randomUUID()})
  assert.ok((await l.account('held')).ownerId)
 })
 assert.deepEqual(stray,[],'Nothing left the installation')
 console.log('Previous release → current → previous → current passed with a company from a sheet, a waiting sheet, wishes for no mail and owners named by an agent')
}finally{await rm(directory,{recursive:true,force:true})}
