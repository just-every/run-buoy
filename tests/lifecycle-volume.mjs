import assert from 'node:assert/strict'
import { createInappRelay } from '../sdk/relay.mjs'
import { createUsageClient } from '../sdk/usage.mjs'
import { inappFixture } from './inapp-fixture.mjs'
import { startWorker } from './worker.mjs'

export async function lifecycleVolume() {
 let clock = Date.now()
 const app = await startWorker({clock: () => clock})
 try {
  const {api, source, accounts, people, client, identity, outside} =
   await inappFixture(app, {tag: 'journey-volume', campaigns: false})
  const {operator} = await api('/state')
  const [active, churned] = accounts
  await api('/accounts/'+active.id+'/owner','PUT',{ownerId:operator.id})
  for (const account of accounts) {
   await api('/accounts/'+account.id+'/classification','PUT',{tier:'digital',stage:'onboarding'})
  }
  const segment = await api('/segments','POST',{name:'Onboarding cohort',mode:'static',
   rules:{match:'all',conditions:[]},accountIds:accounts.map(account=>account.id),tier:null,stage:null,playbook:null})
  const feature = await api('/adoption/definitions','POST',{kind:'feature',key:'saved-report',name:'Reporting',events:['Report saved']})
  // Seed the reviewed directory in D1. Every journey, observation, delivery,
  // receipt and handoff below goes through the emitted Worker.
  const adopters = Array.from({length:498}, (_,i) => 'report-user-'+i)
  const stamp = new Date(clock).toISOString()
  const directory = JSON.stringify(adopters)
  await app.db.batch([
   app.db.prepare(`INSERT INTO buoy_customer_people(id,kind,name,revision,created_at)
    SELECT value,'user',value,value,? FROM json_each(?)`).bind(stamp,directory),
   app.db.prepare(`INSERT INTO buoy_customer_memberships(person_id,account_id)
    SELECT value,? FROM json_each(?)`).bind(active.id,directory),
   app.db.prepare(`INSERT INTO buoy_usage_mappings(source_id,claim_key,user_id,group_id,account_id,person_id,revision,reviewed_by,reviewed_at)
    SELECT ?,json_array(value,?),value,?,?,value,value,?,? FROM json_each(?)`).bind(source.id,identity.groupId,identity.groupId,active.id,operator.id,stamp,directory),
  ])
  const journey = await api('/inapp/journeys','POST',{name:'Onboarding at 500 users',sourceId:source.id,
   segmentId:segment.id,featureKey:feature.key,waitSeconds:60,guideTitle:'Explore reporting',
   guideBody:'Try the next reporting feature.',steps:['Open reports'],taskTitle:'Help with report adoption'})
  const reportPath = '/inapp/journeys/'+journey.id
  assert.equal((await api(reportPath)).counts.waiting,500)
  const sessions = new Map(adopters.map(userId=>[userId,{userId,groupId:identity.groupId}]))
  sessions.set('handoff',identity)
  sessions.set('churned',outside)
  const relay = createInappRelay({client,authenticate:async request=>sessions.get(request.headers.get('cookie'))??null})
  const request = (session,body) => relay(new Request('https://product.example.test/relay',{
   method:'POST',headers:{cookie:session,origin:'https://product.example.test','content-type':'application/json'},body:JSON.stringify(body),
  }))
  const deliver = async session => {
   const response = await request(session,{action:'deliver'})
   assert.equal(response.status,200,await response.clone().text())
   return (await response.json()).messages
  }
  assert.deepEqual(await deliver(adopters[0]),[])
  clock += 1000
  const issued = await api('/usage/sources/'+source.id+'/credentials','POST',{label:'Reporting product',scope:['track']})
  const usage = createUsageClient({origin:app.origin,sourceId:source.id,credential:issued.secret,fetch:(url,init)=>app.dispatch(new Request(url,init))})
  const events = [...adopters,'churned'].map(session=>({...sessions.get(session),type:'track',event:'Report saved',
   messageId:'adoption-'+session,timestamp:new Date(clock).toISOString()}))
  assert.equal((await usage.batch(events)).accepted,499)
  await api('/accounts/'+churned.id+'/classification','PUT',{tier:'digital',stage:'churned'})
  clock += 60000
  await app.scheduled('0 * * * *',clock)
  await app.scheduled('0 * * * *',clock)
  const decided = await api(reportPath)
  assert.equal(decided.counts.guideBranch,498)
  assert.equal(decided.counts.tasks,1)
  assert.equal(decided.counts.exited,1)
  for (const session of ['handoff','churned','handoff']) assert.deepEqual(await deliver(session),[])

  const deliveries = new Map()
  for (let offset=0; offset<adopters.length; offset+=12) {
   await Promise.all(adopters.slice(offset,offset+12).map(async session=>{
    const messages = await deliver(session)
    assert.equal(messages.length,1,session)
    assert.equal(messages[0].id,journey.id)
    deliveries.set(session,messages[0].deliveryId)
   }))
  }
  assert.equal(new Set(deliveries.values()).size,498)
  for (const session of adopters.slice(0,4)) {
   for (const kind of ['view','completion']) {
    const response = await request(session,{action:'receipt',campaignId:journey.id,deliveryId:deliveries.get(session),
     kind,messageId:kind+'-'+session})
    assert.equal(response.status,202,await response.clone().text())
    assert.equal((await response.json()).accepted,1)
   }
   assert.deepEqual(await deliver(session),[])
  }
  const {counts,runs,nextCursor} = await api(reportPath)
  let cursor=nextCursor
  while (cursor) {
   const next = await api(reportPath+'?after='+encodeURIComponent(cursor))
   runs.push(...next.runs)
   cursor=next.nextCursor
  }
  assert.equal(runs.length,500)
  assert.equal(new Set(runs.map(run=>run.id)).size,500)
  const byPerson = new Map(runs.map(run=>[run.personId,run]))
  for (const [index,personId] of adopters.entries()) {
   const run=byPerson.get(personId)
   assert.deepEqual([run.adopted,run.reservations,run.views,run.completions],[1,1,Number(index<4),Number(index<4)])
  }
  const handoff = byPerson.get(people[0].id)
  assert.equal(handoff.adopted,0)
  assert.equal(byPerson.get(people[1].id).exitReason,'Account lifecycle changed')
  assert.deepEqual((await api('/state')).tasks.filter(task=>task.title==='Help with report adoption')
   .map(task=>[task.id,task.accountId,task.ownerId]),[[handoff.taskId,active.id,operator.id]])
  assert.deepEqual(counts,{enrolled:500,waiting:0,guideBranch:498,taskBranch:1,tasks:1,needsCsm:0,exited:1,
   reservations:deliveries.size,views:4,completions:4,dismissals:0})
 } finally { await app.close() }
}
