import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { chromium } from '@playwright/test'
import { unzipSync, zipSync } from 'fflate'
import { importChunks, importClient } from './import-door-client.mjs'
import { startWorker } from './worker.mjs'

const fixture = 'fixtures/move-in/planhat/companies.xlsx'
const planhatId = number => '65a000000000000000' + number.toString(16).padStart(6, '0')
const targetId = id => 'migration_' + createHash('sha256').update(JSON.stringify(['planhat', id])).digest('hex').slice(0, 40)
const accounts = async app => (await (await app.request('/api/buoy/state', { cookie: app.cookie })).json()).accounts
const planhatDoor = app => importClient((path, options) => app.request(path, {
  ...options, headers: { ...options.headers, 'x-buoy-import-source': 'planhat' },
}), app.cookie)

async function planWorkbook(door, workbook, catchup = false) {
  const chunks = importChunks(workbook, undefined, 'companies.xlsx')
  for (const chunk of chunks) await door.json('uploads', chunk)
  return door.send('plan', { uploadId: chunks[0].uploadId, catchup })
}

function editPart(workbook, name, edit) {
  const parts = unzipSync(workbook)
  parts[name] = Buffer.from(edit(Buffer.from(parts[name]).toString('utf8')))
  return Buffer.from(zipSync(parts))
}

test('Planhat Company workbook reviews, preserves exact bytes and replays in isolated installations', async t => {
  const workbook = await readFile(fixture)
  const digest = createHash('sha256').update(workbook).digest('hex')

  const app = await startWorker()
  t.after(() => app.close())
  const other = await startWorker()
  t.after(() => other.close())
  const before = await accounts(app)
  const otherBefore = await accounts(other)
  const browser = await chromium.launch({
    headless: true, executablePath: process.env.BUOY_CHROMIUM_PATH,
    args: ['--no-sandbox', '--use-mock-keychain', '--password-store=basic'],
  })
  t.after(() => browser.close())
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  await context.addCookies(app.cookie.split('; ').map(pair => {
    const [name, ...value] = pair.split('=')
    return { name, value: value.join('='), url: app.origin }
  }))
  const page = await context.newPage()
  await page.goto(app.origin + '/app/imports', { waitUntil: 'networkidle' })
  await page.locator('#import-bundle').setInputFiles(fixture)
  const planned = page.waitForResponse(response => new URL(response.url()).pathname === '/api/operator/import/plan')
  await page.getByRole('button', { name: 'Upload and review', exact: true }).click()
  const planResponse = await planned
  assert.equal(planResponse.status(), 200, await planResponse.text())
  const plan = await planResponse.json()
  assert.equal(plan.bundleSha256, digest)
  assert.equal(plan.counts.mapped, 11)
  assert.equal(plan.counts.rejected, 9)
  assert.deepEqual(plan.diagnostics.map(row => row.field).filter(Boolean).sort(),
    Array.from({ length: 11 }, () => ['Description', 'External Id', 'Phase']).flat().sort())
  const expectedRejections = [
    /row 4: Rewrite slash-date text as YYYY-MM-DD/,
    /row 13: Planhat Renewal has no date/,
    /row 14: Planhat Renewal has no date/,
    /row 15: account\.renewalDate must be a real date/,
    /row 16: account.name must be nonempty text/,
    /row 17: Source ID/,
    /row 18: Duplicate source ID/,
    /row 19: Duplicate source ID/,
    /row 20: Source ID/,
  ]
  for (const reason of expectedRejections) {
    assert.ok(plan.rejected.some(row => reason.test(row.reason)), `Missing rejection matching ${reason}`)
  }
  await page.locator('#import-rejections').getByText(/row 4: Rewrite slash-date text/).waitFor()
  await page.locator('#import-diagnostics').getByText(/Description/).first().waitFor()
  // The owner approves customers they recognise, not record numbers.
  await page.locator('#import-differences').getByText(/^Sortline, "North America" · last day 2027-04-05/).waitFor()
  const door = planhatDoor(app)
  assert.equal((await door.send('apply', { planId: plan.planId, reviewedFingerprint: '0'.repeat(64) })).status, 403)
  assert.equal((await door.send('apply', { planId: plan.planId, reviewedFingerprint: plan.fingerprint }, { headers: { origin: other.origin } })).status, 403)
  assert.deepEqual(await accounts(app), before)
  assert.equal((await planhatDoor(other).send('status', { planId: plan.planId })).status, 404)
  assert.equal((await planhatDoor(app).send('apply', {
    planId: plan.planId, reviewedFingerprint: plan.fingerprint,
  }, { cookie: other.cookie })).status, 401)

  await page.locator('#import-confirmed').check()
  await page.getByRole('button', { name: 'Apply reviewed import', exact: true }).click()
  await page.getByRole('heading', { name: 'Import completed', exact: true }).waitFor()
  await page.getByRole('heading', { name: 'Completed · Planhat', exact: true }).waitFor()
  const imported = await accounts(app)
  const expected = [
    [1, 'Sortline, "North America"', '2027-04-05'], [2, 'Café Méridien 東京', '2027-05-21'],
    [4, 'Cliffhouse Routing', '2027-06-30'], [5, 'Junebug Research', '2027-07-01'],
    [6, 'Rillmark Fabrication', '2027-08-31'],
    [7, 'Openfield Logistics', '2027-09-30'], [8, 'North Pier Systems', '2027-10-15'],
    [9, 'Gambrel Notes', '2027-11-19'], [10, 'Ternview Hosting', '2027-12-31'],
    [11, 'Birchkiln Studio', '2028-02-29'], [18, 'Silver Oar', '2028-03-31'],
  ]
  assert.equal(imported.length, before.length + expected.length)
  for (const [number, name, renewalDate] of expected) {
    const id = planhatId(number)
    const found = imported.find(row => row.id === targetId(id))
    assert.ok(found, `Missing Planhat Company ${number}`)
    assert.equal(found.name, name)
    assert.equal(found.renewalDate, renewalDate)
    assert.equal(found.noticeDays, null)
    assert.equal(found.noticeDate, null)
    assert.equal(found.renewalEvidence, `Planhat Company ${id}, Renewal field from Export to Excel`)
    assert.equal(found.billing, null)
    assert.equal(found.support, null)
    assert.equal(found.health.status, 'unknown')
  }
  const runway = await (await app.request('/app', { cookie: app.cookie })).text()
  assert.match(runway, /Sortline[^]*?Notice period not confirmed; the deadline may be earlier than the renewal date/)
  assert.deepEqual(await accounts(other), otherBefore)
  const { results: originals } = await app.db.prepare(`SELECT c.bytes FROM ik_d1_original_chunks c
    JOIN ik_door_plans p ON c.job_id=p.job_id WHERE p.id=? ORDER BY c.ordinal`).bind(plan.planId).all()
  assert.deepEqual(Buffer.from(originals.map(chunk => chunk.bytes).join(''), 'base64'), workbook)

  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Reconcile native records', exact: true }).click()
  await page.getByText('Native records reconcile with this import.', { exact: true }).waitFor()
  const replayResponse = await planWorkbook(door, workbook)
  assert.equal(replayResponse.status, 200)
  const replay = await replayResponse.json()
  assert.equal(replay.planId, plan.planId)
  await door.apply(replay)
  assert.deepEqual(await accounts(app), imported)

  const otherDoor = planhatDoor(other)
  const otherResponse = await planWorkbook(otherDoor, workbook)
  assert.equal(otherResponse.status, 200)
  const otherPlan = await otherResponse.json()
  assert.notEqual(otherPlan.planId, plan.planId)
  await otherDoor.apply(otherPlan)
  await page.getByRole('button', { name: 'Undo import', exact: true }).click()
  await page.getByRole('heading', { name: 'Import undone', exact: true }).waitFor()
  assert.deepEqual(await accounts(app), before)
  assert.equal((await accounts(other)).length, otherBefore.length + expected.length)
  assert.equal((await otherDoor.json('reconcile', { planId: otherPlan.planId })).ok, true)

  const corrected = editPart(workbook, 'xl/sharedStrings.xml', xml => xml.replace('4/5/2027', '2027-04-05'))
  const catchupResponse = await planWorkbook(otherDoor, corrected, true)
  assert.equal(catchupResponse.status, 200)
  const catchup = await catchupResponse.json()
  assert.equal(catchup.summary.created, 1)
  await otherDoor.apply(catchup)
  const correctedId = targetId(planhatId(3))
  const correctedAccount = (await accounts(other)).find(account => account.id === correctedId)
  assert.equal(correctedAccount.renewalDate, '2027-04-05')
  const erased = await other.request('/api/buoy/accounts/' + correctedId, {
    method: 'DELETE', cookie: other.cookie, body: { confirmation: correctedAccount.name },
  })
  assert.equal(erased.status, 200)
  assert.equal((await otherDoor.send('reconcile', { planId: otherPlan.planId })).status, 410,
    'Erasure withdraws the earlier workbook that contained the rejected row')
  const invalidReplay = editPart(workbook, 'xl/sharedStrings.xml', xml => xml.replace('North Pier Systems', 'North Pier Systems updated'))
  const replayAfterErasure = await planWorkbook(otherDoor, invalidReplay)
  assert.equal(replayAfterErasure.status, 409)
  assert.equal((await replayAfterErasure.json()).error, 'source_erased')
  assert.deepEqual(await accounts(app), before)
})

test('Planhat refuses credential-bearing worksheets and bounds sparse sheet coordinates', async t => {
  const workbook = await readFile(fixture)
  const app = await startWorker()
  t.after(() => app.close())
  const before = await accounts(app)
  const door = planhatDoor(app)
  const former = await (await planWorkbook(door, editPart(workbook, 'xl/sharedStrings.xml', xml =>
    xml.replace('<t>Phase</t>', '<t>Status</t>').replace('<t>Live</t>', '<t>Lost</t>')))).json()
  assert.ok(former.rejected.some(row => /row 2: Planhat calls this company lost/.test(row.reason)), 'A lost customer never arrives as a live one: ' + JSON.stringify(former))
  assert.ok(former.counts.mapped < 11)
  await app.db.prepare('DELETE FROM ik_door_chunks').run()
  const credentialColumn = editPart(workbook, 'xl/sharedStrings.xml', xml => xml.replace('Description', 'API Token'))
  const refused = await planWorkbook(door, credentialColumn)
  assert.equal(refused.status, 422)
  assert.equal((await refused.json()).error, 'source_credential')
  assert.equal((await app.db.prepare('SELECT COUNT(*) AS count FROM ik_door_chunks').first()).count, 0)
  const sparseSheet = editPart(workbook, 'xl/worksheets/sheet1.xml', xml => xml.replace('r="A21"', 'r="XFD1048576"'))
  const invalid = await planWorkbook(door, sparseSheet)
  assert.equal(invalid.status, 422)
  assert.equal((await invalid.json()).error, 'source_raw_reader_failed')
  assert.equal((await app.db.prepare('SELECT COUNT(*) AS count FROM ik_door_chunks').first()).count, 0)
  assert.deepEqual(await accounts(app), before)
})
