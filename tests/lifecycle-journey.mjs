import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { inappFixture } from './inapp-fixture.mjs'
import { startWorker } from './worker.mjs'
import { createInappRelay, createUsageRelay } from '../sdk/relay.mjs'
import { createUsageClient } from '../sdk/usage.mjs'

export async function lifecycleJourney() {
 const started = Date.now()
 let clock = started
 const app = await startWorker({clock: () => clock})
 try {
  const { api, accounts, people, segment, source, client, identity, outside } = await inappFixture(app,{tag:'lifecycle',campaigns:false})
  const feature = await api('/adoption/definitions','POST',{kind:'feature',key:'reports',name:'Report builder',events:['Report saved']})
  const staff = await api('/state')
  const owner = staff.people.find(person => person.role === 'owner')
  assert.equal((await app.request('/auth/invite',{cookie:app.cookie,method:'POST',body:{email:'journey-staff@example.test',displayName:'Journey staff',role:'member'}})).status,202)
  const member = await app.signIn('journey-staff@example.test')
  const csm = (await api('/state','GET',undefined,member)).operator
  await api('/accounts/'+accounts[0].id+'/owner','PUT',{ownerId:csm.id})
  for (const account of accounts) {
   await api('/accounts/'+account.id+'/classification','PUT',{tier:'digital',stage:'onboarding'})
  }
  const segmentConfig = {name:'Journey cohort',mode:'static',rules:{match:'all',conditions:[]},tier:null,stage:null,playbook:null}
  const changeSegment = async accountIds => {
   const {segments} = await api('/segments')
   const current=segments.find(s=>s.id===segment.id)
   await api('/segments','POST',{...segmentConfig,id:segment.id,revision:current.revision,accountIds})
  }
  await changeSegment(accounts.map(a=>a.id))
  const addPerson = async (name, accountIndex) => {
   const account = accounts[accountIndex], groupId = (accountIndex ? outside : identity).groupId
   const person=await api('/customer-people','POST',{kind:'user',name,accountIds:[account.id],source:'Reviewed customer directory'})
   const claim={sourceId:source.id,userId:name,groupId,accountId:account.id,personId:person.id}
   const review=await api('/usage/mappings/preview','POST',claim)
   await api('/usage/mappings','POST',{...claim,fingerprint:review.fingerprint})
   return {person,identity:{userId:name,groupId}}
  }
  const nonAdopter = await addPerson('No feature adoption',0)
  const usageCredential = await api('/usage/sources/'+source.id+'/credentials','POST',{label:'Fixture events',scope:['track']})
  const usage = createUsageClient({origin:app.origin,sourceId:source.id,credential:usageCredential.secret,fetch:(url,init)=>app.dispatch(new Request(url,init))})
  const sessions = new Map([['adopter',identity],['task',nonAdopter.identity],['churn',outside],['unknown',{userId:'unknown'}]])
  const authenticate = async request => sessions.get(request.headers.get('cookie')) ?? null
  const inappRelay = createInappRelay({client,authenticate}), usageRelay = createUsageRelay({client:usage,authenticate})
  const post = (relay,session,body) => relay(new Request('https://product.example.test/relay',{
   method:'POST',headers:{cookie:session,origin:'https://product.example.test','content-type':'application/json'},body:JSON.stringify(body)
  }))
  const delivered = async session => {
   const response=await post(inappRelay,session,{action:'deliver'})
   assert.equal(response.status,200,await response.clone().text())
   return (await response.json()).messages
  }
  const useFeature = async (session,messageId,timestamp=clock) => {
   const response = await post(usageRelay,session,{type:'track',event:'Report saved',messageId,timestamp:new Date(timestamp).toISOString()})
   assert.equal(response.status,202,await response.clone().text())
   assert.equal((await response.json()).accepted,1)
  }
  await useFeature('task','pre-enrollment-use',started-1000)
  const config = {name:'Reporting onboarding',sourceId:source.id,segmentId:segment.id,featureKey:feature.key,waitSeconds:60,
   guideTitle:'Build your next report',guideBody:'Try the next reporting feature.',steps:['Open reports','Create a report'],taskTitle:'Help the customer adopt reporting'}
  assert.equal((await app.request('/api/buoy/inapp/journeys',{method:'POST',body:config})).status,401)
  const {id} = await api('/inapp/journeys','POST',config)
  assert.equal((await app.request('/api/buoy/inapp/journeys',{cookie:member,method:'POST',body:config})).status,403)
  assert.equal((await app.request('/api/buoy/inapp/journeys/'+id,{cookie:member,method:'PUT',body:{}})).status,403)
  assert.equal((await app.request('/api/buoy/inapp/journeys/'+id,{cookie:member})).status,403)
  const report = () => api('/inapp/journeys/'+id)
  assert.equal((await report()).journey.authorized,1)
  assert.equal((await report()).counts.waiting,3)
  assert.deepEqual(await delivered('adopter'),[])
  assert.deepEqual(await delivered('unknown'),[])
  clock = started+5000
  await api('/inapp')
  await useFeature('adopter','adoption-during-wait')
  await useFeature('churn','churn-adopted')
  await api('/accounts/'+accounts[1].id+'/classification','PUT',{tier:'digital',stage:'churned'})
  await api('/accounts/'+accounts[1].id+'/classification','PUT',{tier:'digital',stage:'onboarding'})
  assert.equal((await report()).runs.find(run=>run.accountId===accounts[1].id).exitReason,'Account lifecycle changed')
  const later = await addPerson('Late audience member',0)
  sessions.set('later',later.identity)
  assert.deepEqual(await delivered('later'),[])
  assert.equal((await report()).counts.enrolled,4)
  await api('/inapp/journeys/'+id,'PUT',{enabled:false})
  clock = started+61000
  await api('/inapp')
  assert.deepEqual(await delivered('adopter'),[],'Paused journeys do not advance or deliver')
  assert.equal((await report()).counts.guideBranch,0)
  await api('/inapp/journeys/'+id,'PUT',{enabled:true})
  const guides = (await Promise.all([delivered('adopter'),delivered('adopter')])).flat()
  assert.equal(guides.length,1,'Concurrent relay requests reserve the guide once')
  assert.deepEqual(guides[0],{id,kind:'walkthrough',title:config.guideTitle,body:config.guideBody,steps:config.steps,deliveryId:guides[0].deliveryId})
  const beforeView = await report()
  assert.equal(beforeView.counts.reservations,1)
  assert.equal(beforeView.counts.views,0,'Fetching does not record a view')
  const receipt = async (kind,messageId,session='adopter') => {
   const response = await post(inappRelay,session,{action:'receipt',campaignId:id,deliveryId:guides[0].deliveryId,kind,messageId})
   assert.equal(response.status,202,await response.clone().text())
   return response.json()
  }
  assert.equal((await post(inappRelay,'churn',{action:'receipt',campaignId:id,deliveryId:guides[0].deliveryId,kind:'view',messageId:'foreign-account-view'})).status,409)
  assert.equal((await receipt('view','journey-view')).accepted,1)
  assert.equal((await post(inappRelay,'churn',{action:'receipt',campaignId:id,deliveryId:guides[0].deliveryId,kind:'view',messageId:'journey-view'})).status,409)
  assert.equal((await receipt('view','journey-view')).duplicates,1)
  assert.equal((await receipt('view','journey-view-retry')).duplicates,1)
  assert.equal((await receipt('completion','journey-completion')).accepted,1)
  assert.equal((await receipt('dismissal','journey-conflicting-completion')).duplicates,1)
  assert.deepEqual(await delivered('adopter'),[])
  assert.deepEqual(await delivered('churn'),[])
  await useFeature('task','use-after-window')
  for (const messages of await Promise.all([delivered('task'),delivered('task'),delivered('task')])) assert.deepEqual(messages,[])
  const log = await report(), taskRun=log.runs.find(run=>run.personId===nonAdopter.person.id)
  assert.equal(taskRun.adopted,0,'Events before enrollment and after the wait do not change the branch')
  assert.ok(taskRun.taskId)
  const tasks = async () => (await api('/state')).tasks.filter(task=>task.title===config.taskTitle)
  assert.deepEqual((await tasks()).map(task=>[task.id,task.accountId,task.ownerId]),[[taskRun.taskId,accounts[0].id,csm.id]])
  const csmInbox = await api('/notifications','GET',undefined,member)
  assert.deepEqual(csmInbox.items.filter(item=>item.type==='assignment').map(item=>[item.accountId,item.title]),[[accounts[0].id,config.taskTitle]])
  assert.ok(!(await api('/notifications')).items.some(item=>item.type==='approval'),'Journey tasks do not request a second approval')
  await api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId:csm.id,roleId:'csm'})
  const csmHome = await api('/workspace/home','GET',undefined,member)
  assert.deepEqual(csmHome.tasks.map(task=>[task.accountId,task.id]),[[accounts[0].id,taskRun.taskId]])
  for (const key of ['reservations','views','completions','dismissals']) {
   assert.equal(log.counts[key],log.runs.reduce((sum,run)=>sum+run[key],0))
  }
  assert.deepEqual(log.counts,{enrolled:4,waiting:1,guideBranch:1,taskBranch:1,tasks:1,needsCsm:0,exited:1,reservations:1,views:1,completions:1,dismissals:0})
  const timeline=await api('/customer-people/'+people[0].id+'/timeline')
  assert.deepEqual(timeline.events.filter(e=>e.kind).map(e=>e.kind).sort(),['completion','view'])
  assert.deepEqual((await api('/audit?action=journey.guide-delivered')).entries.map(entry=>[entry.actor,entry.subject]),
   [['system:inapp-journey','inapp-delivery:'+guides[0].deliveryId]])
  await changeSegment([accounts[1].id])
  await changeSegment(accounts.map(a=>a.id))
  clock = started+180000
  await app.scheduled('0 * * * *',clock)
  assert.deepEqual(await delivered('later'),[])
  const final = await report()
  assert.equal(final.runs.find(run=>run.personId===later.person.id).exitReason,'Account left the segment')
  assert.equal((await tasks()).length,1,'Cron and relay retries keep the same single assigned task')
  const page=await app.request('/app/inapp?journey='+id,{cookie:app.cookie})
  assert.equal(page.status,200)
  const html=await page.text()
  assert.match(html,/Reporting onboarding run log/)
  assert.match(html,/CSM task assigned/)
  const pendingHandoff = await addPerson('Scheduled CSM handoff',1)
  clock += 61000
  await app.scheduled('0 * * * *',clock)
  assert.equal((await report()).counts.needsCsm,1,'Cron advances a new audience member without a product visit')
  await api('/accounts/'+accounts[1].id+'/owner','PUT',{ownerId:owner.id})
  await app.scheduled('0 * * * *',clock)
  await app.scheduled('0 * * * *',clock)
  const scheduledRun=(await report()).runs.find(run=>run.personId===pendingHandoff.person.id)
  assert.equal(scheduledRun.adopted,0)
  assert.ok(scheduledRun.taskId)
  assert.equal((await tasks()).filter(task=>task.id===scheduledRun.taskId && task.ownerId===owner.id).length,1)
  assert.equal((await report()).counts.needsCsm,0)
  assert.equal((await tasks()).length,2)

  const adminEmail = 'journey-admin@example.test'
  assert.equal((await app.request('/auth/invite',{cookie:app.cookie,method:'POST',body:{email:adminEmail,displayName:'Journey admin',role:'member'}})).status,202)
  await app.signIn(adminEmail)
  const operators = await (await app.request('/auth/operators',{cookie:app.cookie})).json()
  const operatorId = operators.find(operator => operator.email === adminEmail).id
  const setRole = async role => assert.equal((await app.request('/auth/operator/role',{cookie:app.cookie,method:'POST',body:{operatorId,role}})).status,200)
  await setRole('admin')
  const admin = await app.signIn(adminEmail)
  const revoked = await api('/inapp/journeys','POST',{...config,name:'Publisher authority',waitSeconds:1},admin)
  const authorityReport = () => api('/inapp/journeys/'+revoked.id)
  clock += 500
  await useFeature('adopter','adoption-before-revocation')
  clock += 1000
  await app.scheduled('0 * * * *',clock)
  assert.equal((await authorityReport()).runs.find(run=>run.personId===people[0].id).adopted,1)
  await setRole('member')
  await setRole('admin')
  assert.equal((await authorityReport()).journey.authorized,0)
  assert.deepEqual(await delivered('adopter'),[],'A former grant cannot deliver a decided guide after the publisher loses authority')
  await api('/inapp/journeys/'+revoked.id,'PUT',{enabled:true})
  assert.equal((await authorityReport()).journey.authorized,1)
  assert.ok((await delivered('adopter')).some(message=>message.id===revoked.id),'A current admin can authorize the retained guide')

  const removed = await api('/inapp/journeys','POST',{...config,name:'Mapping removal'})
  const changeMapping = async personId => {
   const claim={sourceId:source.id,...identity,accountId:accounts[0].id,personId}
   const review=await api('/usage/mappings/preview','POST',claim)
   await api('/usage/mappings','POST',{...claim,fingerprint:review.fingerprint})
  }
  await changeMapping(nonAdopter.person.id)
  assert.ok(!(await api('/customer-people/'+nonAdopter.person.id+'/timeline')).events.some(event=>event.campaignTitle===config.guideTitle),
   'Reassigning a product identity does not move the original recipient’s receipts to the new person')
  await changeMapping(people[0].id)
  const removedRun=(await api('/inapp/journeys/'+removed.id)).runs.find(run=>run.personId===people[0].id)
  assert.equal(removedRun.exitReason,'Product identity mapping removed')
  await changeMapping(nonAdopter.person.id)
  const erase = async personId => {
   const person=(await api('/customer-people')).records.find(record=>record.id===personId)
   const path='/customer-people/'+person.id+'/privacy'
   const privacy={revision:person.revision,confirmation:person.name,
    request:{verificationMethod:'verified-offline',receivedDate:new Date(clock).toISOString().slice(0,10),requesterReference:randomUUID()}}
   const exported=await api(path+'/export','POST',privacy)
   const preview=await api(path+'/preview','POST',{revision:privacy.revision,emails:[]})
   await api(path+'/erase','POST',{...privacy,fingerprint:preview.fingerprint,emails:[],redactions:[]})
   return exported.records.inappReceipts
  }
  assert.deepEqual(await erase(nonAdopter.person.id),[],'The reassigned identity does not carry someone else’s receipts')
  const originalReceipts=await erase(people[0].id)
  assert.equal(originalReceipts.length,2,'Erasure of a different person leaves both receipt records in the original recipient’s privacy export')
  const receiptIds=new Set(originalReceipts.map(row=>row.event_id))
  assert.ok(!(await api('/usage/events')).events.some(event=>receiptIds.has(event.id)),'Erasure removes the underlying receipt observations after a remap')
 } finally { await app.close() }
}
