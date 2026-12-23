import {publishPlay} from './signed-play-publication.mjs'
import {permit} from './outreach-fixture.mjs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {personApi} from './agent-door-http.mjs'
import {billingFixtureKey} from './billing-fixture.mjs'

const tenureKey = 'door_customer_since'

// Rebuild native prerequisites for each policy phase. These are real records
// created by the owner; preparation never approves an experiment or proposal.
export default async function prepare(context) {
 const call = personApi(context), stamp = randomUUID(), today = new Date().toISOString().slice(0, 10)
 const dueDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
 // Outside the shared due window: this renewal ends the phase with a recorded outcome.
 const firstEnd = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10)
 const firstTerms=(quantity,amountMinor)=>({currency:'USD',contractStart:today,contractEnd:firstEnd,source:{reference:'Synthetic signed order',confirmedOn:today},
  lines:[{product:'Workspace',quantity,amountMinor,frequency:'monthly',entitlements:quantity+' seats'}]})
 const fields = await call('/fields')
 if (!fields.definitions.some(field => field.key === tenureKey)) {
  await call('/fields', 'POST', {key: tenureKey, label: 'Customer since', type: 'date'}, 201)
 }
 const owner=(await call('/state')).operator.id
 const pipeline=await pipelineFixture(call,owner,today,dueDate)
 const playAccount='door-play-'+stamp
 await call('/accounts','POST',{id:playAccount,name:'Play lab',renewalDate:dueDate,noticeDays:3,
  renewalEvidence:'Lab observation',billing:null,support:null},201)
 await call('/accounts/'+playAccount+'/owner','PUT',{ownerId:owner})
 const {book:play}=await publishPlay(call,owner,playAccount)
 const {segmentId,segmentRevision}=play.config.agentAudience
 const ids = []
 for (let i = 0; i < 4; i++) {
  const id = `door-${stamp}-${i}`
  // Keep one renewal inside the lead window so the shared MCP journey follows
  // a native resource link under both company policies.
  const contractEnd = i === 0 ? dueDate : new Date(Date.now() + 730 * 86400000).toISOString().slice(0, 10)
  const account = await call('/accounts', 'POST', {
   id, name: `Door customer ${stamp.slice(0, 8)} ${i + 1}`, renewalDate: contractEnd, noticeDays: 30,
   renewalEvidence: `Synthetic signed order ${id}`,
   billing: {observedAt: today, reference: `Synthetic invoice ${id}`, currency: 'USD', totalMinor: 10000, creditsMinor: 0, allocatedMinor: 0, dueDate: today},
   support: {observedAt: today, reference: `Synthetic urgent incident ${id}`, openTickets: 4, urgentTickets: 1},
  }, 201)
  await call(`/accounts/${id}/contract`, 'POST', {
   revision: account.revision,
   contract: {currency: 'USD', contractStart: '2025-01-01', contractEnd,
    lines: [{product: 'Customer success', quantity: 1, amountMinor: 120000, frequency: 'annual', entitlements: 'All contracted service remains unchanged'}],
    source: {reference: `Synthetic order ${id}`, confirmedOn: today}},
  }, 201)
  const current = (await call('/fields')).accounts.find(row => row.id === id)
  assert.ok(current, 'Created account is available to its owner')
  await call(`/accounts/${id}/fields`, 'PUT', {
   revision: current.revision, values: {[tenureKey]: '2025-01-01'}, source: `Synthetic customer-since order ${id}`,
  })
  await call('/accounts/'+id+'/owner','PUT',{ownerId:owner})
  ids.push(id)
 }
 const segment = await call('/segments', 'POST', {
  name: `Door cohort ${stamp.slice(0, 8)}`, mode: 'static', rules: {match: 'all', conditions: []},
  accountIds: ids, tier: null, stage: null, playbook: null,
 }, 201)
 const offered=await offeredFixture(call,today,firstEnd),billed=await billedFixture(call,today,firstEnd)
 const outreach=await permit(call,ids[0])
 const contact=await call('/customer-people','POST',{kind:'contact',name:'Implementation lead',accountIds:[ids[1]],source:'Synthetic directory'},201)
 const state = await call('/state'), account = state.accounts.find(row => row.id === ids[0])
 for (const id of ids) assert.equal(state.accounts.find(row => row.id === id)?.health.status, 'at-risk', 'Native source evidence creates a matching at-risk cohort')
 assert.ok((await call('/renewals')).records.some(row => row.accountId === account.id), 'The MCP fixture has a native renewal record')
 const experiment={name: `Optional check-ins ${stamp.slice(0, 8)}`, segmentId: segment.id, tenureField: `custom.${tenureKey}`,
   pairs: 2, windowDays: 30, successMetric: 'renewed', intervention: 'additional-check-in', operationKey: `door-${stamp}`}
 return {values: {
  playAccount,playAudience:{segmentId,segmentRevision},pipeline,forecast:{start:dueDate.slice(0,7)+'-01'},
  retention:{from:dueDate,to:new Date(Date.parse(dueDate)+86400000).toISOString().slice(0,10)},
  followup:{id:ids[2],revision:state.accounts.find(row=>row.id===ids[2]).revision,dueDate},
  move:{plan:{source:'csv',format:'csv',columns:{id:'Id',name:'Name',renewalDate:'Renews'},export:`Id,Name,Renews\nmove-${stamp},Moved customer,${firstEnd}\n`}},
  firstUse:{account:{accountId:'first-'+stamp,name:'First customer',renewalDate:firstEnd,noticeDays:7,renewalEvidence:'Synthetic signed order',
    support:{observedAt:today,reference:'Export fails',openTickets:2,urgentTickets:1},
    billing:{observedAt:today,reference:'Synthetic invoice',currency:'USD',totalMinor:7000,creditsMinor:0,allocatedMinor:7000,dueDate:today}},
   contract:firstTerms(4,7000),changed:firstTerms(5,8000)},
  offered,billed,
  account,outreach,work:{id:ids[1],contact:contact.id,dueDate},
  playbook: {title: 'Review the cited incident with the customer', dueDate},
  renewal: {outcome: 'deferred', reason: 'Recovery evidence still needs review', evidence: `Synthetic incident review ${account.id}`},
  experiment,checkIn:{...experiment,operationKey:'check-in-'+stamp},
 }, clients: {}}
}

// The owner saved an offer and lets papers signed exactly as offered go without asking.
async function offeredFixture(call,today,contractEnd){
 const accountId='offered-'+randomUUID(),lines=amountMinor=>[{product:'Workspace',quantity:3,amountMinor,frequency:'annual',entitlements:'3 seats'}]
 const {revision}=await call('/accounts','POST',{id:accountId,name:'Offered lab',renewalDate:contractEnd,noticeDays:3,renewalEvidence:'Synthetic signed term',
  billing:{observedAt:today,reference:'Synthetic paid invoice',currency:'USD',totalMinor:50000,creditsMinor:0,allocatedMinor:50000,dueDate:today},
  support:{observedAt:today,reference:'Synthetic quiet desk',openTickets:0,urgentTickets:0}},201)
 await call('/accounts/'+accountId+'/contract','POST',{revision,contract:{currency:'USD',contractStart:today,contractEnd,lines:lines(50000),source:{reference:'Offered lab order',confirmedOn:today}}},201)
 const renewal=(await call('/renewals')).records.find(r=>r.accountId===accountId)
 await call('/renewals/'+renewal.id+'/paperwork','PUT',{revision:renewal.revision,item:'offer',value:{decision:'offer',amountMinor:60000,frequency:'annual',months:12},reference:'Price review'})
 await call('/renewals/as-offered','PUT',{enabled:true})
 const {firstDay}=(await call('/renewals')).records.find(r=>r.id===renewal.id).offer
 const until=new Date(firstDay);until.setUTCFullYear(until.getUTCFullYear()+1)
 return {accountId,renewalId:renewal.id,accountRevision:(await call('/state')).accounts.find(a=>a.id===accountId).revision,sentOn:today,
  nextContract:{currency:'USD',contractStart:firstDay,contractEnd:new Date(until-86400000).toISOString().slice(0,10),lines:lines(60000),source:{reference:'Offered lab renewal',confirmedOn:today}}}
}

// Stripe bills another sum than the recorded contract for the same days, so somebody has to say whether it is one agreement.
async function billedFixture(call,today,contractEnd){
 const accountId='billed-'+randomUUID(),customerId=`door-${new Date(Date.parse(contractEnd)+86400000).toISOString().slice(0,10)}-${randomUUID()}`
 const {revision}=await call('/accounts','POST',{id:accountId,name:'Billed lab',renewalDate:contractEnd,noticeDays:3,renewalEvidence:'Synthetic signed term',billing:null,support:null},201)
 await call('/accounts/'+accountId+'/contract','POST',{revision,contract:{currency:'USD',contractStart:today,contractEnd,source:{reference:'Billed lab order',confirmedOn:today},
  lines:[{product:'Workspace',quantity:3,amountMinor:50000,frequency:'annual',entitlements:'3 seats'}]}},201)
 const billing='/billing/'+(await call('/connections','POST',{name:'Billed lab',key:billingFixtureKey},201)).id
 await call(billing+'/bindings','POST',{token:(await call(billing+'/bindings/preview','POST',{customerId,accountId})).token},201)
 await call(billing+'/sync','POST',{})
 const [renewal,...others]=(await call('/renewals')).records.filter(r=>r.accountId===accountId&&r.counted)
 assert.deepEqual([others.length,renewal.expectedArrMinor,renewal.questions.map(q=>q.billed.arrMinor)],[0,50000,[65000]])
 return {accountId,subscriptionId:renewal.questions[0].subscriptionId,accountRevision:(await call('/state')).accounts.find(a=>a.id===accountId).revision}
}

// Separate from the contact permission and matched experiment cohort.
export async function pipelineFixture(call,owner,today,dueDate){
 const accountId='pipeline-'+randomUUID()
 await call('/accounts','POST',{id:accountId,name:'Pipeline lab',renewalDate:dueDate,noticeDays:3,
  renewalEvidence:'Synthetic signed term',billing:null,support:null},201)
 await call('/accounts/'+accountId+'/owner','PUT',{ownerId:owner})
 const revision=async()=>(await call('/state')).accounts.find(a=>a.id===accountId).revision
 await call('/accounts/'+accountId+'/contract','POST',{revision:await revision(),contract:{
  contractStart:today,contractEnd:dueDate,currency:'USD',source:{reference:'Pipeline lab order',confirmedOn:today},
  lines:[{product:'Internal lab',quantity:1,amountMinor:37000,frequency:'annual',entitlements:'Lab service'}],
 }},201)
 const {settings,records}=await call('/renewals'),r=records.find(r=>r.accountId===accountId)
 assert.equal(r.ownerId,owner)
 return {accountId,accountRevision:await revision(),renewalId:r.id,renewalRevision:r.revision,
  sourceVersionId:r.sourceVersionId,settingsRevision:settings.revision,
  pipeline:{stage:settings.stages.at(-1),forecast:'at-risk',riskReasons:['Outstanding support issue']}}
}
