import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {failures, scan, submit} from './a11y-checks.mjs'
import {startWorker} from './worker.mjs'

const calculatedAt = new Date().toISOString()
const app = await startWorker({clock: Date.parse(calculatedAt)})
try {
  const request = (path, method = 'GET', body, cookie = app.cookie) =>
    app.request('/api/buoy' + path, {method, body, cookie})
  const api = async (...args) => {
    const response = await request(...args)
    assert.ok(response.ok, await response.clone().text())
    return response.json()
  }
  const on = calculatedAt.slice(0, 10)
  const old = new Date(Date.parse(on) - 90 * 86_400_000).toISOString().slice(0, 10)
  const accountId = 'synthetic-buoy-health-history'
  const accountPath = '/accounts/' + accountId
  const historyPath = accountPath + '/health/history'
  const accountPage = '/app' + accountPath
  const billing = (allocatedMinor, reference) =>
    ({allocatedMinor, reference, observedAt: on, currency: 'USD', totalMinor: 100, creditsMinor: 0, dueDate: on})
  const support = (openTickets, reference, observedAt = on) =>
    ({openTickets, reference, observedAt, urgentTickets: 0})
  const create = (id, name, invoice, queue) => api('/accounts', 'POST', {
    id, name, renewalDate: (Number(on.slice(0, 4)) + 1) + '-12-31',
    noticeDays: 30, renewalEvidence: 'Confirmed customer schedule', billing: invoice, support: queue,
  })
  const save = async (invoice, queue) => {
    const {id, name, renewalDate, noticeDays, renewalEvidence, revision} =
      (await api('/state')).accounts.find(account => account.id === accountId)
    await api(accountPath, 'PUT', {id, name, renewalDate, noticeDays, renewalEvidence, revision, billing: invoice, support: queue})
  }
  const anotherId = 'synthetic-buoy-other-history'
  await create(accountId, 'Health history customer', billing(73, 'Initial allocation'), support(27, 'Initial support queue'))
  await create(anotherId, 'Other customer', billing(10, 'Other account invoice'), support(15, 'Other account queue'))
  for (const id of [accountId, anotherId]) {
    await api('/accounts/' + id + '/sentiment', 'POST', {rating: 'green', reason: 'Customer review completed', days: 30})
  }
  assert.deepEqual((await api(historyPath)).entries, [])
  const {id: segmentId} = await api('/segments', 'POST', {
    name: 'Managed accounts', mode: 'static', rules: {match: 'all', conditions: []},
    accountIds: [accountId], tier: null, stage: null, playbook: null,
  })
  const segment = (await api('/segments')).segments.find(entry => entry.id === segmentId)
  const measure = (key, name, field, direction = 'higher') =>
    ({key, name, field, direction, min: 0, max: 100, weight: 1, missing: 'unknown'})
  const config = {
    name: 'Customer health history',
    measures: [
      measure('billing', 'Invoice allocation', 'billing.allocatedMinor'),
      measure('support', 'Open tickets', 'support.openTickets', 'lower'),
      measure('sentiment', 'CSM review', 'sentiment.score'),
    ],
    bands: {riskBelow: 60, healthyAt: 75},
    segments: [{segmentId: segment.id, weights: {billing: 1, support: 1, sentiment: 1}}],
  }
  const publish = async card => api('/scorecards/publish', 'POST', {config: card, revision: (await api('/scorecards')).revision})
  const first = await publish(config)
  // Make the retained IDs disagree with chronology deterministically. The
  // Worker still creates every calculation and assigns its persisted sequence.
  const setLatestHistoryId = id => app.db.prepare(`
    UPDATE buoy_scorecard_history SET id = ? WHERE id = (
      SELECT id FROM buoy_scorecard_history WHERE account_id = ? ORDER BY observed_seq DESC LIMIT 1
    )`).bind(id, accountId).run()
  await setLatestHistoryId('history-z-initial')
  const browser = await chromium.launch({headless: true, args: ['--use-mock-keychain', '--password-store=basic']})
  try {
    const context = await browser.newContext({viewport: {width: 390, height: 1000}, ignoreHTTPSErrors: true})
    await context.addCookies(app.cookie.split('; ').map(pair => {
      const [name, ...rest] = pair.split('=')
      return {name, value: rest.join('='), url: app.origin}
    }))
    const page = await context.newPage()
    const history = page.locator('#health-history')
    const selection = history.locator('#health-history-selection')
    const visit = () => page.goto(app.origin + accountPage + '#health-history', {waitUntil: 'networkidle'})
    const recent = () => history.locator('ol > li > a').allTextContents()
    const scores = async () => (await recent()).map(label => label.trim().split(' · ')[0])
    await visit()
    assert.deepEqual(await scores(), ['82 / 100'])
    await save(billing(31, 'Drop allocation'), support(69, 'Drop support queue', old))
    await setLatestHistoryId('history-y-drop')
    await page.reload({waitUntil: 'networkidle'})
    assert.deepEqual(await scores(), ['54 / 100', '82 / 100'])
    await save(billing(69, 'Recovery allocation'), support(32, 'Recovery support queue'))
    await setLatestHistoryId('history-x-recovery')
    await page.reload({waitUntil: 'networkidle'})
    assert.deepEqual(await scores(), ['79 / 100', '54 / 100', '82 / 100'])
    assert.deepEqual((await api(historyPath)).entries.map(entry => entry.calculatedAt), Array(3).fill(calculatedAt))
    const drop = history.getByRole('link', {name: /^54 \/ 100 · At risk/})
    await submit(page, drop)
    assert.equal(await drop.getAttribute('aria-current'), 'true')
    assert.equal(await selection.getByRole('heading', {name: '82 / 100 → 54 / 100'}).count(), 1)
    assert.ok((await selection.innerText()).includes('Scorecard version ' + first.revision + ' · ' + config.name))
    const weightEvidence = 'Weights selected by segment ' + segment.name + ' (' + segment.id + '), revision ' + segment.revision
    assert.equal(await selection.getByText(weightEvidence, {exact: false}).count(), 1)
    assert.deepEqual(await selection.locator('h4').allTextContents(), ['Invoice allocation', 'Open tickets'])
    const selectedMeasure = name => selection.getByRole('listitem').filter({has: page.getByRole('heading', {name, exact: true})})
    const billingText = await selectedMeasure('Invoice allocation').innerText()
    const supportText = await selectedMeasure('Open tickets').innerText()
    assert.match(billingText, /observed value 73[\s\S]+Initial allocation[\s\S]+observed value 31/)
    assert.ok(billingText.includes('Manual billing snapshot · current · observed ' + on + ' · reference Initial allocation'))
    assert.ok(billingText.includes('Manual billing snapshot · current · observed ' + on + ' · reference Drop allocation'))
    assert.match(supportText, /observed value 27[\s\S]+Initial support queue[\s\S]+observed value 69/)
    assert.ok(supportText.includes('Manual support snapshot · current · observed ' + on + ' · reference Initial support queue'))
    assert.ok(supportText.includes('Manual support snapshot · stale · observed ' + old + ' · reference Drop support queue'))
    assert.doesNotMatch(await selection.innerText(), /Recovery allocation|Recovery support queue|Other account/)
    await scan(page, 'Account health history drop')
    assert.deepEqual(failures, [], 'Account health history keyboard and accessibility checks')

    const later = await publish({...config, name: 'Updated customer health history', segments: []})
    await visit()
    await history.locator('ol > li > a').first().click()
    await selection.getByText('Scorecard version ' + later.revision, {exact: false}).waitFor()
    assert.ok((await selection.innerText()).includes('Previous scorecard version ' + first.revision))
    assert.match(await selection.innerText(), /Default measure weights apply[\s\S]+Previous calculation weights[\s\S]+Weights selected by segment Managed accounts/)

    const other = (await api('/accounts/' + anotherId + '/health/history')).entries[0].id
    assert.equal((await api(historyPath + '?calculation=' + other)).comparison, null)
    assert.deepEqual((await api(historyPath + '?before=' + other)).entries, [])
    assert.equal((await request(historyPath, 'GET', undefined, '')).status, 401)
    assert.equal((await request('/accounts/missing-health-account/health/history')).status, 404)
    assert.equal((await app.request('/auth/invite', {method: 'POST', cookie: app.cookie,
      body: {email: 'history-support@example.test', displayName: 'Support colleague', role: 'member'}})).status, 202)
    const member = await app.signIn('history-support@example.test')
    assert.deepEqual((await api(historyPath, 'GET', undefined, member)).entries, (await api(historyPath)).entries)
    const {operator} = await api('/state', 'GET', undefined, member)
    await api('/roles/assignments', 'PUT', {personId: operator.id, roleId: 'support', revision: (await api('/roles')).revision})
    assert.equal((await request(historyPath, 'GET', undefined, member)).status, 403)

    const dropId = (await api(historyPath)).entries.find(entry => Math.round(entry.score) === 54).id
    for (let index = 0; index < 10; index++) {
      await save(billing(80 + index, 'Later allocation ' + index), support(32, 'Recovery support queue'))
    }
    await visit()
    assert.equal((await scores()).length, 12)
    await history.getByRole('link', {name: 'Earlier calculations'}).click()
    await history.getByRole('link', {name: 'Latest calculations'}).waitFor()
    assert.deepEqual(await scores(), ['54 / 100', '82 / 100'])
    await drop.click()
    await selection.getByRole('heading', {name: '82 / 100 → 54 / 100'}).waitFor()
    await api(accountPath, 'DELETE', {confirmation: 'Health history customer'})
    assert.equal((await request(historyPath + '?calculation=' + dropId)).status, 404)
  } finally {
    await browser.close()
  }
  console.log('Account health history: 82 → 54 → 79, recorded sources and freshness, version changes, pagination and account access passed.')
} finally {
  await app.close()
}
