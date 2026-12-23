// Pass the separate, unmodified build root of the previous signed release.
// One store goes previous → current → previous → current with one record of each kind the current release adds.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import {columns,planhatLists} from '../fixtures/move-in/planhat/lists.mjs'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {importClient} from './import-door-client.mjs'
import {reopenWorker} from './reopen-worker.mjs'
import {code,rpc} from './retention-fixture.mjs'

assert.ok(process.argv[2],'Pass the built previous release root')
const current=process.cwd(),previous=resolve(process.argv[2])
assert.notEqual(previous,current)
const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10)
const relay='https://relay.example.test/mail',mails=[],stray=[]
const take=async request=>{mails.push(await request.json());return Response.json({messageId:'<m@relay.example.test>'},{status:202})}
const settings={MAIL_PROVIDER:'rer',MAIL_FROM:'auth@example.test',MAIL_RELAY_URL:relay,MAIL_API_KEY:randomUUID()+randomUUID(),SESSION_SECRET:randomUUID()}
// The company's own rule names customer mail, so nothing here waits for a first yes.
const mailed=policy=>({...policy,rules:[...policy.rules,{id:'customer-mail',class:'external',do:'autonomous'}]})
const scopes='renewals.list renewals.forecast account.inspect account.save account.contract renewal.prepare renewal.record task.create outreach.send import.plan import.read'

const app=await pairedWorker({root:previous,keepPersistence:true,mailSink:true,clock:Date.now,mailRelay:{url:relay,fetch:take},bindings:()=>settings,initialPolicy:mailed(autonomousPolicy())})
const {origin,directory,trust,cookie,signed}=app
async function open(root,run){
 const {mf,request}=await reopenWorker({root,origin,directory,bindings:{...settings,...trust},outboundService:request=>{
  if(request.url===relay)return take(request)
  stray.push(request.url)
  return new Response(null,{status:500})
 }})
 try{await run(lab(request,document=>app.refresh(mailed(document),{},mf)),mf)}finally{await mf.dispose()}
}
function lab(request,refresh){
 const answer=(path,method='GET',body)=>request('/api/buoy'+path,{method,body,cookie})
 const api=async(...rest)=>{const response=await answer(...rest),value=await response.json();assert.ok(response.ok,rest.slice(0,2)+' '+response.status+' '+JSON.stringify(value));return value}
 const call=async(name,args)=>rpc({request},await signed(scopes),'tools/call',{name:'buoy.'+name,arguments:{...args,...(/list|inspect|forecast|read/.test(name)?{}:{idempotency_key:args.idempotency_key??randomUUID()})}})
 const done=async(name,args)=>{const result=await call(name,args);assert.equal(code(result),undefined,name+' '+JSON.stringify(result.result?.content??result.error));return result.result.structuredContent}
 const account=async id=>(await api('/state')).accounts.find(a=>a.id===id),renewals=async id=>(await api('/renewals')).records.filter(r=>r.accountId===id)
 const contract=async(id,start,end,amountMinor,extra={})=>done('account.contract',{accountId:id,accountRevision:(await account(id)).revision,contract:{currency:'USD',contractStart:start,contractEnd:end,
  lines:[{product:'Seats',quantity:10,amountMinor,frequency:'annual',entitlements:'Ten seats'}],source:{reference:'Order '+id+' '+start,confirmedOn:day(0)},...extra}})
 const customer=async(id,amountMinor=120000)=>{
  await done('account.save',{accountId:id,name:'Lab '+id,renewalDate:day(30),noticeDays:7,renewalEvidence:'Order '+id})
  await contract(id,day(-335),day(30),amountMinor,{source:{reference:'Order '+id,confirmedOn:day(-335)}})
  return (await renewals(id))[0].id
 }
 const offer=async(id,value={})=>{
  const [row]=await renewals(id)
  return api('/renewals/'+row.id+'/paperwork','PUT',{revision:row.revision,item:'offer',value:{decision:'offer',amountMinor:150000,frequency:'annual',months:12,...value},reference:'Price review'})
 }
 const until=start=>{const end=new Date(start);end.setUTCFullYear(end.getUTCFullYear()+1);return new Date(end-86400000).toISOString().slice(0,10)}
 const answerWith=async(id,extra={})=>done('renewal.prepare',{accountId:id,payload:{outcome:'renewed-with-expansion',reason:'Took the offer',evidence:'Order '+id+' 2',renewalId:(await renewals(id))[0].id,
  nextContract:{currency:'USD',contractStart:day(31),contractEnd:until(day(31)),lines:[{product:'Seats',quantity:10,amountMinor:150000,frequency:'annual',entitlements:'Ten seats'}],source:{reference:'Order '+id+' 2',confirmedOn:day(0)}},...extra}})
 const permit=async id=>{
  const [row]=await renewals(id),{definitions}=await api('/customer-people')
  for(const [key,label] of [['email','Email address'],['renewal_outreach','Permitted renewal and template']])if(!definitions.some(row=>row.key===key))await api('/customer-fields','POST',{key,label,type:'text'})
  const {id:person}=await api('/customer-people','POST',{kind:'contact',name:'Ada '+id,accountIds:[id],source:'Account page'})
  await api('/customer-people/'+person+'/fields','PUT',{revision:(await api('/customer-people')).records.find(p=>p.id===person).revision,values:{email:id+'@customer.example.test',renewal_outreach:row.id+':check-in'},sourceAccountId:id,source:'Account page'})
 }
 const resource=async id=>JSON.parse((await rpc({request},await signed(scopes),'resources/read',{uri:'buoy://renewals/'+(id)})).result.contents[0].text)
 const send=async id=>{
  const [row]=await renewals(id),{revision,outreach}=await resource(row.id),found=outreach.permissions[0]
  return {found,answer:await call('outreach.send',{renewalId:row.id,renewalRevision:revision,contactRevision:found?.contactRevision??'none',template:'check-in',templateRevision:found?.templateRevision??'none'})}
 }
 const person=async(path,method='GET',body)=>{const response=await request('/agents/api/'+path,{method,body,cookie});return {status:response.status,...await response.json()}}
 const forecast=async()=>{const {summary:s}=await done('renewals.forecast',{period:'quarter',start:day(30).slice(0,5)+String(Math.floor((+day(30).slice(5,7)-1)/3)*3+1).padStart(2,'0')+'-01'});return [s.count,s.expectedUsdMinor]}
 const door=importClient((path,options)=>request(path,{...options,headers:{...options?.headers,'x-buoy-import-source':'planhat'}}),cookie)
 const plan=lists=>call('import.plan',{source:'planhat',format:'json',export:JSON.stringify(lists),columns,timeZone:'UTC'})
 return {answer,api,call,done,account,renewals,contract,customer,offer,answerWith,permit,resource,send,person,forecast,door,plan,refresh,request}
}
const kept={}
try{
 try{
  const l=lab(app.request,document=>app.refresh(mailed(document)))
  for(const id of ['corrected','offered','exact','later','notice','working','priced','left'])kept[id]=await l.customer(id)
 }finally{await app.close()}
 const terms=async(l,id)=>{const {contract,nextContracts,renewals,arrMinor}=await l.done('account.inspect',{accountId:id});return {arrMinor,now:contract&&[contract.contractStart,contract.contractEnd],next:nextContracts?.map(c=>c.contractStart),renewals:renewals.map(r=>[r.renewalDate,r.outcome])}}
 const figures=async l=>{const {tasks,accounts}=await l.api('/state');return {corrected:await terms(l,'corrected'),exact:await terms(l,'exact'),forecast:await l.forecast(),tasks:tasks.length,accounts:accounts.length}}
 const movements=async l=>(await l.api('/revenue')).monthly.find(h=>h.accountId==='corrected').months.map(m=>m.month+' '+m.currencies[0]?.movement).filter(m=>!/unchanged|undefined/.test(m))
 /** The hourly job, on the day before the two tasks are due. */
 const reminders=async mf=>{
  const count=mails.length,worker=await mf.getWorker()
  await worker.scheduled({cron:'0 * * * *',scheduledTime:new Date(day(4)+'T12:00:00Z')})
  return mails.slice(count).map(mail=>mail.subject.split(': ')[1]).sort()
 }

 await open(current,async l=>{
  await l.contract('corrected',day(-300),day(60),120000,{corrects:day(-335)})
  await l.offer('offered',{firstDay:day(35)})
  await l.done('renewal.offer_sent',{accountId:'offered',accountRevision:(await l.account('offered')).revision,renewalId:kept.offered,sentOn:day(0),reference:'Message 1'})
  await l.done('task.create',{accountId:'working',accountRevision:(await l.account('working')).revision,renewalId:kept.working,title:'Ask for the signed order',dueDate:day(5)})
  // Papers signed exactly as offered go without a yes, everything else waits.
  await l.offer('exact');await l.offer('notice');await l.offer('later')
  await l.api('/renewals/as-offered','PUT',{enabled:true})
  await l.refresh(heldPolicy())
  const exact=await l.answerWith('exact')
  await l.done('renewal.record',{accountId:'exact',proposalId:exact.id})
  kept.notice=(await l.answerWith('notice',{noticeDays:45})).id
  // Under a rule that asks for everything the sent offer waits too.
  await l.refresh({...heldPolicy(),rules:[{id:'all',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]})
  kept.sentArgs={accountId:'later',accountRevision:(await l.account('later')).revision,renewalId:kept.later,sentOn:day(0),reference:'Message 2',idempotency_key:randomUUID()}
  const waits=await l.call('renewal.offer_sent',kept.sentArgs)
  assert.equal(code(waits),'approval_required')
  kept.sent=waits.result._meta['com.runeditrun/error'].approval.id
  await l.refresh(autonomousPolicy())
  // One text carries the saved offer, and one customer has had it.
  await l.api('/outreach','PUT',{renewals:true,playbooks:false,templates:{'check-in':{subject:'Our offer',body:'{{offer.price}} from {{offer.start}} to {{offer.end}}.\nLab, 1 Quay Road'}}})
  for(const id of ['priced','left']){await l.offer(id);await l.permit(id)}
  const [quiet]=await l.renewals('left');await l.api('/renewals/'+quiet.id,'PUT',{revision:quiet.revision,stage:quiet.stage,ownerId:null,forecast:'at-risk',riskReasons:['Quiet since May']})
  assert.equal(code((await l.send('priced')).answer),undefined)
  assert.match(mails.at(-1).text,/^1,500 USD from /)
  // A company came over from Planhat, and its next export waits.
  const lists=planhatLists(day),first=await l.plan(lists),review=await l.door.planUpload(new URL(first.result.structuredContent.reviewUrl).searchParams.get('upload'))
  await l.door.apply(review)
  lists.companies[2].name='Cobalt Railways'
  const second=await l.plan(lists)
  assert.equal(code(second),undefined)
  kept.upload=new URL(second.result.structuredContent.reviewUrl).searchParams.get('upload');kept.review=review
  const [carried]=(await l.done('import.read',{source:'planhat'})).accounts.filter(row=>row.openWork)
  const {revision,moveIn}=await l.done('account.inspect',{accountId:carried.id})
  await l.done('task.create',{accountId:carried.id,accountRevision:revision,openWorkId:moveIn.openWork[0].id,title:moveIn.openWork[0].title,dueDate:moveIn.openWork[0].dueDate})
  kept.before=await figures(l);kept.movements=await movements(l)
  assert.deepEqual(kept.before.corrected.renewals,[[day(60),null]])
  // First thing before going back: the previous build would send this text with "undefined" for the price and the days.
  await l.api('/outreach','PUT',{renewals:false,playbooks:false,templates:{}})
 })

 await open(previous,async(l,mf)=>{
  // Same customers, terms, renewals, tasks and forecast. Only the corrected first day reads differently in past months.
  assert.deepEqual(await figures(l),kept.before)
  assert.notDeepEqual(await movements(l),kept.movements)
  const {offer}=(await l.renewals('offered'))[0]
  assert.deepEqual([offer.firstDay,offer.quantities,offer.sent.reference],[day(35),[{product:'Seats',quantity:10}],'Message 1'])
  // It knows neither the owner's choice nor the new tool. A yes to a waiting call of that tool records nothing.
  assert.equal((await l.answer('/renewals/as-offered','PUT',{enabled:false})).ok,false)
  assert.equal(code(await l.call('renewal.offer_sent',kept.sentArgs)),'tool_not_found')
  const {approval:{revision,summary_sha256}}=await l.person('approvals/'+kept.sent)
  assert.equal((await l.person('approvals/'+kept.sent+'/approve','POST',{revision,summary_sha256})).approval.state,'refused')
  assert.equal((await l.renewals('later'))[0].offer.sent,null)
  // A prepared answer drops its notice period there, and says so before anybody approves it.
  const prepared=(await l.api('/state')).proposals.find(p=>p.id===kept.notice)
  assert.match(prepared.approval.join('\n'),/The notice period stays 7 days\./)
  const count=mails.length
  assert.notEqual(code((await l.send('left')).answer),undefined)
  assert.equal(mails.length,count,'No customer gets the text it cannot fill')
  // It reads the moved customers, takes no list from Planhat and gives no company files.
  assert.equal(code(await l.call('import.read',{source:'planhat'})),'invalid_arguments')
  assert.equal((await l.answer('/company-files/people.csv')).status,404)
  assert.deepEqual(await reminders(mf),[],'It reminds nobody of a renewal step or of work that came with a customer')
  assert.deepEqual(await figures(l),kept.before)
 })
 await open(current,async(l,mf)=>{
  assert.deepEqual([await figures(l),await movements(l)],[kept.before,kept.movements])
  assert.ok((await l.api('/renewals')).asOffered,'The choice counts again')
  assert.deepEqual((await l.api('/renewals')).recordedAsOffered.map(r=>r.name),['Lab exact renewal'])
  assert.match((await l.api('/state')).proposals.find(p=>p.id===kept.notice).approval.join('\n'),/The notice period goes from 7 days to 45 days\./)
  assert.deepEqual(await reminders(mf),['Ask for the signed order','Call Maja'])
  assert.deepEqual(await figures(l),kept.before)
  // The refused one is asked again with a new key.
  await l.done('renewal.offer_sent',{...kept.sentArgs,accountRevision:(await l.account('later')).revision,idempotency_key:randomUUID()})
  assert.equal((await l.renewals('later'))[0].offer.sent.reference,'Message 2')
  // The export that waited goes on.
  const waiting=await l.door.planUpload(kept.upload)
  await l.door.apply(waiting)
  assert.ok((await l.api('/state')).accounts.some(a=>a.name==='Cobalt Railways'))
 })

 assert.deepEqual(stray,[],'Nothing else left the installation')
 console.log('Previous release → current → previous → current passed with a corrected term, an offer and its sending, a paper signed as offered, a notice period, steps and a company from Planhat')
}finally{await rm(directory,{recursive:true,force:true})}
