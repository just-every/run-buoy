import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from '@playwright/test'
import { importClient } from './import-door-client.mjs'
import { startWorker } from './worker.mjs'

const fixture = 'fixtures/move-in/planhat/companies.xlsx'
const planhatId = number => '65a000000000000000' + number.toString(16).padStart(6, '0')
const targetId = id => 'migration_' + createHash('sha256').update(JSON.stringify(['planhat', id])).digest('hex').slice(0, 40)
const accounts = async app => (await (await app.request('/api/buoy/state', { cookie: app.cookie })).json()).accounts
const planhatDoor = app => importClient((path, options) => app.request(path, {
  ...options, headers: { ...options.headers, 'x-buoy-import-source': 'planhat' },
}), app.cookie)

test('Planhat Company export reviews, applies and replays with installation isolation', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'buoy-planhat-'))
  t.after(() => rm(scratch, { recursive: true, force: true }))
  const prepared = join(scratch, 'planhat-review.json')
  execFileSync(process.execPath, ['src/buoy/migrate/cli.mjs', '--source', 'planhat', '--input', fixture,
    '--output', prepared, '--date-order', 'month-first'], { env: { ...process.env, TZ: 'America/Los_Angeles' } })
  const bundle = JSON.parse(await readFile(prepared, 'utf8'))
  assert.equal(bundle.originalSha256, createHash('sha256').update(await readFile(fixture)).digest('hex'))
  assert.equal(bundle.data.accounts.length, 20)
  assert.equal(bundle.data.accounts[0].Description, 'Coordinates with Finance, Legal\nand Operations.')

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
  await page.locator('#import-bundle').setInputFiles(prepared)
  const planned = page.waitForResponse(response => new URL(response.url()).pathname === '/api/operator/import/plan')
  await page.getByRole('button', { name: 'Upload and review', exact: true }).click()
  const planResponse = await planned
  assert.equal(planResponse.status(), 200, await planResponse.text())
  const plan = await planResponse.json()
  assert.equal(plan.counts.mapped, 12)
  assert.equal(plan.counts.rejected, 8)
  assert.deepEqual(plan.diagnostics.map(row => row.field).filter(Boolean).sort(),
    Array.from({ length: 12 }, () => ['Description', 'External Id', 'Phase']).flat().sort())
  const expectedRejections = [
    /row 13: Planhat Renewal has no date/,
    /row 14: Planhat Renewal has no date/,
    /row 15: Date must be a real calendar date/,
    /row 16: account.name must be nonempty text/,
    /row 17: Source ID/,
    /row 18: Duplicate source ID/,
    /row 19: Duplicate source ID/,
    /row 20: Source ID/,
  ]
  for (const reason of expectedRejections) {
    assert.ok(plan.rejected.some(row => reason.test(row.reason)), `Missing rejection matching ${reason}`)
  }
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
    [3, 'North Pier Systems', '2027-04-05'], [4, 'Cliffhouse Routing', '2027-06-30'],
    [5, 'Junebug Research', '2027-07-01'], [6, 'Rillmark Fabrication', '2027-08-31'],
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
    assert.equal(found.noticeDays, 0)
    assert.equal(found.renewalEvidence, `Planhat Company ${id}, Renewal field from Export to Excel`)
    assert.equal(found.billing, null)
    assert.equal(found.support, null)
    assert.equal(found.health.status, 'unknown')
  }
  assert.deepEqual(await accounts(other), otherBefore)

  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Reconcile native records', exact: true }).click()
  await page.getByText('Native records reconcile with this import.', { exact: true }).waitFor()
  const door = planhatDoor(app)
  const replay = await door.plan(bundle)
  assert.equal(replay.planId, plan.planId)
  await door.apply(replay)
  assert.deepEqual(await accounts(app), imported)

  const otherDoor = planhatDoor(other)
  const otherPlan = await otherDoor.plan(bundle)
  assert.notEqual(otherPlan.planId, plan.planId)
  await otherDoor.apply(otherPlan)
  await door.undo(plan)
  assert.deepEqual(await accounts(app), before)
  assert.equal((await accounts(other)).length, otherBefore.length + expected.length)
  assert.equal((await otherDoor.json('reconcile', { planId: otherPlan.planId })).ok, true)
})
