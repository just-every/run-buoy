import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { chromium } from '@playwright/test'
import { importClient } from './import-door-client.mjs'
import { csvRows } from '../src/buoy/migrate/csv.ts'
import { startWorker } from './worker.mjs'
import { test } from 'node:test'

const directory = new URL('../fixtures/move-in/gainsight/', import.meta.url)
const datasets = {
  Company: 'Company', Person: 'Person', 'Company Person': 'CompanyPerson',
  'Activity Timeline': 'ActivityTimeline', User: 'User', 'Call To Action': 'CallToAction', 'Cockpit Template': 'CockpitTemplate',
}
const counts = {
  Company: [504, 500, 4], Person: [203, 201, 2], 'Company Person': [207, 204, 3],
  'Activity Timeline': [504, 502, 2], User: [24, 0, 24], 'Call To Action': [12, 0, 12], 'Cockpit Template': [3, 0, 3],
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const target = (gsid, person = false) => 'migration_' + sha256(JSON.stringify(['gainsight', (person ? 'gainsight-person:' : '') + gsid])).slice(0, 40)

async function fixture() {
  const tables = [], originals = new Map()
  for (const [entity, file] of Object.entries(datasets).sort(([a],[b]) => a.localeCompare(b, 'en'))) {
    const csv = await readFile(new URL(file + '.csv', directory), 'utf8')
    tables.push({entity, csv, sha256: sha256(csv)})
    const [header, ...rows] = csvRows(csv)
    originals.set(entity, rows.map(row => Object.fromEntries(header.map((field, i) => [field, row[i]]))))
    assert.equal(rows.length, counts[entity][0])
  }
  return {originals, bytes: Buffer.from(JSON.stringify({format:'buoy-gainsight-csv-v1',tables}))}
}

async function json(context, origin, path) {
  const response = await context.request.get(origin + path)
  assert.equal(response.status(), 200, path)
  return response.json()
}

async function uploadAndReview(page, bytes) {
  await page.getByLabel('Account import file',{exact:true}).setInputFiles({name:'gainsight-tideglass.json',mimeType:'application/json',buffer:bytes})
  const review = page.waitForResponse(r => r.url().endsWith('/api/operator/import/plan'), {timeout:120000})
  await page.getByRole('button',{name:'Upload and review',exact:true}).click()
  const response = await review
  assert.equal(response.status(), 200, await response.text())
  await page.locator('#import-review').waitFor({state:'visible'})
  return response.json()
}

async function applyAndReconcile(page) {
  await page.getByRole('checkbox',{name:'I reviewed this plan and approve the changes for this fingerprint.'}).check()
  await page.getByRole('button',{name:'Apply reviewed import',exact:true}).click()
  await page.getByRole('heading',{name:'Import completed',exact:true}).waitFor({timeout:240000})
  const reconcile = page.waitForResponse(r => r.url().endsWith('/api/operator/import/reconcile'),{timeout:120000})
  await page.getByRole('button',{name:'Reconcile native records',exact:true}).click()
  const response = await reconcile
  assert.equal(response.status(), 200, await response.text())
  const receipt = await response.json()
  assert.equal(receipt.ok,true)
  await page.getByText('Native records reconcile with this import.',{exact:true}).waitFor()
  return receipt
}

async function journey(browser, origin, ownerSession, { log = false, undo = false, customerSession } = {}) {
  const {originals, bytes} = await fixture()
  const context = await browser.newContext({ignoreHTTPSErrors:true})
  const page = await context.newPage()
  await ownerSession(context, page)
  const before = await json(context,origin,'/api/buoy/state')
  assert.equal(before.accounts.length,0)
  const peopleBefore = await json(context,origin,'/api/buoy/customer-people')
  assert.equal(peopleBefore.records.length,0)
  await page.goto(origin + '/app/imports')
  await page.waitForFunction(() => document.getElementById('import-settings-fields')?.disabled === false)
  const start = performance.now()
  const plan = await uploadAndReview(page,bytes)
  const planned = performance.now()
  assert.equal(plan.bundleSha256,sha256(bytes))
  assert.deepEqual(plan.sourceReview.entities, Object.fromEntries(Object.entries(counts).map(([entity,[input,carried,rejected]]) => [entity,{input,carried,rejected}])))
  assert.equal(plan.rejected.length,Object.values(counts).reduce((sum,[,,rejected])=>sum+rejected,0))
  assert.ok(plan.rejected.every(row=>row.reason && row.sourceId && row.kind))
  assert.equal(plan.diagnostics.filter(item=>item.field?.includes('Attachment Link')).length,2)
  assert.equal((await json(context,origin,'/api/buoy/state')).accounts.length,0)
  assert.equal((await json(context,origin,'/api/buoy/customer-people')).records.length,0)

  const receipt = await applyAndReconcile(page)
  const applied = performance.now()
  assert.deepEqual(receipt.counts.byKind,{'customer-account':500,'gainsight-person':201})
  const native = await json(context,origin,'/api/buoy/state')
  const people = await json(context,origin,'/api/buoy/customer-people')
  assert.equal(native.accounts.length,500)
  assert.equal(people.records.length,201)
  assert.equal(people.records.flatMap(row=>row.gainsight.memberships).length,204)
  assert.equal(people.records.flatMap(row=>row.accountIds).length,201)
  assert.equal(native.accounts.flatMap(row=>row.migrationGainsight.timeline).length,502)
  assert.deepEqual(native.people,before.people,'No Gainsight User becomes an operator')
  assert.deepEqual(native.tasks,before.tasks,'CTAs and templates create no native execution')
  assert.deepEqual(native.decisions,before.decisions)
  assert.deepEqual(native.proposals,before.proposals)
  const publicContext = await browser.newContext({ignoreHTTPSErrors:true})
  const customerContext = customerSession ? await browser.newContext({ignoreHTTPSErrors:true}) : publicContext
  if (customerSession) {
    await customerSession(customerContext)
    assert.deepEqual((await json(customerContext,origin,'/api/buoy/portal/home')).plans,[])
  }
  for (const company of originals.get('Company').slice(0,5)) {
    const id = target(company.GSID)
    const sourceTimeline = originals.get('Activity Timeline').slice(0,502).filter(row=>row['Company ID']===company.GSID)
    const account = native.accounts.find(row=>row.id===id)
    assert.deepEqual(account.migrationGainsight,{company,timeline:sourceTimeline})
    assert.equal(account.name,company.Name)
    assert.equal(account.renewalDate,company['Renewal Date'])
    assert.equal(account.noticeDays,Number(company['Notice Days']))
    assert.equal(account.renewalEvidence,company['Renewal Evidence'])
    assert.equal(account.health.status,'unknown')
    await page.goto(origin+'/app/accounts/'+id)
    const evidence = page.locator('#gainsight-evidence')
    assert.equal(await evidence.locator('dd').first().count(),1)
    const companyValues = await evidence.locator(':scope > dl dd').allTextContents()
    const expectedFields = await evidence.locator(':scope > dl dt').allTextContents()
    assert.deepEqual(Object.fromEntries(expectedFields.map((field,i)=>[field,companyValues[i]])),company)
    const hidden = await customerContext.request.get(origin+'/app/accounts/'+id,{maxRedirects:0})
    assert.ok([302,303,307,401,403].includes(hidden.status()))
    assert.ok(!(await hidden.text()).includes(company.GSID))
  }
  const person = originals.get('Person')[0]
  const contact = people.records.find(row=>row.id===target(person.GSID,true))
  assert.deepEqual(contact.gainsight.person,person)
  assert.deepEqual(contact.gainsight.memberships.map(link=>link.original),originals.get('Company Person').filter((row,i)=>row['Person ID']===person.GSID&&i<204))
  assert.deepEqual(contact.accountIds,[target(originals.get('Company')[0].GSID),target(originals.get('Company')[1].GSID)].sort())
  await page.goto(origin+'/app/customer-people?person='+contact.id)
  assert.equal(await page.locator('#gainsight-contact-evidence').getByText(person.Email,{exact:true}).count(),1)
  assert.equal(await page.locator('#gainsight-contact-evidence summary').count(),3)
  const portal = await publicContext.request.get(origin+'/portal',{maxRedirects:0})
  assert.ok([302,303,307,401,403].includes(portal.status()))
  const customerPeople = await publicContext.request.get(origin+'/api/buoy/customer-people',{maxRedirects:0})
  assert.equal(customerPeople.status(),401)
  if (customerSession) await customerContext.close()
  await publicContext.close()

  await page.goto(origin+'/app/imports')
  await page.waitForFunction(() => document.getElementById('import-settings-fields')?.disabled === false)
  const replayStarted = performance.now()
  const replay = await uploadAndReview(page,bytes)
  assert.equal(replay.planId,plan.planId)
  assert.equal(replay.created,false)
  const replayReceipt = await applyAndReconcile(page)
  const replayed = performance.now()
  assert.deepEqual(replayReceipt,receipt)
  assert.deepEqual(await json(context,origin,'/api/buoy/state'),native)
  assert.deepEqual(await json(context,origin,'/api/buoy/customer-people'),people)
  if (log) console.log(JSON.stringify({counts, attachmentsUnavailable:2,
    milliseconds:{plan:Math.round(planned-start),applyAndReconcile:Math.round(applied-planned),replay:Math.round(replayed-replayStarted)}}))
  if (undo) {
    const history = page.locator('#import-history')
    assert.equal(await history.getByRole('heading',{name:'Completed · Gainsight',exact:true}).count(),1)
    await page.getByRole('button',{name:'Undo import',exact:true}).click()
    await history.getByRole('heading',{name:'Undone · Gainsight',exact:true}).waitFor({timeout:240000})
    assert.equal((await json(context,origin,'/api/buoy/state')).accounts.length,0)
    assert.equal((await json(context,origin,'/api/buoy/customer-people')).records.length,0)
  }
  await context.close()
}

const browserOptions = {headless:true,...(process.env.BUOY_CHROMIUM_PATH?{executablePath:process.env.BUOY_CHROMIUM_PATH}:{}),
  args:['--no-sandbox','--use-mock-keychain','--password-store=basic']}
function addSession(context, app, cookie) {
  return context.addCookies(cookie.split('; ').map(pair => {
    const [name,...value] = pair.split('=')
    return {name,value:value.join('='),url:app.origin}
  }))
}

async function contactErasure(app) {
  const { bytes } = await fixture()
  const data = JSON.parse(bytes)
  data.tables = data.tables.filter(table=>['Company','Person','Company Person'].includes(table.entity))
  for (const table of data.tables) {
    table.csv = table.csv.split('\r\n').slice(0,2).join('\r\n') + '\r\n'
    table.sha256 = sha256(table.csv)
  }
  const source = Buffer.from(JSON.stringify(data))
  const door = importClient((path, options)=>app.request(path,{...options,headers:{...options.headers,'x-buoy-import-source':'gainsight'}}),app.cookie)
  const plan = await door.plan(source)
  assert.equal(plan.counts.mapped,2)
  await door.apply(plan)
  const response = await app.request('/api/buoy/customer-people',{cookie:app.cookie})
  const [person] = (await response.json()).records
  const path = '/api/buoy/customer-people/' + person.id + '/privacy/'
  const send = (suffix,body)=>app.request(path+suffix,{method:'POST',body,cookie:app.cookie})
  const preview = await send('preview',{revision:person.revision,emails:[]})
  assert.equal(preview.status,200)
  const {fingerprint} = await preview.json()
  const result = await send('erase',{revision:person.revision,confirmation:person.name,fingerprint,emails:[],redactions:[],
    request:{verificationMethod:'verified-offline',receivedDate:'2025-12-01',requesterReference:crypto.randomUUID()}})
  assert.equal(result.status,200,await result.clone().text())
  const retired = await door.send('reconcile',{planId:plan.planId})
  assert.equal(retired.status,410)
  await assert.rejects(door.plan(source),/source_erased/)
  assert.deepEqual((await (await app.request('/api/buoy/customer-people',{cookie:app.cookie})).json()).records,[])
}

export function gainsightFleetJourney() {
  test('MIGRATE-001 500-company Gainsight exports reconcile contacts and history without grants or mail', {timeout:480000},async()=>{
    const app = await startWorker()
    const browser = await chromium.launch(browserOptions)
    try {
      const unrelatedCustomer='existing-portal-customer@example.test'
      const invited = await app.request('/api/buoy/portal-invitations',{method:'POST',cookie:app.cookie,body:{email:unrelatedCustomer,displayName:'Existing portal customer'}})
      assert.equal(invited.status,202)
      const customerCookie = await app.signIn(unrelatedCustomer)
      const before = { outbound: app.outbound.length, mails: app.mails.length }
      await journey(browser,app.origin,context=>addSession(context,app,app.cookie),{
        undo:true, customerSession:context=>addSession(context,app,customerCookie),
      })
      await contactErasure(app)
      assert.deepEqual({outbound:app.outbound.length,mails:app.mails.length},before)
    } finally { await browser.close(); await app.close() }
  })
}

if (process.argv[1]===import.meta.filename) {
  const [directory] = process.argv.slice(2)
  assert.ok(directory, 'Supply a fresh directory for the local rehearsal.')
  const app = await startWorker({keep:true,directory,ownerEmail:'owner@tideglass.example.com'})
  const browser = await chromium.launch(browserOptions)
  try {
    await journey(browser,app.origin,context=>addSession(context,app,app.cookie),{log:true})
  } finally {await browser.close();await app.close()}
}
