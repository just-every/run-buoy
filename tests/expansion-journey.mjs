import assert from 'node:assert/strict'
import { adoptionFixture } from './adoption-fixture.mjs'
import { startWorker } from './worker.mjs'

export async function expansionJourney() {
 const app = await startWorker()
 try {
  const {api, sdk, accounts} = await adoptionFixture(app, {count: 2, users: 2, days: 1})
  const [account, other] = accounts
  const email = 'expansion-owner@example.test'
  assert.equal((await app.request('/auth/invite', {method: 'POST', cookie: app.cookie,
   body: {email, displayName: 'CSM Avery', role: 'member'}})).status, 202)
  const member = await app.signIn(email)
  const ownerId = (await api('/state', 'GET', undefined, member)).operator.id
  const installationOwner = (await api('/state')).operator.id
  await api('/accounts/' + account.id + '/owner', 'PUT', {ownerId})
  await api('/accounts/' + other.id + '/owner', 'PUT', {ownerId: installationOwner})

  const timestamp = new Date().toISOString(), observedAt = timestamp.slice(0, 10)
  for (const {id} of accounts) {
   await api('/adoption/seats', 'PUT', {accountId: id, seats: 2, observedAt, reference: 'Reviewed two-seat order'})
  }
  const measure = {scope: 'account', metric: 'adoption.current.utilization', health: false, alert: true, enabled: true}
  const upsell = await api('/adoption/consumers', 'POST', {...measure, name: '90% seats used', op: 'gte', value: 0.9})
  const risk = await api('/adoption/consumers', 'POST', {...measure, name: 'Seat adoption risk', op: 'lte', value: 0.75})
  const records = async cookie => (await api('/expansions', 'GET', undefined, cookie)).records
  const notices = async () => (await api('/notifications', 'GET', undefined, member)).items
  const track = user => ({messageId: 'expansion-seat-' + user, userId: 'user-0-' + user, groupId: 'group-0', event: 'Report generated', timestamp})
  await sdk.track(track(0))
  await app.scheduled()
  assert.equal((await records()).length, 0, 'A low-utilization risk alert does not open an expansion')
  assert.ok((await notices()).some(notice => notice.adoptionRuleId === risk.id))

  const crossing = track(1)
  await sdk.track(crossing)
  await app.scheduled()
  const initial = await records()
  assert.equal(initial.length, 1)
  const [opportunity] = initial
  assert.equal(opportunity.accountId, account.id)
  assert.equal(opportunity.ownerId, ownerId)
  assert.equal(opportunity.stage, 'identified')
  assert.equal(opportunity.expectedArrMinor, null)
  assert.equal(opportunity.currency, 'USD')
  assert.equal(opportunity.source, 'cs-sourced')

  const [alert] = (await notices()).filter(notice => notice.adoptionRuleId === upsell.id)
  assert.equal(opportunity.noticeId, alert.id)
  assert.equal(alert.expansionId, opportunity.id)
  assert.equal(opportunity.signalEvidence, alert.body)
  assert.match(alert.body, /utilization gte 0\.9.*1 \(matches\)/)
  assert.match(alert.body, /Reviewed two-seat order/)

  assert.equal((await sdk.track(crossing)).duplicates, 1)
  await app.scheduled()
  assert.deepEqual(await records(), initial, 'Replaying the threshold alert leaves exactly one opportunity')

  const page = '/app/expansions?opportunity=' + opportunity.id
  const apiPath = '/api/buoy/expansions/' + opportunity.id
  assert.equal((await app.request('/api/buoy/expansions')).status, 401)
  assert.equal((await app.request(apiPath, {method: 'PUT', cookie: member, headers: {origin: 'https://foreign.invalid'},
   body: {revision: opportunity.revision, stage: 'qualified', expectedArrMinor: 3600000}})).status, 403)
  assert.equal((await app.request(apiPath, {method: 'PUT', cookie: member,
   body: {revision: opportunity.revision, stage: 'qualified', expectedArrMinor: -1}})).status, 400)

  const renewals = await app.request('/app/renewals', {cookie: member})
  assert.match(await renewals.text(), /href="\/app\/expansions"/)
  const inbox = await app.request('/app/notifications', {cookie: member})
  assert.ok((await inbox.text()).includes('href="' + page + '#expansion-record"'))
  const detail = await app.request(page, {cookie: member})
  assert.equal(detail.status, 200)
  const html = await detail.text()
  assert.match(html, /CS-sourced · Owner CSM Avery/)
  assert.match(html, /90% seats used/)
  assert.ok(html.includes('href="/app/notifications#notice-' + alert.id + '"'))

  const edit = {revision: opportunity.revision, stage: 'qualified', expectedArrMinor: 3600000}
  const submitted = await app.dispatch(new Request(app.origin + page, {
   method: 'POST', headers: {cookie: member, origin: app.origin},
   body: new URLSearchParams({action: 'expansion-edit', expansionId: opportunity.id, ...edit}),
  }))
  assert.equal(submitted.status, 303, await submitted.clone().text())
  const saved = await app.request(submitted.headers.get('location'), {cookie: member})
  assert.match(await saved.text(), /Qualified · \$36,000 USD expected ARR/)
  assert.equal((await app.request(apiPath, {method: 'PUT', cookie: member, body: edit})).status, 409)

  await sdk.track(crossing)
  await app.scheduled()
  const final = await records(member)
  assert.equal(final.length, 1)
  assert.notEqual(final[0].revision, opportunity.revision)
  assert.deepEqual(final[0], {...opportunity, revision: final[0].revision, stage: edit.stage, expectedArrMinor: edit.expectedArrMinor})
  assert.equal((await notices()).filter(notice => notice.adoptionRuleId === upsell.id).length, 1)

  const roleSettings = await api('/roles')
  await api('/roles/assignments', 'PUT', {revision: roleSettings.revision, personId: ownerId, roleId: 'support'})
  assert.equal((await app.request('/api/buoy/expansions', {cookie: member})).status, 403)
  assert.equal((await app.request(apiPath, {method: 'PUT', cookie: member,
   body: {...edit, revision: final[0].revision}})).status, 403)
 } finally {
  await app.close()
 }
}
