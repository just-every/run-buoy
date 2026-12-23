import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { columns, planhatLists } from '../fixtures/move-in/planhat/lists.mjs'
import { pairedWorker } from './cohort-journey.mjs'
import { importClient } from './import-door-client.mjs'
import { code, rpc } from './retention-fixture.mjs'

const today = new Date().toISOString().slice(0, 10)
const plus = days => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10)
const mail = email => createHash('sha256').update('mail-address:' + email).digest('hex')

test('IMPORT-001 AGENT-001 a company leaves Planhat with its people, notes, open work and no-mail requests', async t => {
  const app = await pairedWorker({ clock: Date.now })
  t.after(() => app.close())
  const lists = planhatLists(plus)
  const call = async (name, args) => rpc(app, await app.signed('import.plan import.read account.inspect'), 'tools/call', { name: 'buoy.' + name, arguments: args })
  const done = answer => { assert.equal(code(answer), undefined, JSON.stringify(answer.result?.content ?? answer.error)); return answer.result.structuredContent }
  const said = answer => JSON.parse(answer.result.content[0].text).message
  const plan = (data, extra = {}) => call('import.plan', { source: 'planhat', format: 'json', export: JSON.stringify(data), columns, timeZone: 'Europe/Amsterdam', idempotency_key: randomUUID(), ...extra })

  // Nobody can tell who asked for no mail until the company names its own field.
  const { mailOptOut: _named, ...unnamed } = columns
  assert.match(said(await plan(lists, { columns: unnamed })), /mailOptOut/)
  assert.match(said(await plan(lists, { columns: { ...columns, mailOptOut: 'custom.No newsleters' } })), /No End User has the field/)

  const waiting = done(await plan(lists))
  assert.equal(waiting.customers.new, 3)
  assert.deepEqual(waiting.rejected.records.map(row => row.reason.split(':')[0]), ['Drift Hotels', 'Ember Foods', 'Birch Dental'])
  assert.match(waiting.rejected.records[0].reason, /no end date/)
  const carried = Object.fromEntries(waiting.carried.map(row => [row.collection, row]))
  assert.deepEqual(['endusers', 'licenses', 'conversations', 'tasks', 'workflows'].map(name => [carried[name].count, carried[name].brought]), [[4, 3], [6, 3], [3, 1], [2, 1], [1, 1]])
  assert.ok(waiting.notCarried.some(row => row.field === 'churn'))
  assert.equal(waiting.ownersNotHere, 3)

  const owner = importClient((path, options) => app.request(path, { ...options, headers: { ...options?.headers, 'x-buoy-import-source': 'planhat' } }), app.cookie)
  const review = await owner.planUpload(new URL(waiting.reviewUrl).searchParams.get('upload'))
  assert.equal(review.fingerprint, waiting.fingerprint)
  await owner.apply(review)

  const moved = done(await call('import.read', { source: 'planhat' })), byName = new Map(moved.accounts.map(row => [row.name, row]))
  assert.equal(moved.applied.unchangedSinceImport, true)
  assert.deepEqual([moved.totals.accounts, moved.totals.contacts, moved.totals.askedForNoMail, moved.totals.openWork, moved.totals.notes], [3, 3, 1, 1, 1])
  // toDate is the first day of the next term, unless Planhat says it is covered.
  assert.deepEqual(['Alder Couriers', 'Birch Dental', 'Cobalt Rail'].map(name => { const row = byName.get(name); return [row.renewalDate, row.noticeDays, row.contract.amount, row.contract.currency] }),
    [[plus(39), 30, '7800', 'EUR'], [plus(60), null, '7200', 'USD'], [plus(39), null, null, null]])
  const { moveIn, renewalEvidence } = done(await call('account.inspect', { accountId: byName.get('Alder Couriers').id }))
  assert.match(renewalEvidence, /Desk, EUR 7200 a year.*, renews by itself; .*Chat, EUR 600 a year.*, does not renew by itself/)
  assert.deepEqual([moveIn.notes[0].text, moveIn.notes[0].on], ['Tom Reyes: Phone only: Maja wants calls & no mail.', plus(-19)])
  assert.deepEqual([moveIn.openWork[0].dueDate, moveIn.openWork[0].assigneeEmail, moveIn.healthScore], [plus(5), 'ines@tidewright.example.com', '8'])
  assert.deepEqual(moveIn.contacts.map(row => row.mail), ['stopped', 'not-stopped'])
  // Both mailboxes stay stopped, and so does the person whose company did not arrive.
  const kept = new Set((await app.db.prepare('SELECT address_hash FROM buoy_mail_optouts').all()).results.map(row => row.address_hash))
  for (const email of ['maja.sorel@example.com', 'maja@second.example.com', 'lost.person@example.com']) assert.ok(kept.has(mail(email)), email)
  assert.ok(!kept.has(mail('ivo.dahl@example.com')))

  // The next export updates the same customers.
  lists.companies[2].name = 'Cobalt Railways'
  const later = done(await plan(lists))
  assert.deepEqual([later.updatesEarlierImport, later.customers.new, later.customers.changed, later.customers.unchanged], [true, 0, 1, 2])
})
