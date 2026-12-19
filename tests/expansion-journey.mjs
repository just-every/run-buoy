import assert from 'node:assert/strict'
import { scan } from './a11y-checks.mjs'
import { adoptionFixture } from './adoption-fixture.mjs'
import { startWorker } from './worker.mjs'

export async function expansionJourney({browser} = {}) {
 // Hourly alert measurement reads the current UTC date, not the scheduled
 // time, so the fixture's activity and seat evidence are dated a minute ago.
 const clock = Date.now() - 60000
 const app = await startWorker({clock})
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

  const timestamp = new Date(clock).toISOString(), observedAt = timestamp.slice(0, 10)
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
  await app.scheduled('0 * * * *', clock)
  assert.equal((await records()).length, 0, 'A low-utilization risk alert does not open an expansion')
  assert.ok((await notices()).some(notice => notice.adoptionRuleId === risk.id))

  const crossing = track(1)
  await sdk.track(crossing)
  await app.scheduled('0 * * * *', clock)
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
  await app.scheduled('0 * * * *', clock)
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
  const outboundBeforeEdit = app.outbound.length
  const submitted = await app.dispatch(new Request(app.origin + page, {
   method: 'POST', headers: {cookie: member, origin: app.origin},
   body: new URLSearchParams({action: 'expansion-edit', expansionId: opportunity.id, ...edit}),
  }))
  assert.equal(submitted.status, 303, await submitted.clone().text())
  const saved = await app.request(submitted.headers.get('location'), {cookie: member})
  assert.match(await saved.text(), /Qualified · \$36,000 USD expected ARR/)
  assert.equal(app.outbound.length, outboundBeforeEdit, 'Editing an estimate has no outbound effects')
  assert.equal((await app.request(apiPath, {method: 'PUT', cookie: member, body: edit})).status, 409)

  await sdk.track(crossing)
  await app.scheduled('0 * * * *', clock)
  const final = await records(member)
  assert.equal(final.length, 1)
  assert.notEqual(final[0].revision, opportunity.revision)
  assert.deepEqual(final[0], {...opportunity, originalNotice: true, revision: final[0].revision, stage: edit.stage, expectedArrMinor: edit.expectedArrMinor})
  assert.equal((await notices()).filter(notice => notice.adoptionRuleId === upsell.id).length, 1)

  if (browser) for (const width of [1440, 390]) {
   const context = await browser.newContext({viewport: {width, height: 900}, ignoreHTTPSErrors: true})
   try {
    await context.addCookies(member.split('; ').map(pair => {
     const [name, ...value] = pair.split('=')
     return {name, value: value.join('='), url: app.origin}
    }))
    const tab = await context.newPage()
    await tab.goto(app.origin + '/app/notifications')
    await tab.getByRole('link', {name: 'Open seat expansion opportunity'}).click()
    await tab.getByRole('link', {name: 'Read signal evidence'}).click()
    assert.match(await tab.locator('#expansion-signal').innerText(), /Reviewed two-seat order/)
    await tab.getByText('Edit opportunity', {exact: true}).click()
    await tab.getByLabel('Stage').selectOption('proposal')
    await tab.getByLabel(/Expected ARR/).fill('3750000')
    await tab.getByRole('button', {name: 'Save opportunity'}).click()
    assert.match(await tab.locator('#expansion-list').innerText(), /Proposal · \$37,500 USD expected ARR/)
    await scan(tab, 'RENEW-002 native expansion ' + width)
    assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The pipeline fits the viewport')
   } finally {
    await context.close()
   }
  }

  const setRole = async roleId => api('/roles/assignments', 'PUT', {
   revision: (await api('/roles')).revision, personId: ownerId, roleId,
  })
  await setRole('csm')
  const [scoped] = await records(member)
  assert.equal(scoped.id, opportunity.id)
  assert.equal(scoped.canEditStage, true)
  assert.equal(scoped.canEditArr, false)
  const scopedInbox = await app.request('/app/notifications', {cookie: member})
  assert.equal(scopedInbox.status, 200)
  assert.ok((await scopedInbox.text()).includes('href="' + page + '#expansion-record"'))
  const scopedPage = await app.request(page, {cookie: member})
  assert.equal(scopedPage.status, 200)
  assert.doesNotMatch(await scopedPage.text(), /name="expectedArrMinor"/)
  assert.equal((await app.request(apiPath, {method: 'PUT', cookie: member,
   body: {revision: scoped.revision, expectedArrMinor: 5}})).status, 403)
  const stageOnly = await app.dispatch(new Request(app.origin + page, {
   method: 'POST', headers: {cookie: member, origin: app.origin},
   body: new URLSearchParams({action: 'expansion-edit', expansionId: scoped.id, revision: scoped.revision, stage: 'lost'}),
  }))
  assert.equal(stageOnly.status, 303, await stageOnly.clone().text())
  const [updated] = await records(member)
  assert.equal(updated.stage, 'lost')
  assert.equal(updated.expectedArrMinor, scoped.expectedArrMinor)

  await api('/adoption/consumers', 'POST', {...measure, id: upsell.id, revision: upsell.revision, name: '90% seats used', op: 'gte', value: 0.9, enabled: false})
  await api('/accounts/' + account.id + '/owner', 'PUT', {ownerId: installationOwner})
  assert.deepEqual(await records(member), [], 'Reassignment removes the account from its former CSM’s pipeline')
  assert.equal((await app.request(page, {cookie: member})).status, 404)
  assert.equal((await app.request(apiPath, {method: 'PUT', cookie: member,
   body: {revision: updated.revision, stage: 'won'}})).status, 404)
  const [reassigned] = await records()
  assert.equal(reassigned.ownerId, installationOwner)
  assert.equal(reassigned.noticeId, alert.id)
  assert.equal(reassigned.expectedArrMinor, updated.expectedArrMinor)

  await setRole('support')
  assert.equal((await app.request('/api/buoy/expansions', {cookie: member})).status, 403)
  assert.equal((await app.request(apiPath, {method: 'PUT', cookie: member,
   body: {...edit, revision: updated.revision}})).status, 403)
  if (!browser) {
   const separate = await startWorker({clock})
   try {
    const response = await separate.request('/api/buoy/expansions', {cookie: separate.cookie})
    assert.equal(response.status, 200)
    assert.deepEqual((await response.json()).records, [])
    assert.equal((await separate.request(apiPath, {method: 'PUT', cookie: separate.cookie,
     body: {...edit, revision: updated.revision}})).status, 404)
   } finally {
    await separate.close()
   }
  }
  await api('/accounts/' + account.id, 'DELETE', {confirmation: account.name})
  assert.deepEqual(await records(), [], 'Account erasure removes the linked expansion')
 } finally {
  await app.close()
 }
}
