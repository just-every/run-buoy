import {permit} from './outreach-fixture.mjs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {personApi} from './agent-door-http.mjs'

const tenureKey = 'door_customer_since'

// Rebuild native prerequisites for each policy phase. These are real records
// created by the owner; preparation never approves an experiment or proposal.
export default async function prepare(context) {
 const call = personApi(context), stamp = randomUUID(), today = new Date().toISOString().slice(0, 10)
 const dueDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
 const fields = await call('/fields')
 if (!fields.definitions.some(field => field.key === tenureKey)) {
  await call('/fields', 'POST', {key: tenureKey, label: 'Customer since', type: 'date'}, 201)
 }
 const owner=(await call('/state')).operator.id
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
 const outreach=await permit(call,ids[0])
 const contact=await call('/customer-people','POST',{kind:'contact',name:'Implementation lead',accountIds:[ids[1]],source:'Synthetic directory'},201)
 const state = await call('/state'), account = state.accounts.find(row => row.id === ids[0])
 for (const id of ids) assert.equal(state.accounts.find(row => row.id === id)?.health.status, 'at-risk', 'Native source evidence creates a matching at-risk cohort')
 assert.ok((await call('/renewals')).records.some(row => row.accountId === account.id), 'The MCP fixture has a native renewal record')
 const experiment={name: `Optional check-ins ${stamp.slice(0, 8)}`, segmentId: segment.id, tenureField: `custom.${tenureKey}`,
   pairs: 2, windowDays: 30, successMetric: 'renewed', intervention: 'additional-check-in', operationKey: `door-${stamp}`}
 return {values: {
  retention:{from:dueDate,to:new Date(Date.parse(dueDate)+86400000).toISOString().slice(0,10)},
  followup:{id:ids[2],revision:state.accounts.find(row=>row.id===ids[2]).revision,dueDate},
  account,outreach,work:{id:ids[1],contact:contact.id,dueDate},
  playbook: {title: 'Review the cited incident with the customer', dueDate},
  renewal: {outcome: 'deferred', reason: 'Recovery evidence still needs review', evidence: `Synthetic incident review ${account.id}`},
  experiment,checkIn:{...experiment,operationKey:'check-in-'+stamp},
 }, clients: {}}
}
