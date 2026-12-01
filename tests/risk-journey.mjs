import assert from 'node:assert/strict'
import { planFixture } from './plan-fixture.mjs'

export async function verifiedRiskJourney() {
 let clock = Date.UTC(2026, 9, 25, 12)
 const f = await planFixture({clock: () => clock})
 const {app, accountId, other} = f
 const path = '/accounts/' + accountId, risks = path + '/risks', page = '/app' + path
 const eventName = 'Route Exported'
 const request = (route, method = 'GET', body, cookie = app.cookie) => app.request('/api/buoy' + route, {method, body, cookie})
 const check = async (route, status = 200, method = 'GET', body, cookie) => {
  const response = await request(route, method, body, cookie)
  assert.equal(response.status, status, route)
  return response.json()
 }
 const form = (path, fields, cookie) => app.dispatch(new Request(app.origin + path, {
  method: 'POST',
  headers: {origin: app.origin, cookie, 'x-buoy-test-time': String(clock)},
  body: new URLSearchParams(fields),
 }))
 try {
  const support = await f.invited('risk-support@example.test', 'Support lead')
  const csm = await f.invited('risk-csm@example.test', 'Account CSM')
  await check(path + '/owner', 200, 'PUT', {ownerId: csm.id})
  await f.update(accountId, {support:{observedAt:'2026-10-25', reference:'Zendesk #48213 · urgent route export incident',openTickets:1,urgentTickets:1}})
  const plan = await f.save({objectives:[f.objectives[1]]})
  await check('/portal-invitations', 202, 'POST', {email:'risk-customer@example.test', displayName:'Cascade customer'})
  let customer = await app.signIn('risk-customer@example.test')
  const share = {
   planId: plan.id, planRevision: plan.revision, email: 'risk-customer@example.test', days: 30, taskIds: [],
  }
  const originalShare = await check(path + '/portal-sharing', 201, 'POST', share)
  const source = await check('/usage/sources', 201, 'POST', {name:'Segment production',kind:'segment',reference:'Segment workspace and exports stream',staleDays:1})
  const credential = await check('/usage/sources/' + source.id + '/credentials', 201, 'POST', {label:'Synthetic usage relay',scope:['track']})
  const track = async (messageId, groupId, event = eventName, time = clock) => {
   const response = await app.dispatch(new Request(app.origin + '/api/buoy/usage/intake/' + source.id, {
    method: 'POST',
    headers: {authorization: 'Bearer ' + credential.secret, 'content-type':'application/json', 'x-buoy-test-time':String(clock)},
    body: JSON.stringify({type:'track', messageId, groupId, event, timestamp:new Date(time).toISOString()}),
   }))
   assert.equal(response.status, 202, 'usage intake')
   return response.json()
  }
  for (const [groupId, mappedAccount] of [['cascade',accountId],['other-group',other]]) {
   await track('claim-' + groupId, groupId, 'Workspace opened')
   const claim = {sourceId:source.id, userId:null, groupId, accountId:mappedAccount, personId:null}
   const preview = await check('/usage/mappings/preview', 200, 'POST', claim)
   await check('/usage/mappings', 201, 'POST', {...claim,fingerprint:preview.fingerprint})
  }
  await track('before-remedy', 'cascade')
  const due = '2026-10-25'
  const tasks = [
   {title:'Verify the support incident with the customer', ownerId:support.id, dueDate:due},
   {title:'Check the route export fix', ownerId:f.ownerId, dueDate:due},
   {title:'Follow up on the restored workflow', ownerId:csm.id, dueDate:due},
  ]
  const start = {sourceId:source.id, planId:plan.id, eventName, target:2, tasks}
  const accountPage = async (cookie = app.cookie) => {
   const response = await app.request(page, {cookie})
   assert.equal(response.status, 200)
   return response.text()
  }
  assert.match(await accountPage(csm.cookie), /Open a risk checklist/)
  assert.equal((await app.request('/api/buoy' + risks)).status, 401)
  await check(risks, 403, 'POST', start, support.cookie)
  await check('/accounts/' + other + '/risks', 409, 'POST', start)
  const openForm = {action:'risk-open', sourceId:source.id, planId:plan.id, eventName, target:'2'}
  tasks.forEach((task, index) => Object.assign(openForm, {
   ['riskTitle'+index]:task.title, ['riskOwner'+index]:task.ownerId, ['riskDue'+index]:task.dueDate,
  }))
  assert.equal((await form(page, openForm, csm.cookie)).status, 303)
  const read = async () => (await check(risks)).risks[0]
  const draft = await read()
  await check(risks + '/' + draft.id + '/discard', 403, 'POST', {}, support.cookie)
  await check(risks + '/' + draft.id + '/discard', 200, 'POST', {}, csm.cookie)
  assert.equal(await read(), undefined)
  assert.equal((await check('/state')).proposals.filter(proposal => proposal.payload.riskId === draft.id).length, 0)
  const reopened = await check(risks, 201, 'POST', {...start,target:undefined}, csm.cookie)
  assert.equal((await read()).target, 1, 'Omitting the recovery target uses the documented default')
  await check(risks + '/' + reopened.id + '/discard', 200, 'POST', {}, csm.cookie)
  assert.equal((await form(page, openForm, csm.cookie)).status, 303)
  const risk = await read()
  assert.equal(risk.closedAt, null)
  assert.equal(risk.usage, null)
  assert.deepEqual(risk.tasks.map(task => task.ownerId), tasks.map(task => task.ownerId))
  assert.ok(risk.tasks.every(task => !task.taskId))
  for (const staff of [app.cookie, csm.cookie]) {
   const inbox = await check('/notifications', 200, 'GET', undefined, staff)
   assert.deepEqual(inbox.items.filter(item => item.type === 'approval').map(item => item.title), ['Review risk remedy'])
  }
  await check(risks, 409, 'POST', start)
  await check('/proposals/' + risk.tasks[0].proposalId + '/approve', 409, 'POST', {})
  const approval = risks + '/' + risk.id + '/approve'
  await check(approval, 403, 'POST', {}, support.cookie)
  await check('/accounts/' + other + '/risks/' + risk.id + '/approve', 404, 'POST', {})
  for (const [personId, roleId] of [[csm.id,'csm'],[support.id,'cs-manager']]) {
   const roles = await check('/roles')
   await check('/roles/assignments', 200, 'PUT', {personId, roleId, revision:roles.revision})
  }
  await check('/accounts/' + other + '/risks', 403, 'GET', undefined, csm.cookie)
  await check('/accounts/unknown-account/risks', 403, 'GET', undefined, csm.cookie)
  assert.match(await accountPage(csm.cookie), /Approve and assign remedy/)
  const stale = (await check(risks)).revision
  await track('old-receipt-future-observation', 'cascade', eventName, clock + 30_000)
  clock += 10_000
  await f.update(accountId, {support:{observedAt:'2026-10-25', reference:'Zendesk #48213 · investigation update',openTickets:1,urgentTickets:1}})
  const reviewed = await check(risks)
  assert.equal(reviewed.risks[0].needsReview, true)
  await check(approval, 409, 'POST', {revision:stale}, csm.cookie)
  await check(approval, 409, 'POST', {revision:reviewed.revision}, csm.cookie)
  assert.equal((await read()).approvedAt, null)
  assert.match(await accountPage(csm.cookie), /Approve remedy using current evidence/)
  assert.equal((await form(page, {action:'risk-approve', id:risk.id, revision:reviewed.revision, reviewChangedEvidence:'yes'}, csm.cookie)).status, 303)
  const approved = await read()
  assert.ok(approved.approvedAt)
  assert.ok(approved.tasks.every(task => task.taskId))
  assert.deepEqual(await check(approval, 200, 'POST', {}, csm.cookie), {id:risk.id, approvedAt:approved.approvedAt})
  assert.equal((await check('/audit?action=risk.remedy-approved')).entries.length, 1)
  const proposals = (await check('/state')).proposals.filter(proposal => proposal.payload.riskId === risk.id)
  assert.equal(proposals.length, 3)
  assert.ok(proposals.every(proposal => proposal.accountRevision === reviewed.revision && proposal.snapshot.support.reference.includes('investigation update')))
  await check(risks + '/' + risk.id + '/discard', 409, 'POST', {}, csm.cookie)
  const unselectedPortal = '/portal/' + originalShare.id
  const unselected = await check(unselectedPortal, 200, 'GET', undefined, customer)
  assert.deepEqual(unselected.risks, [])
  await check(unselectedPortal + '/action', 404, 'POST', {revision:unselected.revision, action:'confirm-risk', riskId:risk.id, statement:'Unselected'}, customer)
  await check(path + '/portal-sharing', 409, 'POST', {...share,riskIds:['other-risk']})
  const linkedPlan = await f.save({id:plan.id,revision:plan.revision,objectives:[f.objectives[1]],taskIds:[approved.tasks[0].taskId]})
  const newShare = {...share, planRevision:linkedPlan.revision}
  await check(path + '/portal-sharing', 409, 'POST', {...newShare,taskIds:[approved.tasks[0].taskId]})
  const ownerPage = await accountPage()
  assert.match(ownerPage, new RegExp('name="customerRisk:' + risk.id + '"'))
  assert.doesNotMatch(ownerPage, new RegExp('name="customerTask:' + approved.tasks[0].taskId + '"'))
  assert.equal((await form(page, {action:'plan-share',planId:plan.id,planRevision:linkedPlan.revision,email:share.email,days:'30',
   ['customerRisk:'+risk.id]:'on'}, app.cookie)).status, 303)
  const shared = (await check(path + '/portal-sharing')).grants.find(grant => grant.status === 'Active')
  shared.path = '/portal/' + shared.id
  const portal = shared.path
  await check(unselectedPortal, 403, 'GET', undefined, customer)
  const receipt = await check(portal, 200, 'GET', undefined, customer)
  const confirmation = {revision:receipt.revision, action:'confirm-risk', riskId:risk.id, statement:'Drivers exported routes again this morning.'}
  await check(portal + '/action', 409, 'POST', confirmation, customer)
  for (const [index, handler] of [support.cookie, app.cookie].entries()) {
   const completion = {outcome:'Remedy step complete', evidence:'Incident follow-up evidence ' + index}
   if (index === 0) {
    await check('/tasks/' + approved.tasks[index].taskId + '/complete', 403, 'POST', completion, csm.cookie)
    await check('/tasks/' + approved.tasks[index].taskId + '/complete', 403, 'POST', completion, handler)
    assert.doesNotMatch(await accountPage(handler), /Record completion/)
    await check('/people/' + csm.id + '/manager', 200, 'PUT', {managerId:support.id})
    assert.match(await accountPage(handler), /Record completion/)
    assert.equal((await form(page, {action:'risk-complete',id:approved.tasks[index].taskId,...completion}, handler)).status, 303)
   } else await check('/tasks/' + approved.tasks[index].taskId + '/complete', 200, 'POST', completion, handler)
  }

  const solved = {observedAt:'2026-10-25', reference:'Zendesk #48213 · solved',openTickets:0,urgentTickets:0}
  await f.update(accountId, {support:solved})
  assert.equal((await read()).closedAt, null, 'Solving the ticket leaves the risk open')
  assert.match(await accountPage(), /Zendesk #48213 · solved.*0 of 2 fresh observations.*Segment workspace and exports stream/)
  await check(portal + '/action', 409, 'POST', confirmation, customer)

  clock += 60_000
  await track('unrelated-account', 'other-group')
  await track('unreviewed-account', 'unknown-group')
  await track('different-feature', 'cascade', 'Workspace opened')
  await track('future-observation', 'cascade', eventName, clock + 60_000)
  assert.equal((await read()).usage, null, 'Only reviewed, observed usage of this feature on this account counts')
  await track('restored-1', 'cascade')
  assert.equal((await track('restored-1', 'cascade')).duplicates, 1)
  assert.equal((await read()).usage.count, 1)
  await check(portal + '/action', 409, 'POST', confirmation, customer)
  await track('restored-2', 'cascade')
  const recovered = await read()
  assert.equal(recovered.usage.count, 2)
  assert.equal(recovered.usage.sourceReference, 'Segment workspace and exports stream')
  assert.equal(recovered.closedAt, null, 'Usage recovery alone leaves the risk open')
  await check(portal + '/action', 409, 'POST', confirmation, customer)
  const commercialCompletion = {
   action:'risk-complete', id:approved.tasks[2].taskId, outcome:'Customer follow-up finished', evidence:'Incident follow-up record',
  }
  assert.equal((await form(page, commercialCompletion, csm.cookie)).status, 303)
  assert.equal((await read()).closedAt, null)
  assert.match(await accountPage(), /Awaiting customer confirmation/)
  assert.match(await (await app.request(shared.path,{cookie:customer})).text(), /Confirm feature recovery/)
  await check(portal + '/action', 201, 'POST', {action:'comment', revision:receipt.revision, comment:'Thank you for the update.'}, customer)
  assert.equal((await read()).closedAt, null, 'A portal comment cannot close the risk')

  clock += 2 * 86_400_000
  app.cookie = await app.signIn('owner@example.test')
  customer = await app.signIn('risk-customer@example.test')
  assert.equal((await read()).usage, null)
  await check(portal + '/action', 409, 'POST', confirmation, customer)
  await track('fresh-1', 'cascade')
  await track('fresh-2', 'cascade')
  assert.equal((await read()).closedAt, null)
  await check(portal + '/action', 403, 'POST', confirmation)
  assert.equal((await form(shared.path, confirmation, customer)).status, 303)
  const closed = await read()
  assert.ok(closed.closedAt)
  assert.equal(closed.confirmation.statement, confirmation.statement)
  assert.equal(closed.usage.count, 2)
  assert.match(await accountPage(), /Route Exported · Resolved/)
  assert.match(await accountPage(), /Drivers exported routes again this morning/)
  const replay = await check(portal + '/action', 201, 'POST', {...confirmation, statement:'Different replay text'}, customer)
  assert.equal(replay.closedAt, closed.closedAt)
  assert.deepEqual(await read(), closed)
  assert.equal((await check('/audit?action=risk.resolved')).entries.length, 1, 'Exactly one audited closure')
  const activity = await check(path + '/activity?source=customer-portal')
  const confirmations = activity.records.filter(entry => entry.kind === 'customer-risk-confirmation')
  assert.equal(confirmations.length, 1)
  assert.equal(confirmations[0].href, page + '#risk-checklist')
  const nativeRisk = await app.db.prepare('SELECT * FROM buoy_verified_risks WHERE id=?').bind(risk.id).first()
  assert.equal(nativeRisk.confirmation_id, confirmations[0].id.slice('portal:'.length))
  const account = (await check('/state')).accounts.find(account => account.id === accountId)
  await check(path, 200, 'DELETE', {confirmation:account.name})
  await check(risks, 404)
  assert.equal(await app.db.prepare('SELECT id FROM buoy_verified_risks WHERE id=?').bind(risk.id).first(), null)
  assert.equal(await app.db.prepare('SELECT id FROM buoy_portal_events WHERE id=?').bind(nativeRisk.confirmation_id).first(), null)
 } finally {
  await app.close()
 }
}
