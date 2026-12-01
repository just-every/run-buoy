import assert from 'node:assert/strict'
import test from 'node:test'
import {playFixture} from './play-fixture.mjs'

test('EMAIL-002 local survey invitations honor opt-out after the 90-day cooldown', async () => {
 const day = 86400000
 let instant = Date.now()
 const {app, api, create} = await playFixture({
  clock: () => instant,
  bindings: origin => ({
   AUTH_LOCAL: 'true', MAIL_PROVIDER: 'development',
   AUTH_ORIGIN: 'http://127.0.0.1:8787', RER_DEV_ORIGIN: origin,
  }),
 })
 try {
  const account = await create('survey-customer'), otherAccount = await create('other-survey-customer')
  const path = '/accounts/' + account + '/survey-invitations'
  const otherPath = '/accounts/' + otherAccount + '/survey-invitations'
  const staffPage = '/app/accounts/' + account
  const contact = (name, accountId = account) => api('/customer-people', 'POST', {
   kind: 'contact', name, accountIds: [accountId], source: 'Customer survey contact directory',
  })
  const optedOut = await contact('Avery Optout')
  const eligible = await contact('Morgan Eligible')
  const other = await contact('Avery Duplicate', otherAccount)
  const surveyUrl = 'https://example.test/relationship-survey'
  const body = (person, email, surveyName) => ({personId: person.id, email, surveyName, surveyUrl})
  const avery = body(optedOut, 'avery@example.test', 'First relationship survey')
  const morgan = body(eligible, 'morgan@example.test', 'First relationship survey')
  const invite = (data, route = path) => api(route, 'POST', data)
  const outbox = async () => (await app.db.prepare('SELECT message FROM rer_mail_development_outbox ORDER BY sequence').all())
   .results.map(row => JSON.parse(row.message))
  const post = (route, form, {cookie, origin = app.origin} = {}) => app.dispatch(new Request(app.origin + route, {
   method: 'POST', headers: {origin, 'x-buoy-test-time': String(instant), ...(cookie ? {cookie} : {})}, body: form,
  }))

  assert.equal((await app.request('/api/buoy' + path, {method: 'POST', body: avery})).status, 401)
  assert.equal((await app.request('/api/buoy' + path, {method: 'POST', cookie: app.cookie, body: body(other, avery.email, 'Wrong account')})).status, 409)
  assert.match(await (await app.request(staffPage, {cookie: app.cookie})).text(), /Queue local invitation/)
  const form = new URLSearchParams({
   action: 'survey-invite', surveyPersonId: optedOut.id, surveyEmail: avery.email, surveyName: avery.surveyName, surveyUrl,
  })
  const queued = await post(staffPage, form, {cookie: app.cookie})
  assert.equal(queued.status, 303)
  assert.ok(queued.headers.get('location')?.endsWith('#survey-invitations'))
  const [first] = (await api(path)).invitations
  assert.equal(first.status, 'captured')
  const previewPath = '/api/buoy' + path + '/' + first.id
  assert.equal((await app.request(previewPath)).status, 401)
  assert.equal((await app.request('/api/buoy' + otherPath + '/' + first.id, {cookie: app.cookie})).status, 404)
  const preview = await app.request(previewPath, {cookie: app.cookie})
  assert.equal(preview.status, 200)
  const html = await preview.text()
  assert.ok(html.includes(surveyUrl) && html.includes('Unsubscribe from survey invitations'))
  const [email] = await outbox()
  assert.deepEqual(email.to, [avery.email])
  const link = new URL(email.headers['List-Unsubscribe'].slice(1, -1))
  assert.ok(link.origin === app.origin && html.includes(link.href) && email.text.includes(link.href))
  assert.equal(email.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
  assert.equal(await (await app.request(link.pathname)).text().then(page => page.includes('value="One-Click"')), true)
  assert.equal((await post(link.pathname, new URLSearchParams({'List-Unsubscribe': 'invalid'}))).status, 400)
  assert.equal((await invite(avery)).status, 'cooldown', 'A link visit and an invalid form preserve consent')

  const concurrent = await Promise.all([invite(morgan), invite(morgan)])
  assert.deepEqual(concurrent.map(attempt => attempt.status).sort(), ['captured', 'cooldown'])
  const initialMessages = await outbox()
  assert.deepEqual(initialMessages.map(message => message.to[0]), [avery.email, morgan.email])
  const apiLink = new URL(initialMessages[1].headers['List-Unsubscribe'].slice(1, -1))
  assert.equal(apiLink.origin, app.origin, 'API invitations use the running dev origin')
  assert.equal((await app.request(apiLink.pathname)).status, 200)
  const oneClick = new URLSearchParams({'List-Unsubscribe': 'One-Click'})
  const optedOutResponse = await post(link.pathname, oneClick, {origin: 'https://mail.example.test'})
  assert.equal(optedOutResponse.status, 200)
  assert.match(await optedOutResponse.text(), /You’re unsubscribed/)
  const replay = new FormData()
  replay.set('List-Unsubscribe', 'One-Click')
  assert.equal((await post(link.pathname, replay)).status, 200)
  assert.equal((await post('/api/surveys/unsubscribe/' + crypto.randomUUID(), oneClick)).status, 404)
  assert.equal((await invite(avery)).status, 'opted-out', 'Suppression takes precedence over cooldown')

  instant += 91 * day
  // Keep the fixture's staff session usable across the simulated time jump.
  await app.db.prepare("UPDATE oa_sessions SET expires_at=? WHERE kind='native' AND revoked_at IS NULL").bind(instant + day).run()
  const laterSurvey = 'Follow-up relationship survey'
  assert.equal((await invite({...avery, email: ' AVery@EXAMPLE.TEST ', surveyName: laterSurvey})).status, 'opted-out')
  assert.equal((await invite(body(optedOut, 'avery-new@example.test', laterSurvey))).status, 'opted-out')
  assert.equal((await invite(body(other, avery.email, laterSurvey), otherPath)).status, 'opted-out')
  const beforeEligible = await outbox()
  assert.equal(beforeEligible.length, 2, 'The skipped attempts never insert outbox rows')
  assert.equal((await invite({...morgan, surveyName: laterSurvey})).status, 'captured')
  assert.deepEqual((await outbox()).map(message => message.to[0]), [morgan.email], 'Only the eligible recipient gets a new invitation')
  const page = await (await app.request(staffPage, {cookie: app.cookie})).text()
  assert.match(page, /Follow-up relationship survey · Avery Optout<\/h3>\s*<p>Skipped · Recipient opted out/)
  assert.match(page, /Follow-up relationship survey · Morgan Eligible<\/h3>\s*<p>Captured in local outbox/)
  assert.doesNotMatch(page, /Avery Duplicate/)
  assert.equal(app.outbound.length, 0, 'Capturing local invitations never calls an external provider')
 } finally {
  await app.close()
 }
})
