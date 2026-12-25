import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { columns, planhatLists } from '../fixtures/move-in/planhat/lists.mjs'
import { csvRows } from '../src/buoy/migrate/csv.ts'
import { pairedWorker } from './cohort-journey.mjs'
import { importClient } from './import-door-client.mjs'
import { playConfig } from './play-fixture.mjs'
import { code, rpc } from './retention-fixture.mjs'

const today = new Date().toISOString().slice(0, 10)
const plus = days => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10)
const mail = email => createHash('sha256').update('mail-address:' + email).digest('hex')

test('IMPORT-001 AGENT-001 a company leaves Planhat with its people, notes, open work and requests for no mail or no surveys', async t => {
  const app = await pairedWorker({ clock: Date.now, secure: false, mailSink: true, bindings: () => ({ MAIL_PROVIDER: 'development' }) })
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
  assert.equal(carried.endusers.askedForNoSurveys, 2)
  assert.doesNotMatch(JSON.stringify(waiting), /not carried/)
  assert.ok(waiting.notCarried.some(row => row.field === 'churn'))
  assert.equal(waiting.ownersNotHere, 3)
  // Buoy follows one notice day. Another one, and a text that was cut, are named to the agent and the owner.
  const chat = `Notice day not followed here: ${plus(19)}, 180 days before ${plus(199)}, for Chat, which Planhat does not mark as renewing by itself`
  assert.deepEqual(waiting.notFollowed, { count: 1, records: [{ record: lists.companies[0]._id, name: 'Alder Couriers', reasons: [chat, `Task of ${plus(5)} cut after 2000 characters`] }] })

  const owner = importClient((path, options) => app.request(path, { ...options, headers: { ...options?.headers, 'x-buoy-import-source': 'planhat' } }), app.cookie)
  const review = await owner.planUpload(new URL(waiting.reviewUrl).searchParams.get('upload'))
  assert.equal(review.fingerprint, waiting.fingerprint)
  assert.ok(Object.values(review.sourceReview.customers).some(text => / · asked for no mail: Maja Sorel · asked for no surveys: Ivo Dahl · /.test(text)))
  assert.ok(Object.values(review.sourceReview.customers).some(text => text.includes(`30 days notice · ${chat} · Task of ${plus(5)} cut`)))
  await owner.apply(review)

  const moved = done(await call('import.read', { source: 'planhat' })), byName = new Map(moved.accounts.map(row => [row.name, row]))
  assert.equal(moved.applied.unchangedSinceImport, true)
  assert.deepEqual([moved.totals.accounts, moved.totals.contacts, moved.totals.askedForNoMail, moved.totals.openWork, moved.totals.notes], [3, 3, 1, 1, 1])
  // toDate is the first day of the next term, unless Planhat says it is covered.
  assert.deepEqual(['Alder Couriers', 'Birch Dental', 'Cobalt Rail'].map(name => { const row = byName.get(name); return [row.renewalDate, row.noticeDays, row.contract.amount, row.contract.currency] }),
    [[plus(39), 30, '7800', 'EUR'], [plus(60), null, '7200', 'USD'], [plus(39), null, null, null]])
  const { moveIn, renewalEvidence } = done(await call('account.inspect', { accountId: byName.get('Alder Couriers').id }))
  assert.ok(renewalEvidence.startsWith(chat + '. Planhat licences: '))
  assert.match(renewalEvidence, /Desk, EUR 7200 a year.*, renews by itself; .*Chat, EUR 600 a year.*, does not renew by itself/)
  assert.deepEqual([moveIn.notes[0].text, moveIn.notes[0].on], ['Tom Reyes: Phone only: Maja wants calls & no mail.', plus(-19)])
  assert.deepEqual([moveIn.openWork[0].dueDate, moveIn.openWork[0].assigneeEmail, moveIn.healthScore], [plus(5), 'ines@tidewright.example.com', '8'])
  assert.deepEqual(moveIn.contacts.map(row => [row.mail, row.surveys]), [['stopped', undefined], ['not-stopped', 'stopped']])
  // Both mailboxes stay stopped, and so does the person whose company did not arrive.
  const kept = new Set((await app.db.prepare('SELECT address_hash FROM buoy_mail_optouts').all()).results.map(row => row.address_hash))
  for (const email of ['maja.sorel@example.com', 'maja@second.example.com', 'lost.person@example.com']) assert.ok(kept.has(mail(email)), email)
  assert.ok(!kept.has(mail('ivo.dahl@example.com')))

  // A request for no surveys stands apart from mail: no survey by address or by name, also for a person whose company did not arrive.
  assert.equal(moved.totals.askedForNoSurveys, 1)
  const alder = byName.get('Alder Couriers').id, { operator } = await app.api('/state')
  const { id: playbookId } = await app.api('/playbooks', 'POST', { config: playConfig(operator.id) })
  const invite = async (name, email) => {
    const { id: personId } = await app.api('/customer-people', 'POST', { kind: 'contact', name, accountIds: [alder], source: 'Phone call' })
    const answer = await app.request('/api/buoy/accounts/' + alder + '/nps-invitations', { method: 'POST', cookie: app.cookie, body: { personId, email, playbookId } })
    return [answer.status, (await answer.json()).error]
  }
  const refused = [409, 'This person asked for no surveys in the product used before Buoy. Nothing was sent.']
  assert.deepEqual(await invite('I. Dahl', 'Ivo.Dahl@example.com'), refused)
  assert.deepEqual(await invite('Ivo Dahl', 'ivo@home.example.com'), refused)
  assert.match((await invite('Maja Sorel', 'maja.sorel@example.com'))[1], /asked for no more messages/)
  assert.equal((await invite('Rosa Novak', 'rosa.novak@example.com'))[0], 201)
  const wishes = new Set((await app.db.prepare('SELECT key FROM buoy_survey_stops').all()).results.map(row => row.key))
  assert.ok(wishes.has(mail('lost.person@example.com')) && !wishes.has(mail('maja.sorel@example.com')))
  // Staff read it on the account, and it leaves again with the people file.
  assert.match(await (await app.request('/app/accounts/' + alder, { cookie: app.cookie })).text(), /Ivo Dahl · ivo\.dahl@example\.com · <strong>Asked for no surveys<\/strong>/)
  const [header, ...people] = csvRows(await (await app.request('/api/buoy/company-files/people.csv', { cookie: app.cookie })).text())
  const wish = name => { const row = people.findLast(row => row[2] === name); return ['Asked for no mail', 'Asked for no surveys'].map(column => row[header.indexOf(column)]) }
  assert.deepEqual([wish('Maja Sorel'), wish('Ivo Dahl')], [['yes', 'no'], ['no', 'yes']])

  // Going back: the colleague Planhat named, and the workflow that was running there, are in the files.
  const file = async name => { const [names, ...rows] = csvRows(await (await app.request('/api/buoy/company-files/' + name + '.csv', { cookie: app.cookie })).text()); return rows.map(row => Object.fromEntries(names.map((column, index) => [column, row[index]]))) }
  assert.deepEqual((await file('customers')).filter(row => row.Customer === 'Alder Couriers').map(row => [row.Owner, row['Owner email']]), [['Ines Holt', 'ines@tidewright.example.com']])
  assert.deepEqual((await file('work')).filter(row => row.Task.startsWith('Renewal 60 days')).map(row => [row.Customer, row.State, row.Evidence]), [['Alder Couriers', 'open, playbook from planhat', 'Started on ' + plus(-20)]])

  // An erasure finds the name in a workflow's title too.
  const ivo = (await app.api('/customer-people')).records.find(row => row.name === 'Ivo Dahl')
  const { matches } = await app.api('/customer-people/' + ivo.id + '/privacy/preview', 'POST', { revision: ivo.revision, emails: [] })
  assert.ok(matches.some(row => row.path === 'moveIn.playbooks.0.name'), JSON.stringify(matches))

  // The next export updates the same customers.
  lists.companies[2].name = 'Cobalt Railways'
  const later = done(await plan(lists))
  assert.deepEqual([later.updatesEarlierImport, later.customers.new, later.customers.changed, later.customers.unchanged], [true, 0, 1, 2])

  // Of licences that end on one day, the earlier notice day is followed and another one is named. A licence with that same day is followed too.
  const licence = (number, product, noticePeriod) => ({ ...lists.licenses[0], _id: '65b0000000000000000000' + number, companyId: lists.companies[2]._id, product, noticePeriod })
  lists.licenses.push(licence('90', 'Desk', 30), licence('91', 'Vault', 90), licence('92', 'Lift', 90))
  const both = done(await plan(lists, { replacePlanId: later.planId })), reviewed = await owner.planUpload(new URL(both.reviewUrl).searchParams.get('upload'))
  assert.deepEqual(both.notFollowed.records.find(row => row.name === 'Cobalt Railways').reasons, [`Notice day not followed here: ${plus(9)}, 30 days before ${plus(39)}, for Desk`])
  assert.ok(Object.values(reviewed.sourceReview.customers).some(text => text.startsWith(`Cobalt Railways · last day ${plus(39)} · 90 days notice · `)))
})
