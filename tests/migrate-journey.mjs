import {moveInJourney} from './move-in-journey.mjs'
import {journeyBundle,journeyDefinition,journeyPointers,structureBundle,structureDefinition,structureMapping,expectedStructure} from './churnzero-journey-fixture.mjs'
import {csvRows} from '../src/buoy/migrate/csv.ts'
import {churnzeroJourney} from './churnzero-journey.mjs'
import {churnzeroApiJourney} from './churnzero-api-journey.mjs'
import {churnzeroExportJourney} from './churnzero-export-journey.mjs'
import assert from 'node:assert/strict'
import Ajv2020 from 'ajv/dist/2020.js'
import {totangoApiJourney,apiBrowserBundle,totangoReferenceJourney,referenceFiles} from './totango-api-journey.mjs'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdtemp,writeFile,readFile,rm,mkdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from '@playwright/test'
import {startWorker} from './worker.mjs'
import {importClient} from './import-door-client.mjs'
import {sheetJourney} from './move-in-sheet-journey.mjs'
import {loadPlans} from '../src/modules/import-kit/src/d1/plans.ts'
import {scan,failures,manual} from './a11y-checks.mjs'
const target=(source,id)=>'migration_'+createHash('sha256').update(JSON.stringify([source,id])).digest('hex').slice(0,40)
const account=(id,extra={})=>({id,name:'Synthetic account '+id,renewalDate:'2027-03-31',noticeDays:'30',renewalEvidence:'synthetic-buoy-1',...extra})
const client=(app,source)=>importClient((path,options)=>app.request(path,{...options,headers:{...options.headers,'x-buoy-import-source':source}}),app.cookie)
const state=async app=>(await (await app.request('/api/buoy/state',{cookie:app.cookie})).json()).accounts
const bundle=csv=>({format:'buoy-migration-v1',source:'csv',dateOrder:'day-first',csv,originalSha256:createHash('sha256').update(csv).digest('hex'),columns:{id:'Customer',name:'Company',renewalDate:'Renewal',noticeDays:'Notice',renewalEvidence:'Evidence',invoiceTotal:'Amount',invoiceCurrency:'Currency',invoiceObservedAt:'Observed',invoiceDueDate:'Due'}})
const churnzeroFactorKey=name=>'migration.churnzero.factor.'+createHash('sha256').update(name).digest('hex').slice(0,40)
const churnzeroScorecard={name:'Reviewed ChurnZero observations',measures:[{key:'source_score',name:'Source score',field:'migration.churnzero.score',min:0,max:100,weight:1,direction:'higher',missing:'unknown'},...['usage','engagement'].map(name=>({key:name,name,field:churnzeroFactorKey(name),min:0,max:20,weight:1,direction:'higher',missing:'unknown'}))],bands:{riskBelow:40,healthyAt:75},segments:[]}
const churnzeroHealthColumns={churnScore:'ChurnScore',churnScoreFactors:'ChurnScore Factors'}
const churnzeroColumns={id:'Account External ID',name:'Account Name',renewalDate:'Renewal Date',noticeDays:'Notice Days',renewalEvidence:'Contract Reference',invoiceTotal:'Invoice Amount',invoiceCurrency:'Currency',invoiceObservedAt:'Invoice Observed',invoiceDueDate:'Invoice Due'}
const header='Customer,Company,Renewal,Notice,Evidence,Amount,Currency,Observed,Due,Other\r\n'
const csvRow=(id,date='31/03/2027',currency='USD',amount='12.34')=>`${id},"Synthetic, ${id}",${date},30,synthetic-buoy-1,${amount},${currency},01/01/2026,31/01/2026,unmapped\r\n`

test('MIGRATE-001 Gainsight Company CSV maps native accounts through Imports', async t => {
 const app = await startWorker()
 t.after(() => app.close())
 const other = await startWorker({bindings: () => ({OWNER_EMAIL: 'other-owner@example.test'})})
 t.after(() => other.close())
 const browser = await chromium.launch({
  headless: true,
  ...(process.env.BUOY_CHROMIUM_PATH ? {executablePath: process.env.BUOY_CHROMIUM_PATH} : {}),
  args: ['--no-sandbox', '--use-mock-keychain', '--password-store=basic'],
 })
 t.after(() => browser.close())
 const context = await browser.newContext({ignoreHTTPSErrors: true})
 await context.addCookies(app.cookie.split('; ').map(pair => {
  const [name, ...value] = pair.split('=')
  return {name, value: value.join('='), url: app.origin}
 }))
 const fixture = 'fixtures/move-in/gainsight/Company.csv'
 const bytes = await readFile(fixture)
 const page = await context.newPage()
 const door = client(app, 'gainsight')
 const before = await state(app)
 const otherBefore = await state(other)

 await page.goto(app.origin + '/app/imports', {waitUntil: 'networkidle'})
 await page.waitForFunction(() => !document.getElementById('import-settings-fields').disabled)
 await page.getByLabel('Account snapshot or company export', {exact: true}).setInputFiles(fixture)
 await page.getByRole('button', {name: 'Upload and review', exact: true}).click()
 await page.locator('#import-review').waitFor({state: 'visible'})
 const plan = await door.plan(bytes)
 assert.equal(plan.bundleSha256, createHash('sha256').update(bytes).digest('hex'))
 assert.equal(plan.counts.input, 17)
 assert.equal(plan.counts.mapped, 10)
 assert.equal(plan.counts.rejected, 7)
 assert.deepEqual(new Set(plan.diagnostics.flatMap(item => item.field ? [item.field] : [])), new Set(['Industry', 'ARR', 'Status']))
 const rejections = await page.locator('#import-rejections').innerText()
 for (const reason of [/row 12.*Renewal Date is required/, /row 13.*Name is required/, /row 14.*GS ID must be/, /row 15.*Duplicate GS ID/, /row 16.*Duplicate GS ID/, /row 17.*real calendar date/, /row 18.*different number of fields/]) {
  assert.match(rejections, reason)
 }
 assert.deepEqual(await state(app), before, 'Review writes no accounts')
 const applyBody = {planId: plan.planId, reviewedFingerprint: plan.fingerprint}
 assert.equal((await door.send('apply', applyBody, {cookie: other.cookie})).status, 401)
 assert.equal((await client(other, 'gainsight').send('status', {planId: plan.planId})).status, 404)

 await page.getByLabel('I reviewed this plan and approve the changes for this fingerprint.', {exact: true}).check()
 await page.getByRole('button', {name: 'Apply reviewed import', exact: true}).click()
 await page.getByRole('heading', {name: 'Import completed', exact: true}).waitFor()
 await page.getByRole('button', {name: 'Reconcile native records', exact: true}).click()
 await page.getByText('Native records reconcile with this import.', {exact: true}).waitFor()
 assert.deepEqual(await state(other), otherBefore, 'Accounts stay inside the approving installation')
 const accounts = await state(app)
 assert.equal(accounts.length, before.length + 10)
 const gsid = suffix => '1P02A6N4D7Q8B0K3ZP5L6X1H0' + suffix
 const expected = [
  ['A', 'Northstar "Signal", Inc.', '2026-12-31'], ['B', 'Élan Santé', '2027-01-15'],
  ['C', '東京モーターズ', '2027-02-05'], ['D', 'Riverstone Labs', '2027-03-31'],
  ['E', 'Prairie Connect', '2027-04-30'], ['F', 'Cascade Field Services', '2027-05-31'],
  ['G', 'Lakeview Analytics', '2027-06-30'], ['H', 'Lakeview Analytics', '2027-07-31'],
  ['I', 'Verde Partners', '2027-08-31'], ['J', 'El Roble Educación', '2028-02-29'],
 ]
 for (const [suffix, name, renewalDate] of expected) {
  const id = gsid(suffix)
  const row = accounts.find(record => record.id === target('gainsight', id))
  assert.ok(row, id)
  assert.equal(row.name, name)
  assert.equal(row.renewalDate, renewalDate)
  assert.equal(row.noticeDays, null)
  assert.equal(row.noticeDate, null)
  assert.equal(row.renewalEvidence, `Gainsight Company ${id}. Confirm the notice period against the contract.`)
  assert.equal(row.billing, null)
  assert.equal(row.support, null)
 }
 const replay = await door.plan(bytes)
 assert.equal(replay.planId, plan.planId)
 assert.equal((await door.apply(replay)).id, (await door.apply(plan)).id)
 const catchup = await door.plan(bytes, true)
 assert.equal(catchup.summary.created, 0)
 assert.equal(catchup.summary.updated, 0)
 assert.ok(catchup.summary.unchanged >= expected.length)
 await door.apply(catchup)
 assert.deepEqual(await state(app), accounts)

 await page.evaluate(() => sessionStorage.clear())
 await page.reload({waitUntil: 'networkidle'})
 const history = page.locator('#import-history').getByRole('heading', {name: 'Completed · Gainsight', exact: true})
 assert.equal(await history.count(), 2)
 await page.locator(`button[data-import-plan="${plan.planId}"]`).click()
 await page.getByRole('heading', {name: 'Import completed', exact: true}).waitFor()

 const otherDoor = client(other, 'gainsight')
 const otherCsv = Buffer.from(`\uFEFFGSID,Name,Renewal Date\r\n${gsid('A')},Other installation account,07/04/2027\r\n`)
 const otherPlan = await otherDoor.plan(otherCsv)
 assert.equal(otherPlan.counts.mapped, 1)
 await otherDoor.apply(otherPlan)
 const otherAccounts = await state(other)
 assert.equal(otherAccounts.length, otherBefore.length + 1)
 assert.equal(otherAccounts.find(row => row.id === target('gainsight', gsid('A'))).name, 'Other installation account')
 assert.deepEqual(await state(app), accounts, 'A matching GSID in another installation cannot change the first account')
 await door.undo(catchup)
 await door.undo(plan)
 assert.deepEqual(await state(app), before)
 assert.deepEqual(await state(other), otherAccounts)
})

test('MIGRATE-001 Gainsight CSV preserves safe custody and withdraws rejected copies on erasure', async t => {
 const app = await startWorker()
 t.after(() => app.close())
 const door = client(app, 'gainsight')
 const heldChunks = uploadId => app.db.prepare('SELECT count(*) AS n FROM ik_door_chunks WHERE upload_id=?').bind(uploadId).first('n')
 const heldPlan = async jobId => {
  const row = await app.db.prepare('SELECT * FROM ik_jobs WHERE id=?').bind(jobId).first()
  return (await loadPlans([row], app.db)).get(jobId)
 }
 const companyId = target('gainsight', 'g-001')
 const safeCsv = Buffer.from('\uFEFFGSID,Name,Renewal Date,Notes\r\ng-001,First Company,05/31/2027,"kept, verbatim"\r\ng-002,Other Company,08/31/2027,other\r\n')
 const first = await door.plan(safeCsv)
 const approval = {planId: first.planId, reviewedFingerprint: first.fingerprint}
 assert.equal((await door.send('apply', approval, {cookie: ''})).status, 401)
 assert.equal((await door.send('apply', approval, {headers: {origin: 'https://foreign.example.test'}})).status, 403)
 assert.equal((await door.send('apply', {...approval, reviewedFingerprint: '0'.repeat(64)})).status, 403)
 const firstJob = await door.apply(first)
 const {source} = await heldPlan(firstJob.id)
 assert.equal(source.artifacts[0].original.status, 'available')
 assert.deepEqual(Buffer.from(source.artifacts[0].original.base64, 'base64'), safeCsv)
 assert.equal(source.records.find(row => row.sourceId === 'g-001').payload.sourceFields.Notes, 'kept, verbatim')

 const changed = await door.plan(Buffer.from('GSID,Name,Renewal Date\ng-001,First Company,06/30/2027\n'), true)
 assert.equal(changed.summary.updated, 1)
 assert.equal(changed.summary.gone, 1)
 await door.apply(changed)
 assert.equal((await state(app)).find(row => row.id === companyId).renewalDate, '2027-06-30')
 assert.ok((await state(app)).some(row => row.id === target('gainsight', 'g-002')))
 await door.undo(changed)
 assert.equal((await state(app)).find(row => row.id === companyId).renewalDate, '2027-05-31')

 const dayFirst = await door.plan(Buffer.from('GSID,Name,Renewal Date\ng-011,Ambiguous,05/06/2027\ng-012,Proof,25/12/2027\ng-013,Clear,2027-08-31\n'), true)
 assert.equal(dayFirst.counts.mapped, 1)
 assert.match(dayFirst.rejected.find(row => row.sourceId === 'row-2').reason, /05\/06\/2027 is ambiguous because row 3 \(25\/12\/2027\) puts the day first/)
 assert.equal((await door.send('cancel', {planId: dayFirst.planId})).status, 200)

 const fixtureValue = 'synthetic-credential-cell-for-test'
 const csv = Buffer.from(`GSID,Name,Renewal Date,API Key,Notes\ng-001,First Company,,${fixtureValue},rejected-copy-marker\ng-002,Other Company,08/31/2027,,other\n`)
 const uploadId = await door.upload(csv)
 const rejected = await door.planUpload(uploadId, true)
 assert.equal(rejected.counts.rejected, 1)
 assert.ok(rejected.diagnostics.some(entry => entry.code === 'CREDENTIAL_REMOVED' && entry.field.includes('API Key')))
 assert.ok(!rejected.diagnostics.some(entry => entry.code === 'UNMAPPED' && entry.sourceId === 'row-2' && entry.field === 'API Key'),
  'A removed field is never described as retained for the same row')
 assert.ok(!JSON.stringify(rejected).includes(fixtureValue), 'Preview omits the removed value')
 assert.equal(await heldChunks(uploadId), 0)
 const rejectedJob = await door.apply(rejected)
 const rejectedSource = (await heldPlan(rejectedJob.id)).source
 assert.deepEqual(rejectedSource.artifacts[0].original, {status: 'unavailable', reason: 'credentials-removed'})
 assert.ok(!JSON.stringify(rejectedSource).includes(fixtureValue), 'Native custody omits the removed value')
 assert.ok(JSON.stringify(rejectedSource).includes('rejected-copy-marker'))

 const erase = await app.request('/api/buoy/accounts/' + companyId, {
  method: 'DELETE', cookie: app.cookie, body: {confirmation: 'First Company'},
 })
 assert.equal(erase.status, 200, await erase.clone().text())
 assert.equal((await door.send('reconcile', {planId: rejected.planId})).status, 410)
 assert.ok(!JSON.stringify(await heldPlan(rejectedJob.id)).includes('rejected-copy-marker'), 'Erasure withdraws a rejected copy of the same company')
 const replayUpload = await door.upload(Buffer.from('GSID,Name,Renewal Date\ng-001,First Company,\n'))
 const replay = await door.send('plan', {uploadId: replayUpload})
 assert.equal(replay.status, 409)
 assert.equal((await replay.json()).error, 'source_erased')
 assert.equal(await heldChunks(replayUpload), 0)

 const malformed = await door.upload(Buffer.from('GSID,Name,Renewal Date\ng-003,"unclosed quote\n'))
 assert.equal((await door.send('plan', {uploadId: malformed})).status, 422)
 assert.equal(await heldChunks(malformed), 0)
})

const uploadGainsight = (door, csv) => door.upload(Buffer.from(csv),'gainsight-companies.csv')

test('MIGRATE-001 owner reviews a Gainsight Company CSV, reconciles it, replays without duplicates and undoes it', async () => {
 const app = await startWorker()
 try {
  const browser = await chromium.launch({headless:true,...(process.env.BUOY_CHROMIUM_PATH?{executablePath:process.env.BUOY_CHROMIUM_PATH}:{}),args:['--no-sandbox','--use-mock-keychain','--password-store=basic']})
  try {
   const context = await browser.newContext({viewport:{width:390,height:1000},ignoreHTTPSErrors:true})
   await context.addCookies(app.cookie.split('; ').map(pair=>{const [name,...value]=pair.split('=');return {name,value:value.join('='),url:app.origin}}))
   const existing = await app.request('/api/buoy/accounts',{method:'POST',cookie:app.cookie,
    body:{id:'already-in-buoy',name:'Existing account',renewalDate:'2027-03-01',noticeDays:10,renewalEvidence:'Order 001',billing:null,support:null}})
   assert.equal(existing.status,201)
   const page = await context.newPage(), before = await state(app), door = client(app,'gainsight')
   await page.goto(app.origin+'/app/imports',{waitUntil:'networkidle'})
   await page.waitForFunction(()=>!document.getElementById('import-settings-fields').disabled)

   const malformed = await uploadGainsight(door,'GSID,Name\r\n000G-NEW,"unfinished')
   const malformedPlan = await door.send('plan',{uploadId:malformed})
   assert.equal(malformedPlan.status,422)
   assert.equal((await malformedPlan.json()).error,'source_raw_reader_failed')
   assert.equal((await door.send('uploads',{uploadId:malformed})).status,404,'Unreadable originals are withdrawn')

   const header = '\uFEFFName,GSID,Renewal Evidence,Renewal Date,Notice Days,Customer Tier,Legacy Owner\r\n'
   const bytes = Buffer.from(header+
    '"Harbor, Inc.",000G-ABC,Order 101,2027-03-31,30,Premier,CS East\r\n'+
    'Quay Labs,000G-abc,Order 202,2027-05-17,45,Standard,CS West\r\n'+
    'Invalid date,000G-BAD,Order 303,2027-02-29,30,Standard,CS West\r\n'+
    'First duplicate,000G-DUP,Order 404,2027-03-01,30,Standard,CS West\r\n'+
    'Second duplicate,000G-DUP,Order 505,2027-03-01,30,Standard,CS West\r\n')
   const upload = async (catchup = false, csv = bytes) => {
    await page.getByLabel('Account snapshot or company export',{exact:true}).setInputFiles({name:'gainsight-companies.csv',mimeType:'text/csv',buffer:csv})
    await page.getByLabel('Update an earlier import from the same source').setChecked(catchup)
    const response = page.waitForResponse(r=>r.url().endsWith('/api/operator/import/plan'))
    await page.getByRole('button',{name:'Upload and review',exact:true}).click()
    const reviewed = await response
    assert.equal(reviewed.status(),200,await reviewed.text())
    await page.locator('#import-review').waitFor({state:'visible'})
    return reviewed.json()
   }
   const incomplete = await upload(false,Buffer.from('GSID,Name,Status\r\n000G-NEW,Harbor,Active\r\n'))
   assert.deepEqual(incomplete.sourceReview,{
    fieldMappings:{GSID:'Source company ID',Name:'Account name'},unmappedColumns:['Status'],
   })
   assert.equal(incomplete.counts.mapped,0)
   assert.match(incomplete.rejected[0].reason,/Missing required CSV columns: Renewal Date/)
   await page.reload({waitUntil:'networkidle'})
   const discard = page.getByRole('button',{name:'Discard unapproved plan',exact:true})
   await discard.click()
   await page.getByText('Import plan discarded. Choose a file to review.',{exact:true}).waitFor()
   assert.equal((await door.send('status',{planId:incomplete.planId})).status,404)
   assert.deepEqual(await state(app),before)

   const plan = await upload()
   assert.equal(plan.bundleSha256,createHash('sha256').update(bytes).digest('hex'),'Review binds the original CSV bytes')
   assert.equal(plan.counts.mapped,2)
   assert.deepEqual(plan.differences.additions.map(value=>JSON.parse(value)[1]).sort(),['000G-ABC','000G-abc'])
   assert.deepEqual(await page.locator('#import-field-mappings li').allTextContents(),[
    'GSID → Source company ID','Name → Account name','Renewal Date → Renewal date',
    'Notice Days → Notice period (days)','Renewal Evidence → Renewal evidence reference',
   ])
   assert.deepEqual(await page.locator('#import-unmapped-columns li').allTextContents(),['Customer Tier','Legacy Owner'])
   assert.equal(plan.rejected.length,3)
   assert.match(await page.locator('#import-rejections').innerText(),/real calendar date/)
   assert.deepEqual(plan.rejected.filter(row=>row.reason.includes('Duplicate GS ID')).map(row=>row.sourceId),['row-5','row-6'])
   assert.deepEqual(await state(app),before,'Preview creates no native accounts')
   assert.equal((await door.send('apply',{planId:plan.planId,reviewedFingerprint:'0'.repeat(64)})).status,403)
   assert.equal((await door.send('uploads',{}, {cookie:undefined})).status,401)
   assert.equal((await client(app,'csv').send('status',{planId:plan.planId})).status,404)

   await page.getByLabel('I reviewed this plan and approve the changes for this fingerprint.',{exact:true}).check()
   await page.getByRole('button',{name:'Apply reviewed import',exact:true}).click()
   const history = page.locator('#import-history').getByRole('heading',{name:'Completed · Gainsight',exact:true})
   await history.waitFor()
   const expected = [
    {id:target('gainsight','000G-ABC'),name:'Harbor, Inc.',renewalDate:'2027-03-31',noticeDays:30,renewalEvidence:'Order 101'},
    {id:target('gainsight','000G-abc'),name:'Quay Labs',renewalDate:'2027-05-17',noticeDays:45,renewalEvidence:'Order 202'},
   ]
   const native = await state(app)
   assert.equal(native.length,before.length+expected.length)
   for (const row of expected) {
    const account = native.find(account=>account.id===row.id)
    assert.ok(account)
    assert.deepEqual(Object.fromEntries(Object.keys(row).map(key=>[key,account[key]])),row)
   }
   const report = await door.json('reconcile',{planId:plan.planId})
   assert.equal(report.ok,true)
   assert.equal(report.bundleSha256,plan.bundleSha256)
   assert.equal(report.counts.nativeTargets,2)
   assert.deepEqual(report.sourceIds.filter(row=>row.kind==='customer-account').map(row=>row.sourceId).sort(),['000G-ABC','000G-abc'])

   const replay = await upload()
   assert.equal(replay.planId,plan.planId)
   assert.equal(replay.fingerprint,plan.fingerprint)
   assert.equal(replay.created,false)
   const applied = await door.json('status',{planId:plan.planId})
   assert.equal((await door.apply(replay)).id,applied.job.id)
   assert.deepEqual(await state(app),native,'Replaying the same bytes preserves the account count and revisions')

   const unchanged = await upload(true)
   assert.equal(unchanged.counts.mapped,0)
   assert.equal(unchanged.differences.unchanged.length,5)
   assert.deepEqual(unchanged.sourceReview,plan.sourceReview)
   assert.deepEqual(await page.locator('#import-unmapped-columns li').allTextContents(),['Customer Tier','Legacy Owner'])
   assert.equal((await door.json('undo',{planId:unchanged.planId})).state,'cancelled')

   await page.reload({waitUntil:'networkidle'})
   await history.waitFor()
   await history.locator('..').getByRole('button',{name:'Open import',exact:true}).click()
   await page.getByRole('button',{name:'Undo import',exact:true}).click()
   await page.getByRole('heading',{name:'Undone · Gainsight',exact:true}).waitFor()
   assert.deepEqual(await state(app),before,'Undo removes only the imported accounts')
  } finally { await browser.close() }
 } finally { await app.close() }
})

test('MIGRATE-001 erasure withdraws rejected Gainsight rows and refuses their replay', async () => {
 const app = await startWorker()
 try {
  const door = client(app,'gainsight')
  const header = 'GSID,Name,Renewal Date,Notice Days,Renewal Evidence,Legacy Comment\r\n'
  const row = '000G-ERASE,Erased Company,2027-03-31,30,Order 101,initial-note\r\n'
  const original = await door.planUpload(await uploadGainsight(door,header+row))
  await door.apply(original)

  const duplicate = header+row+'000G-ERASE,Another Name,2027-03-31,30,Order 102,rejected-note\r\n'
  const catchup = await door.planUpload(await uploadGainsight(door,duplicate),true)
  assert.equal(catchup.counts.mapped,0)
  assert.equal(catchup.rejected.length,2)
  assert.ok(catchup.rejected.every(row=>row.reason.includes('Duplicate GS ID')))
  const job = await door.apply(catchup)
  assert.equal((await state(app)).length,1)
  const erased = await app.request('/api/buoy/accounts/'+target('gainsight','000G-ERASE'),{
   method:'DELETE',cookie:app.cookie,body:{confirmation:'Erased Company'},
  })
  assert.equal(erased.status,200,await erased.text())
  assert.deepEqual(await state(app),[])
  const withdrawn = await door.send('reconcile',{planId:catchup.planId})
  assert.equal(withdrawn.status,410)
  assert.equal((await withdrawn.json()).error,'snapshot_withdrawn')
  const retained = await app.request('/api/buoy/imports/'+job.id,{cookie:app.cookie})
  assert.equal(retained.status,200)
  assert.doesNotMatch(await retained.text(),/000G-ERASE|Erased Company|Another Name|rejected-note|initial-note/)

  for (const csv of [header+row,duplicate,'GSID,Name\r\n000G-ERASE,Erased Company\r\n']) {
   const uploadId = await uploadGainsight(door,csv)
   const replay = await door.send('plan',{uploadId})
   assert.equal(replay.status,409,await replay.clone().text())
   assert.equal((await replay.json()).error,'source_erased')
   assert.equal((await door.send('uploads',{uploadId})).status,404)
  }
 } finally { await app.close() }
})

test('MIGRATE-005 versioned export account custody uses the existing reviewed door',async()=>{
 const app=await startWorker(),scratch=await mkdtemp(join(tmpdir(),'buoy-migrate-export-'))
 try {
  const before=await state(app)
  for(const source of ['vitally','velaris']) {
   const door=client(app,source), accounts=Array.from({length:20},(_,i)=>account('synthetic-buoy-'+(i+1),i===0?{customField:'retained source value'}:{}))
   const raw='\uFEFF'+JSON.stringify({accounts,users:[{id:'synthetic-buoy-21'}],projects:[{id:'synthetic-buoy-22'}]},null,2)+'\r\n'
   const original=join(scratch,source+'.json'),prepared=join(scratch,source+'-bundle.json')
   await writeFile(original,raw)
   execFileSync(process.execPath,['src/buoy/migrate/cli.mjs','--source',source,'--input',original,'--output',prepared])
   const input=JSON.parse(await readFile(prepared,'utf8'))
   assert.equal(input.exportText,raw);assert.equal(input.originalSha256,createHash('sha256').update(await readFile(original)).digest('hex'))
   const plan=await door.plan(input)
   assert.equal(plan.counts.mapped,20);assert.equal(plan.counts.unmapped,3)
   assert.ok(plan.diagnostics.some(d=>d.field==='customField'))
   assert.deepEqual(await state(app),before,'No native write while planning')
   assert.equal((await door.send('apply',{planId:plan.planId,reviewedFingerprint:'0'.repeat(64)})).status,403)
   const job=await door.apply(plan);assert.equal((await door.apply(plan)).id,job.id)
   const imported=(await state(app)).find(a=>a.id===target(source,'synthetic-buoy-1'))
   assert.equal(imported.name,'Synthetic account synthetic-buoy-1');assert.equal(imported.billing,null)
   const native=await state(app);assert.equal(native.length,before.length+20)
   for(const expected of accounts) {const actual=native.find(row=>row.id===target(source,expected.id));for(const field of ['name','renewalDate','renewalEvidence'])assert.equal(actual[field],expected[field]);assert.equal(actual.noticeDays,Number(expected.noticeDays))}
   assert.equal((await door.json('reconcile',{planId:plan.planId})).ok,true)
   const history=(await (await app.request('/api/operator/import-history',{cookie:app.cookie})).json()).history
   assert.equal(history.find(h=>h.planId===plan.planId).namespace,`buoy-migrate-${source}-v1`)
   const other=client(app,source==='vitally'?'velaris':'vitally')
   assert.equal((await other.send('status',{planId:plan.planId})).status,404,'Source namespace cannot inspect another source plan')
   assert.equal((await door.send('uploads',{}, {cookie:undefined})).status,401)
   assert.equal((await door.send('uploads',{}, {headers:{'x-buoy-import-source':source,origin:'https://foreign.invalid'}})).status,403)
   await door.undo(plan);assert.deepEqual(await state(app),before)
  }
  const door=client(app,'vitally'),input={format:'buoy-migration-v1',source:'vitally',dateOrder:'iso',data:{accounts:[account('synthetic-buoy-999')]}}
  const plan=await door.plan(input);await door.apply(plan)
  const current=(await state(app)).find(row=>row.id===target('vitally','synthetic-buoy-999'))
  const edited={id:current.id,name:'Synthetic owner edit',renewalDate:current.renewalDate,noticeDays:current.noticeDays,renewalEvidence:current.renewalEvidence,billing:current.billing,support:current.support,revision:current.revision}
  assert.equal((await app.request('/api/buoy/accounts/'+current.id,{method:'PUT',cookie:app.cookie,body:edited})).status,200)
  assert.equal((await door.send('undo',{planId:plan.planId})).status,409,'Migration undo protects subsequent owner edits')
  assert.equal((await app.request('/api/buoy/accounts/'+current.id,{method:'DELETE',cookie:app.cookie,body:{confirmation:edited.name}})).status,200)
  assert.equal((await door.send('reconcile',{planId:plan.planId})).status,410,'Native erasure withdraws migration snapshot custody')
  await assert.rejects(door.plan(input),/source_erased/,'Erased migration source cannot recreate a native account')
  assert.deepEqual(await state(app),before)
 } finally {await app.close();await rm(scratch,{recursive:true,force:true})}
})

test('MIGRATE-002 ChurnZero accounts reconcile twenty explicit mappings and protect reviewed custody',async()=>{
 const app=await startWorker({clock:Date.parse('2026-10-27T12:00:00Z')}),scratch=await mkdtemp(join(tmpdir(),'buoy-churnzero-'))
 try {
  const before=await state(app),door=client(app,'churnzero'),otherCookies=[]
  for(const role of ['member','admin']){
   const email=role+'@example.test'
   assert.equal((await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email,displayName:'Synthetic '+role,role}})).status,202)
   otherCookies.push(await app.signIn(email))
  }
  const outbound=app.outbound.length
  const original='fixtures/move-in/churnzero/accounts.csv',prepared=join(scratch,'bundle.json')
  execFileSync(process.execPath,['src/buoy/migrate/cli.mjs','--source','churnzero','--input',original,'--output',prepared,'--columns',JSON.stringify({...churnzeroColumns,...churnzeroHealthColumns})])
  const input=JSON.parse(await readFile(prepared,'utf8')),bytes=await readFile(original)
  assert.equal(input.csv,bytes.toString('utf8'));assert.equal(input.originalSha256,createHash('sha256').update(bytes).digest('hex'))
  const plan=await door.plan(input)
  assert.equal(plan.counts.input,20);assert.equal(plan.counts.mapped,20);assert.equal(plan.counts.rejected,0)
  assert.deepEqual(plan.diagnostics.map(d=>d.field).sort(),Array.from({length:20},()=>['Journey','Contact']).flat().sort())
  assert.deepEqual(await state(app),before,'Review creates no native records')
  for(const cookie of otherCookies)for(const action of ['uploads','apply','undo','reconcile','status'])assert.equal((await door.send(action,{planId:plan.planId,reviewedFingerprint:plan.fingerprint},{cookie})).status,401,'Only the owner manages ChurnZero imports')
  assert.equal((await door.send('apply',{planId:plan.planId,reviewedFingerprint:'0'.repeat(64)})).status,403)
  assert.equal((await door.send('apply',{planId:plan.planId,reviewedFingerprint:plan.fingerprint},{cookie:undefined})).status,401)
  assert.equal((await door.send('apply',{planId:plan.planId,reviewedFingerprint:plan.fingerprint},{headers:{'x-buoy-import-source':'churnzero',origin:'https://foreign.invalid'}})).status,403)
  const job=await door.apply(plan);assert.equal((await door.apply(plan)).id,job.id)
  const native=await state(app);assert.equal(native.length,before.length+20)
  assert.deepEqual(native.filter(row=>!before.some(old=>old.id===row.id)).map(row=>row.id).sort(),Array.from({length:20},(_,i)=>target('churnzero','synthetic-buoy-'+(i+1))).sort())
  for(let n=1;n<=20;n++){
   const actual=native.find(row=>row.id===target('churnzero','synthetic-buoy-'+n));assert.ok(actual)
   assert.equal(actual.name,'Synthetic ChurnZero '+n);assert.equal(actual.renewalDate,'2027-03-31');assert.equal(actual.noticeDays,n);assert.equal(actual.renewalEvidence,'synthetic-buoy-contract-'+n)
   assert.deepEqual(actual.migrationHealth,{source:'churnzero',sourceId:'synthetic-buoy-'+n,score:n*4,factors:{usage:n,engagement:20-n},fields:{score:'ChurnScore',factors:'ChurnScore Factors'}})
   assert.equal(actual.health.scorecard,undefined,'Source observations never activate a native scoring rule')
   assert.deepEqual(actual.billing,{observedAt:'2026-01-01',reference:'churnzero account synthetic-buoy-'+n,currency:'USD',totalMinor:n*100+25,creditsMinor:0,allocatedMinor:0,dueDate:'2026-01-31'});assert.equal(actual.support,null)
  }
  const previewResponse=await app.request('/api/buoy/scorecards/preview',{method:'POST',cookie:app.cookie,body:{config:churnzeroScorecard}})
  assert.equal(previewResponse.status,200);const preview=await previewResponse.json()
  assert.equal(preview.accounts.length,20)
  for(let n=1;n<=20;n++){
   const result=preview.accounts.find(row=>row.accountId===target('churnzero','synthetic-buoy-'+n));assert.ok(result)
   assert.deepEqual(result.breakdown.map(m=>m.rawValue),[n*4,n,20-n])
   assert.ok(Math.abs(result.score-(4*n+100)/3)<1e-10,'Native health follows explicitly reviewed bounds and weights')
   for(const measure of result.breakdown){assert.equal(measure.sources[0].freshness,'untracked');assert.equal(measure.sources[0].observedAt,null);assert.equal(measure.sources[0].reference,'churnzero account synthetic-buoy-'+n)}
  }
  assert.deepEqual(await state(app),native,'Scorecard preview does not publish or change native health')
  assert.equal((await door.json('reconcile',{planId:plan.planId})).ok,true)
  assert.equal((await client(app,'csv').send('status',{planId:plan.planId})).status,404)
  const history=(await (await app.request('/api/operator/import-history',{cookie:app.cookie})).json()).history
  assert.equal(history.find(row=>row.planId===plan.planId).namespace,'buoy-migrate-churnzero-v1')
  assert.equal(app.outbound.length,outbound,'Account import does not send or execute provider work')
  await door.undo(plan);assert.deepEqual(await state(app),before)
  await churnzeroApiJourney({app,scratch,door,state,target})
  await churnzeroExportJourney({app,scratch,door,state,target})
  // Isolate exported scores from invoice observations that legitimately affect native health.
  const scoreCsv=input.csv.replaceAll('synthetic-buoy-','synthetic-buoy-score-only-')
  const scorePlan=await door.plan({...input,csv:scoreCsv,originalSha256:createHash('sha256').update(scoreCsv).digest('hex'),columns:Object.fromEntries(Object.entries(churnzeroColumns).filter(([field])=>!field.startsWith('invoice')))})
  await door.apply(scorePlan)
  const scoreAccounts=await state(app)
  for(let n=1;n<=20;n++){
   const actual=scoreAccounts.find(row=>row.id===target('churnzero','synthetic-buoy-score-only-'+n));assert.ok(actual)
   assert.equal(actual.billing,null);assert.equal(actual.health.status,'unknown','An exported score cannot become native health without its configuration')
  }
  await door.undo(scorePlan);assert.deepEqual(await state(app),before)
  const [originalHeader,...originalRows]=csvRows(input.csv)
  const columnCsv=[[...originalHeader.slice(0,10),'Usage input','Engagement input',...originalHeader.slice(11)],...originalRows.map(values=>{const factors=JSON.parse(values[10]);return [...values.slice(0,10),factors.usage,factors.engagement,...values.slice(11)]})].map(values=>values.map(value=>'"'+String(value).replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n'
  const columnInput={...input,csv:columnCsv,originalSha256:createHash('sha256').update(columnCsv).digest('hex'),columns:{...input.columns,churnScoreFactors:{usage:'Usage input',engagement:'Engagement input'}}}
  const columnPlan=await door.plan(columnInput);assert.equal(columnPlan.counts.mapped,20);assert.equal(columnPlan.counts.rejected,0)
  assert.deepEqual(columnPlan.diagnostics.map(row=>row.field).sort(),Array.from({length:20},()=>['Journey','Contact']).flat().sort())
  await door.apply(columnPlan)
  for(let n=1;n<=20;n++){
   const row=(await state(app)).find(row=>row.id===target('churnzero','synthetic-buoy-'+n))
   assert.deepEqual(row.migrationHealth.factors,{usage:n,engagement:20-n})
   assert.deepEqual(row.migrationHealth.fields.factors,{usage:'Usage input',engagement:'Engagement input'})
  }
  assert.equal((await door.json('reconcile',{planId:columnPlan.planId})).ok,true)
  await door.undo(columnPlan);assert.deepEqual(await state(app),before)
  const malformed=await door.plan({...input,originalSha256:'0'.repeat(64)})
  assert.equal(malformed.counts.mapped,0);assert.match(malformed.rejected[0].reason,/digest/);await door.json('undo',{planId:malformed.planId})
  const mixed=await door.plan({...input,data:{accounts:[]}})
  assert.equal(mixed.counts.mapped,0);assert.match(mixed.rejected[0].reason,/second export representation/);await door.json('undo',{planId:mixed.planId})
  for(const replacement of ['{"usage":1,"usage":2}','{"usage":"1"}','[]','{}','{"usage":1e400}']){
   const [csvHeader,...csvRows]=input.csv.split('\r\n'),cells=csvRows[0].replace(/"\{.*?\}"/, '"'+replacement.replaceAll('"','""')+'"')
   const invalidCsv=[csvHeader,cells,...csvRows.slice(1)].join('\r\n')
   const invalid=await door.plan({...input,csv:invalidCsv,originalSha256:createHash('sha256').update(invalidCsv).digest('hex')})
   assert.equal(invalid.counts.mapped,19);assert.equal(invalid.counts.rejected,1,'Invalid factors cannot be silently dropped')
   await door.json('undo',{planId:invalid.planId})
  }
  const halfMapped=await door.plan({...input,columns:{...churnzeroColumns,churnScore:'ChurnScore'}})
  assert.equal(halfMapped.counts.mapped,0);assert.equal(halfMapped.counts.rejected,20);await door.json('undo',{planId:halfMapped.planId})
  const unavailableCsv=input.csv.replace(',4,"{""usage"":1,""engagement"":19}"',',,"{""usage"":null,""engagement"":0}"').replace('"{""usage"":2,""engagement"":18}"','"{""usage"":2}"')
  assert.notEqual(unavailableCsv,input.csv)
  const unavailable=await door.plan({...input,csv:unavailableCsv,originalSha256:createHash('sha256').update(unavailableCsv).digest('hex')})
  await door.apply(unavailable)
  const missingPreview=await (await app.request('/api/buoy/scorecards/preview',{method:'POST',cookie:app.cookie,body:{config:churnzeroScorecard}})).json()
  const missingResult=missingPreview.accounts.find(row=>row.accountId===target('churnzero','synthetic-buoy-1'))
  assert.equal(missingResult.score,null);assert.equal(missingResult.band,'unknown');assert.deepEqual(missingResult.breakdown.map(row=>row.rawValue),[null,null,0])
  const absentResult=missingPreview.accounts.find(row=>row.accountId===target('churnzero','synthetic-buoy-2'))
  assert.equal(absentResult.score,null);assert.deepEqual(absentResult.breakdown.map(row=>row.rawValue),[8,2,null],'A factor present on other accounts is not invented for this one')
  const observation=(await state(app)).find(row=>row.id===target('churnzero','synthetic-buoy-1')).migrationHealth
  assert.equal(observation.score,null);assert.deepEqual(observation.factors,{usage:null,engagement:0},'Missing and zero observations remain distinct')
  await door.undo(unavailable);assert.deepEqual(await state(app),before)
  const editedPlan=await door.plan(input);await door.apply(editedPlan)
  const current=(await state(app)).find(row=>row.id===target('churnzero','synthetic-buoy-1'))
  const edited={id:current.id,name:'Synthetic owner edit',renewalDate:current.renewalDate,noticeDays:current.noticeDays,renewalEvidence:current.renewalEvidence,billing:current.billing,support:current.support,revision:current.revision}
  assert.equal((await app.request('/api/buoy/accounts/'+current.id,{method:'PUT',cookie:app.cookie,body:edited})).status,200)
  assert.deepEqual((await state(app)).find(row=>row.id===current.id).migrationHealth,current.migrationHealth,'Native edits preserve the read-only incumbent observation')
  const tokenResponse=await app.request('/api/buoy/v1/tokens',{method:'POST',cookie:app.cookie,body:{scopes:['accounts.read','accounts.write'],accountIds:[current.id],requestsPerMinute:30,expiresDays:1}})
  assert.equal(tokenResponse.status,201);const credential=await tokenResponse.json()
  const serverRead=path=>app.dispatch(new Request(app.origin+'/api/buoy/v1'+path,{headers:{authorization:'Bearer '+credential.token}}))
  const specification=await (await app.request('/api/buoy/v1/openapi.json',{cookie:app.cookie})).json()
  const validator=new Ajv2020({strict:false,validateFormats:false})
  for(const [path,operation]of [['/accounts/'+current.id,'/accounts/{id}'],['/accounts','/accounts']]){
   const response=await serverRead(path);assert.equal(response.status,200)
   const body=await response.json(),schema=specification.paths[operation].get.responses['200'].content['application/json'].schema
   const validate=validator.compile(schema)
   assert.equal(validate(body),true,'Migrated account reads match the published schema: '+JSON.stringify(validate.errors))
   const value=operation==='/accounts'?body.items[0]:body
   assert.deepEqual(value.migrationHealth,current.migrationHealth)
   const invalid=structuredClone(body),observation=operation==='/accounts'?invalid.items[0].migrationHealth:invalid.migrationHealth
   observation.factors.usage='forged'
   assert.equal(validate(invalid),false,'The response schema checks numeric source observations')
  }
  const integrationUpdate=new Request(app.origin+'/api/buoy/v1/accounts/'+current.id,{method:'PUT',headers:{'content-type':'application/json',authorization:'Bearer '+credential.token,'idempotency-key':'synthetic-buoy-health-edit'},body:JSON.stringify({...edited,name:'Synthetic integration edit',revision:(await state(app)).find(row=>row.id===current.id).revision})})
  assert.equal((await app.dispatch(integrationUpdate)).status,200)
  assert.deepEqual((await state(app)).find(row=>row.id===current.id).migrationHealth,current.migrationHealth,'Integration edits preserve the read-only incumbent observation')
  assert.equal((await app.request('/api/buoy/accounts/'+current.id,{method:'PUT',cookie:app.cookie,body:{...edited,migrationHealth:{score:0}}})).status,400,'Ordinary account writes cannot forge source observations')
  assert.equal((await app.dispatch(new Request(app.origin+'/api/buoy/v1/accounts/'+current.id,{method:'PUT',headers:{'content-type':'application/json',authorization:'Bearer '+credential.token,'idempotency-key':'synthetic-buoy-forged-observation'},body:JSON.stringify({...edited,migrationHealth:{score:0}})}))).status,400,'Integration writes cannot forge source observations')
  assert.equal((await door.send('undo',{planId:editedPlan.planId})).status,409,'Undo preserves later native edits')
  assert.equal((await app.request('/api/buoy/accounts/'+current.id,{method:'DELETE',cookie:app.cookie,body:{confirmation:'Synthetic integration edit'}})).status,200)
  assert.equal((await door.send('reconcile',{planId:editedPlan.planId})).status,410)
  await assert.rejects(door.plan(input),/source_erased/,'Erasure prevents ChurnZero replay')
  const dependencyCsv=input.csv.replaceAll('synthetic-buoy-','synthetic-buoy-dependency-')
  const dependencyPlan=await door.plan({...input,csv:dependencyCsv,originalSha256:createHash('sha256').update(dependencyCsv).digest('hex')});await door.apply(dependencyPlan)
  const dependentId=target('churnzero','synthetic-buoy-dependency-1')
  assert.equal((await app.request('/api/buoy/proposals',{method:'POST',cookie:app.cookie,body:{accountId:dependentId,kind:'renewal',payload:{outcome:'renewed',reason:'synthetic-buoy-1',evidence:'synthetic-buoy-2'}}})).status,201)
  const withDependency=await state(app)
  assert.equal((await door.send('undo',{planId:dependencyPlan.planId})).status,409,'Undo protects dependent reviewed work')
  assert.deepEqual(await state(app),withDependency,'Refused undo removes no account from the batch')
  const cardState=await (await app.request('/api/buoy/scorecards',{cookie:app.cookie})).json()
  assert.equal((await app.request('/api/buoy/scorecards/publish',{method:'POST',cookie:otherCookies[0],body:{revision:cardState.revision,config:churnzeroScorecard}})).status,403)
  assert.equal((await app.request('/api/buoy/scorecards/publish',{method:'POST',cookie:app.cookie,body:{revision:cardState.revision,config:churnzeroScorecard}})).status,201)
  const scored=(await state(app)).find(row=>row.id===dependentId)
  assert.ok(Math.abs(scored.health.score-104/3)<1e-10);assert.deepEqual(scored.health.scorecard.breakdown.map(row=>row.rawValue),[4,1,19])
  const published=await (await app.request('/api/buoy/scorecards',{cookie:app.cookie})).json(),retainedHistory=published.history.find(row=>row.accountId===dependentId)
  assert.ok(retainedHistory)
  assert.equal((await app.request('/api/buoy/accounts/'+dependentId,{method:'DELETE',cookie:app.cookie,body:{confirmation:scored.name}})).status,200)
  assert.equal((await app.request('/api/buoy/scorecards/preview',{method:'POST',cookie:app.cookie,body:{historyId:retainedHistory.id}})).status,404,'Erasure withdraws derived imported-health history')
  // Distinct account-specific names must not survive in another retained input.
  const privacyRows=[['synthetic-buoy-private-a','synthetic-buoy-private-factor-a'],['synthetic-buoy-private-b','synthetic-buoy-private-factor-b']]
  const privacyCsv='Account External ID,Account Name,Renewal Date,Notice Days,Contract Reference,ChurnScore,ChurnScore Factors\r\n'+privacyRows.map(([id,factor])=>`${id},${id},2027-03-31,30,synthetic-buoy-1,50,"{""${factor}"":10}"`).join('\r\n')+'\r\n'
  const privacyPlan=await door.plan({format:'buoy-migration-v1',source:'churnzero',dateOrder:'iso',csv:privacyCsv,originalSha256:createHash('sha256').update(privacyCsv).digest('hex'),columns:{...Object.fromEntries(Object.entries(churnzeroColumns).filter(([key])=>!key.startsWith('invoice'))),...churnzeroHealthColumns}})
  assert.equal(privacyPlan.counts.mapped,2);await door.apply(privacyPlan)
  const billingCard={...churnzeroScorecard,name:'Synthetic billing only',measures:[{key:'billing',name:'Recorded billing',field:'billing.totalMinor',min:0,max:100,weight:1,direction:'higher',missing:'unknown'}]}
  const privacyState=await (await app.request('/api/buoy/scorecards',{cookie:app.cookie})).json()
  assert.equal((await app.request('/api/buoy/scorecards/publish',{method:'POST',cookie:app.cookie,body:{revision:privacyState.revision,config:billingCard}})).status,201)
  const privacyHistory=(await (await app.request('/api/buoy/scorecards',{cookie:app.cookie})).json()).history.find(row=>row.accountId===target('churnzero',privacyRows[1][0]))
  assert.ok(privacyHistory)
  const retained=await app.request('/api/buoy/scorecards/preview',{method:'POST',cookie:app.cookie,body:{historyId:privacyHistory.id}})
  assert.equal(retained.status,200);assert.ok(JSON.stringify(await retained.json()).includes(privacyRows[1][1]))
  assert.equal((await app.request('/api/buoy/accounts/'+target('churnzero',privacyRows[0][0]),{method:'DELETE',cookie:app.cookie,body:{confirmation:privacyRows[0][0]}})).status,200)
  const withdrawn=await app.request('/api/buoy/scorecards/preview',{method:'POST',cookie:app.cookie,body:{historyId:privacyHistory.id}})
  assert.equal(withdrawn.status,404,'Erasure withdraws other-account histories retaining a source-derived field catalog')
  const fresh=await (await app.request('/api/buoy/scorecards/preview',{method:'POST',cookie:app.cookie,body:{config:billingCard}})).json()
  const surviving=fresh.accounts.find(row=>row.accountId===target('churnzero',privacyRows[1][0]))
  assert.ok(surviving);assert.ok(!JSON.stringify(surviving.inputs).includes(privacyRows[0][1]))
  assert.ok(JSON.stringify(surviving.inputs).includes(privacyRows[1][1]))
  const afterErasure=await (await app.request('/api/buoy/scorecards',{cookie:app.cookie})).json()
  assert.equal(afterErasure.accounts.some(row=>row.accountId===dependentId),false)
  assert.equal((await door.send('reconcile',{planId:dependencyPlan.planId})).status,410)
 }finally{await app.close();await rm(scratch,{recursive:true,force:true})}
})

test('MIGRATE-002 paused journey drafts retain every definition element without execution authority',async()=>{
 const app=await startWorker({clock:Date.parse('2026-10-27T12:00:00Z')})
 try{
  const door=client(app,'churnzero'),csv=await readFile('fixtures/move-in/churnzero/accounts.csv','utf8')
  const input=journeyBundle({format:'buoy-migration-v1',source:'churnzero',dateOrder:'iso',columns:{...churnzeroColumns,...churnzeroHealthColumns},csv})
  const automation=async()=>{const snapshot=await (await app.request('/api/buoy/state',{cookie:app.cookie})).json(),books=await (await app.request('/api/buoy/playbooks',{cookie:app.cookie})).json();return {tasks:snapshot.tasks,proposals:snapshot.proposals,definitions:books.definitions,runs:books.runs,outbound:app.outbound.length-ownNotices()}}
  // Buoy's own weekly mail tells the owner about last days to give notice. Anything else that leaves still counts.
  const ownNotices=()=>app.mails.filter(mail=>/^\d+ last days? to give notice (by|went by) /.test(mail.subject)&&JSON.stringify(mail.to)===JSON.stringify(['owner@example.test'])).length
  const before=await state(app),inert=await automation(),plan=await door.plan(input)
  assert.equal(plan.counts.mapped,20);assert.equal(plan.counts.rejected,0)
  assert.deepEqual(await state(app),before,'Review has no native effect')
  assert.deepEqual(plan.diagnostics.filter(row=>row.sourceId==='synthetic-buoy-1').map(row=>row.field).sort(),['Journey','Contact',...journeyPointers.map(pointer=>'Journey Definitions#synthetic-buoy-journey-1'+pointer)].sort(),'Every source element is explicitly retained and labelled unmapped')
  assert.equal((await door.send('apply',{planId:plan.planId,reviewedFingerprint:'0'.repeat(64)})).status,403)
  const job=await door.apply(plan);assert.equal((await door.apply(plan)).id,job.id)
  for(let n=1;n<=20;n++){
   const row=(await state(app)).find(row=>row.id===target('churnzero','synthetic-buoy-'+n))
   assert.equal(row.migrationJourneys.length,1)
   const draft=row.migrationJourneys[0]
   assert.equal(draft.state,'paused');assert.equal(draft.source,'churnzero');assert.equal(draft.sourceId,'synthetic-buoy-journey-1');assert.equal(draft.sourceAccountId,'synthetic-buoy-'+n)
   assert.equal(draft.name,'Synthetic renewal review');assert.deepEqual(draft.definition,journeyDefinition)
   assert.deepEqual(draft.steps,[{sourceId:'synthetic-buoy-step-1',position:0,definition:journeyDefinition.steps[0]},{sourceId:'synthetic-buoy-step-2',position:1,definition:journeyDefinition.steps[1]}])
   assert.deepEqual(draft.unmapped.map(row=>row.pointer),journeyPointers)
  }
  const imported=await state(app)
  assert.equal((await door.json('status',{planId:plan.planId})).job.id,job.id)
  assert.equal((await door.json('reconcile',{planId:plan.planId})).ok,true)
  await app.scheduled('0 * * * *',Date.parse('2027-03-01T12:00:00Z'))
  assert.deepEqual(await automation(),inert,'Import, replay, native reads and scheduled evaluation cannot execute a source task or webhook')
  assert.deepEqual((await state(app)).map(row=>row.migrationJourneys),imported.map(row=>row.migrationJourneys),'Scheduled evaluation preserves every paused draft')
  const current=imported.find(row=>row.id===target('churnzero','synthetic-buoy-1'))
  const body={id:current.id,name:current.name,renewalDate:current.renewalDate,noticeDays:current.noticeDays,renewalEvidence:current.renewalEvidence,billing:current.billing,support:current.support,revision:current.revision}
  assert.equal((await app.request('/api/buoy/accounts/'+current.id,{method:'PUT',cookie:app.cookie,body:{...body,migrationJourneys:[]}})).status,400,'Native writes cannot forge or enable imported drafts')
  await door.undo(plan);assert.deepEqual(await state(app),before)
  const structured=await door.plan(structureBundle(input))
  assert.equal(structured.counts.mapped,20);assert.equal(structured.counts.rejected,0)
  assert.deepEqual(await state(app),before,'Structured review remains a no-write plan')
  await door.apply(structured);assert.equal((await door.apply(structured)).state,'completed')
  const structuredAccounts=(await state(app)).filter(row=>!before.some(old=>old.id===row.id))
  assert.equal(structuredAccounts.length,20)
  for(const row of structuredAccounts){
   const draft=row.migrationJourneys[0]
   assert.equal(draft.state,'paused');assert.equal(draft.sourceId,'101')
   assert.deepEqual(draft.definition,structureDefinition)
   assert.deepEqual(draft.structure,expectedStructure,'Native milestones distinguish team tasks from customer achievements, preserving durations, progress and each flag')
   assert.deepEqual(draft.unmapped.map(row=>row.pointer),['','/IsActive','/IsSharedExternally','/Status','/Milestones/0/Achievements/0/Condition','/Milestones/0/Achievements/0/Condition/source'],'Source authority and unsupported criteria remain explicit, never inferred')
  }
  assert.equal((await door.json('reconcile',{planId:structured.planId})).ok,true)
  await app.scheduled('0 * * * *',Date.parse('2027-03-01T12:00:00Z'))
  assert.deepEqual(await automation(),inert,'Mapped task templates and customer achievements confer no operational or external authority')
  await door.undo(structured);assert.deepEqual(await state(app),before)
  const incomplete=structuredClone(structureDefinition)
  delete incomplete.ExpectedDuration;delete incomplete.Milestones[0].ProgressBottom
  delete incomplete.Milestones[0].Tasks[0].IsOptional
  const incompletePlan=await door.plan(journeyBundle(input,[incomplete],structureMapping));await door.apply(incompletePlan)
  const unavailable=(await state(app)).find(row=>row.id===current.id).migrationJourneys[0].structure
  assert.equal(unavailable.expectedDays,null);assert.equal(unavailable.milestones[0].progress.behindAfterDays,null);assert.equal(unavailable.milestones[0].tasks[0].optional,null,'Missing source configuration is unavailable, never an invented number or false flag')
  await door.undo(incompletePlan);assert.deepEqual(await state(app),before)
  const noMilestones={...structureDefinition,Milestones:[]}
  const noMilestonePlan=await door.plan(journeyBundle(input,[noMilestones],structureMapping));await door.apply(noMilestonePlan)
  assert.deepEqual((await state(app)).find(row=>row.id===current.id).migrationJourneys[0].structure,{...expectedStructure,milestones:[]},'A supplied empty milestone collection preserves an empty definition without inventing a step')
  await door.undo(noMilestonePlan);assert.deepEqual(await state(app),before)
  const wrongJourney=structuredClone(structureDefinition);wrongJourney.Milestones[0].JourneyId=999
  const wrongMilestone=structuredClone(structureDefinition);wrongMilestone.Milestones[0].Tasks[0].JourneyMilestoneId=999
  const duplicateStep=structuredClone(structureDefinition);duplicateStep.Milestones[0].Tasks.push(duplicateStep.Milestones[0].Tasks[0])
  const missingChildren=structuredClone(structureDefinition);delete missingChildren.Milestones[0].Achievements
  const invalidFlag=structuredClone(structureDefinition);invalidFlag.Milestones[0].Tasks[0].IsOptional='false'
  const invalidDuration={...structureDefinition,ExpectedDuration:-1}
  for(const definition of [wrongJourney,wrongMilestone,duplicateStep,missingChildren,invalidFlag,invalidDuration]){
   const refused=await door.plan(journeyBundle(input,[definition],structureMapping))
   assert.equal(refused.counts.mapped,0);assert.equal(refused.counts.rejected,20,'Invalid relationships, missing entity collections and ambiguous flags refuse the account')
   await door.json('undo',{planId:refused.planId})
  }
  for(const definitions of [['Journey label'],[{...journeyDefinition,steps:[]}],[{...journeyDefinition,steps:[journeyDefinition.steps[0],journeyDefinition.steps[0]]}],[journeyDefinition,journeyDefinition]]){
   const refused=await door.plan(journeyBundle(input,definitions))
   assert.equal(refused.counts.mapped,0);assert.equal(refused.counts.rejected,20,'Invalid definitions reject their accounts without silent source loss')
   await door.json('undo',{planId:refused.planId})
  }
  const empty=await door.plan(journeyBundle(input,[]));await door.apply(empty)
  assert.deepEqual((await state(app)).map(row=>row.migrationJourneys),Array.from({length:20},()=>[]),'Explicitly absent definitions remain absent')
  await door.undo(empty)
  const editedPlan=await door.plan(structureBundle(input));await door.apply(editedPlan)
  const semanticDrafts=structuredAccounts.find(row=>row.id===current.id).migrationJourneys
  const editable=(await state(app)).find(row=>row.id===current.id)
  assert.equal((await app.request('/api/buoy/accounts/'+current.id,{method:'PUT',cookie:app.cookie,body:{...body,name:'Synthetic journey owner edit',revision:editable.revision}})).status,200)
  assert.deepEqual((await state(app)).find(row=>row.id===current.id).migrationJourneys,semanticDrafts,'Ordinary edits retain draft custody')
  const credentialResponse=await app.request('/api/buoy/v1/tokens',{method:'POST',cookie:app.cookie,body:{scopes:['accounts.read','accounts.write'],accountIds:[current.id],requestsPerMinute:30,expiresDays:1}})
  assert.equal(credentialResponse.status,201);const credential=await credentialResponse.json()
  const documented=await (await app.request('/api/buoy/v1/openapi.json',{cookie:app.cookie})).json()
  const readable=await app.dispatch(new Request(app.origin+'/api/buoy/v1/accounts/'+current.id,{headers:{authorization:'Bearer '+credential.token}}))
  assert.equal(readable.status,200)
  const readBody=await readable.json(),validateRead=new Ajv2020({strict:false,validateFormats:false}).compile(documented.components.schemas.Account)
  assert.equal(validateRead(readBody),true,'The documented account read accepts retained paused journey custody: '+JSON.stringify(validateRead.errors))
  assert.deepEqual(readBody.migrationJourneys,semanticDrafts)
  const integrationUpdate=new Request(app.origin+'/api/buoy/v1/accounts/'+current.id,{method:'PUT',headers:{'content-type':'application/json',authorization:'Bearer '+credential.token,'idempotency-key':'synthetic-buoy-journey-edit'},body:JSON.stringify({...body,name:'Synthetic journey integration edit',revision:(await state(app)).find(row=>row.id===current.id).revision})})
  assert.equal((await app.dispatch(integrationUpdate)).status,200)
  assert.deepEqual((await state(app)).find(row=>row.id===current.id).migrationJourneys,semanticDrafts,'Integration edits retain exact paused draft custody')
  assert.equal((await door.send('undo',{planId:editedPlan.planId})).status,409,'Strict undo protects later owner work')
  assert.equal((await app.request('/api/buoy/accounts/'+current.id,{method:'DELETE',cookie:app.cookie,body:{confirmation:'Synthetic journey integration edit'}})).status,200)
  assert.equal((await door.send('reconcile',{planId:editedPlan.planId})).status,410)
  await assert.rejects(door.plan(input),/source_erased/,'Account erasure withdraws journey source custody and refuses replay')
 }finally{await app.close()}
})

test('MIGRATE-003 Totango account CSV and API pages reconcile twenty accounts through reviewed owner imports',async()=>{
 const app=await startWorker({clock:Date.parse('2026-10-25T12:00:00Z')}),scratch=await mkdtemp(join(tmpdir(),'buoy-totango-'))
 try {
  const before=await state(app),original='fixtures/move-in/totango/accounts.csv',prepared=join(scratch,'bundle.json')
  const columns={id:'Account ID',name:'Account Name',renewalDate:'Contract Renewal Date',noticeDays:'Notice Days',renewalEvidence:'Contract Reference',invoiceTotal:'Invoice Total',invoiceCurrency:'Invoice Currency',invoiceObservedAt:'Invoice Observed',invoiceDueDate:'Invoice Due',supportObservedAt:'Support Observed',supportReference:'Support Reference',openTickets:'Open Tickets',urgentTickets:'Urgent Tickets'}
  execFileSync(process.execPath,['src/buoy/migrate/cli.mjs','--source','totango','--input',original,'--output',prepared,'--columns',JSON.stringify(columns)])
  const input=JSON.parse(await readFile(prepared,'utf8')),bytes=await readFile(original)
  assert.equal(input.csv,bytes.toString('utf8'));assert.equal(input.originalSha256,createHash('sha256').update(bytes).digest('hex'))
  const door=client(app,'totango'),plan=await door.plan(input)
  assert.equal(plan.counts.mapped,20);assert.equal(plan.counts.rejected,0)
  assert.equal(plan.diagnostics.filter(d=>d.field==='Health Profile').length,20)
  assert.deepEqual(await state(app),before)
  assert.equal((await door.send('apply',{planId:plan.planId,reviewedFingerprint:'0'.repeat(64)})).status,403)
  assert.equal((await door.send('apply',{planId:plan.planId,reviewedFingerprint:plan.fingerprint},{cookie:undefined})).status,401)
  const job=await door.apply(plan);assert.equal((await door.apply(plan)).id,job.id)
  const accounts=await state(app);assert.equal(accounts.length,before.length+20)
  for(let n=1;n<=20;n++){
   const row=accounts.find(a=>a.id===target('totango','synthetic-buoy-'+n));assert.ok(row)
   assert.equal(row.name,'Synthetic Totango '+n);assert.equal(row.renewalDate,'2027-03-31');assert.equal(row.noticeDays,n);assert.equal(row.renewalEvidence,'synthetic-buoy-'+n)
   assert.deepEqual(row.billing,{observedAt:'2026-01-01',reference:'totango account synthetic-buoy-'+n,currency:'USD',totalMinor:n*100+25,creditsMinor:0,allocatedMinor:0,dueDate:'2026-01-31'})
   assert.deepEqual(row.support,{observedAt:'2026-01-01',reference:'synthetic-buoy-support-'+n,openTickets:n,urgentTickets:n%3})
  }
  assert.equal((await door.json('reconcile',{planId:plan.planId})).ok,true)
  const history=(await (await app.request('/api/operator/import-history',{cookie:app.cookie})).json()).history
  assert.equal(history.find(h=>h.planId===plan.planId).namespace,'buoy-migrate-totango-v1')
  assert.equal((await client(app,'csv').send('status',{planId:plan.planId})).status,404)
  await door.undo(plan);assert.deepEqual(await state(app),before)
  const malformed=await door.plan({...input,originalSha256:'0'.repeat(64)});assert.equal(malformed.counts.mapped,0);assert.match(malformed.rejected[0].reason,/digest/);await door.json('undo',{planId:malformed.planId})
  const mixed=await door.plan({...input,data:{accounts:[]}});assert.equal(mixed.counts.mapped,0);assert.match(mixed.rejected[0].reason,/second export representation/);await door.json('undo',{planId:mixed.planId})
  const invalidSupport={...input,csv:input.csv.replace('synthetic-buoy-support-1,1,1','synthetic-buoy-support-1,1,2')}
  invalidSupport.originalSha256=createHash('sha256').update(invalidSupport.csv).digest('hex')
  const rejected=await door.plan(invalidSupport);assert.equal(rejected.counts.mapped,19);assert.equal(rejected.counts.rejected,1);assert.match(rejected.rejected[0].reason,/urgentTickets cannot exceed openTickets/)
  await door.json('undo',{planId:rejected.planId})
  await totangoApiJourney({app,scratch,door,columns,state,before,target})
  await totangoReferenceJourney({app,scratch,input,door,state,before})
 }finally{await app.close();await rm(scratch,{recursive:true,force:true})}
})

test('MIGRATE-005 CSV mapping rejects bad rows and preserves exact money and source identities',async()=>{
 const app=await startWorker(),scratch=await mkdtemp(join(tmpdir(),'buoy-migrate-'))
 try {
  const csv='\uFEFF'+header+csvRow('synthetic-buoy-1')+csvRow('synthetic-buoy-2','31/03/2027','JPY','12')+csvRow('synthetic-buoy-3','31/03/2027','KWD','1.234')+csvRow('synthetic-buoy-4','31/02/2027')+csvRow('synthetic-buoy-5','31/03/2027','USD','1.001')+csvRow('synthetic-buoy-6','31/03/2027','BAD')+csvRow('synthetic-buoy-7')+csvRow('synthetic-buoy-7')
  const input=join(scratch,'source.csv'),output=join(scratch,'bundle.json')
  await writeFile(input,csv)
  execFileSync(process.execPath,['src/buoy/migrate/cli.mjs','--source','csv','--input',input,'--output',output,'--date-order','day-first','--columns',JSON.stringify(bundle(csv).columns)])
  const prepared=JSON.parse(await readFile(output,'utf8'))
  assert.equal(prepared.csv,csv);assert.equal(prepared.originalSha256,createHash('sha256').update(await readFile(input)).digest('hex'))
  const door=client(app,'csv'),before=await state(app),plan=await door.plan(prepared)
  assert.equal(plan.counts.mapped,3);assert.equal(plan.counts.rejected,5)
  assert.ok(plan.rejected.some(r=>/Duplicate source ID/.test(r.reason)))
  assert.deepEqual(await state(app),before)
  await door.apply(plan)
  const accounts=await state(app)
  for(const [id,currency,totalMinor] of [['synthetic-buoy-1','USD',1234],['synthetic-buoy-2','JPY',12],['synthetic-buoy-3','KWD',1234]]) {
   const row=accounts.find(a=>a.id===target('csv',id));assert.ok(row);assert.equal(row.billing.currency,currency);assert.equal(row.billing.totalMinor,totalMinor);assert.equal(row.renewalDate,'2027-03-31')
  }
  assert.equal(accounts.length,before.length+3)
  assert.equal((await door.json('reconcile',{planId:plan.planId})).ok,true)
  await door.undo(plan);assert.deepEqual(await state(app),before)
  const bad=await door.plan({...prepared,originalSha256:'0'.repeat(64)})
  assert.equal(bad.counts.mapped,0);assert.match(bad.rejected[0].reason,/digest/)
  assert.equal((await door.json('undo',{planId:bad.planId})).state,'cancelled')
  const malformed=await door.plan(bundle(header+'"unterminated'))
  assert.equal(malformed.counts.mapped,0);assert.match(malformed.rejected[0].reason,/Unclosed/)
  assert.equal((await door.json('undo',{planId:malformed.planId})).state,'cancelled')
  const large=await door.plan(bundle(header+Array.from({length:2000},(_,i)=>csvRow('synthetic-buoy-'+i,i<3?'31/03/2027':'31/02/2027')).join('')))
  assert.equal(large.counts.input,2000);assert.equal(large.counts.mapped,3);assert.equal(large.counts.rejected,1997)
  assert.deepEqual(await state(app),before,'A 2000-row preview changes no native records')
  await door.json('undo',{planId:large.planId})
  await churnzeroJourney({app,scratch,client,state,target})
 } finally {await app.close();await rm(scratch,{recursive:true,force:true})}
})

test('MIGRATE-003 and MIGRATE-005 existing Imports screen reviews migration bundles at 1440 and 390',async()=>{
 const app=await startWorker({clock:Date.parse('2026-10-27T12:00:00Z')}),browser=await chromium.launch({headless:true,...(process.env.BUOY_CHROMIUM_PATH?{executablePath:process.env.BUOY_CHROMIUM_PATH}:{}),args:['--no-sandbox','--use-mock-keychain','--password-store=basic']})
 const evidence=process.env.EVIDENCE_DIR??'../evidence/migrate';await mkdir(evidence,{recursive:true})
 try {
  for(const width of [Number(process.env.BUOY_MIGRATION_PROOF_WIDTH??1440)]) for(const source of (process.env.BUOY_MIGRATION_PROOF_SOURCE?[process.env.BUOY_MIGRATION_PROOF_SOURCE]:['csv','totango','totango-api','churnzero'])) {
   const context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true})
   try {
    await context.addCookies(app.cookie.split('; ').map(pair=>{const[name,...value]=pair.split('=');return{name,value:value.join('='),url:app.origin}}))
    const page=await context.newPage(),before=await state(app)
    await page.goto(app.origin+'/app/imports',{waitUntil:'networkidle'})
    await page.waitForFunction(()=>!document.getElementById('import-settings-fields').disabled)
    const raw={...bundle(header+csvRow('synthetic-buoy-'+width)+csvRow('synthetic-buoy-invalid','31/02/2027')),source}
    const churnzeroCsv=source==='churnzero'?await readFile('fixtures/move-in/churnzero/accounts.csv','utf8'):undefined
    const badChurnzero=churnzeroCsv?.split('\r\n')[1].replace('synthetic-buoy-1,','synthetic-buoy-invalid,').replace('2027-03-31','2027-02-31')+'\r\n'
    const input=source==='totango-api'?apiBrowserBundle(raw):source==='churnzero'?{format:'buoy-migration-v1',source,dateOrder:'iso',columns:{...churnzeroColumns,...churnzeroHealthColumns},csv:churnzeroCsv+badChurnzero,originalSha256:createHash('sha256').update(churnzeroCsv+badChurnzero).digest('hex')}:raw
    if(source==='totango'||source==='totango-api')input.references=referenceFiles()
    if(source==='churnzero')Object.assign(input,structureBundle(input))
    await page.setInputFiles('#import-bundle',{name:'synthetic-buoy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))})
    await page.getByRole('button',{name:'Upload and review',exact:true}).click()
    await page.locator('#import-review').waitFor({state:'visible'})
    await page.waitForFunction(()=>!document.getElementById('import-confirmed').disabled)
    assert.match(await page.locator('#import-rejections').innerText(),/real calendar date/)
    if(width===1440&&input.references){const diagnostics=await page.locator('#import-diagnostics').innerText();assert.match(diagnostics,/definitions.json#\/actions\/1\/configuration\/a ~1 b~0c/);assert.match(diagnostics,/categories.json#\/associations\/0/);assert.match(diagnostics,/no playbook or automation is created/)}
    assert.deepEqual(await state(app),before)
    const proof=async stage=>{assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Import remains within viewport');await scan(page,`Migration ${source} ${stage} ${width}`);await page.screenshot({path:join(evidence,`migration-${source}-${stage}-${width}.png`),fullPage:true})}
    // This screen uses text-labelled controls throughout; any future symbolic control must supply a tooltip.
    assert.deepEqual(await page.locator('#work button, #work a').evaluateAll(nodes=>nodes.filter(n=>!n.textContent.trim()&&!n.querySelector('img[alt]')).map(n=>n.outerHTML)),[])
    if(source==='churnzero')for(const field of ['Journey','Contact'])assert.ok((await page.locator('#import-diagnostics').innerText()).includes(field))
    await proof('review')
    await page.getByLabel('I reviewed this plan and approve the changes for this fingerprint.',{exact:true}).check()
    await page.getByRole('button',{name:'Apply reviewed import',exact:true}).click()
    const ready=async title=>page.waitForFunction(expected=>document.getElementById('import-result-title').textContent===expected&&!document.getElementById('import-status').disabled,title)
    await ready('Import completed');assert.equal((await state(app)).length,before.length+(source==='churnzero'?20:1))
    const selectedPlanId=await page.evaluate(()=>sessionStorage.getItem('buoy:import:plan'))
    assert.ok(selectedPlanId)
    if(source==='churnzero'){
     const accountId=target(source,'synthetic-buoy-1')
     const detail=await context.newPage();await detail.goto(app.origin+'/app/accounts/'+accountId,{waitUntil:'networkidle'})
     assert.equal(await detail.locator('#imported-health [data-imported-score]').innerText(),'4')
     assert.equal(await detail.locator('#imported-health [data-imported-factor="usage"]').innerText(),'1')
     assert.equal(await detail.locator('#imported-health [data-imported-factor="engagement"]').innerText(),'19')
     const journeys=detail.locator('#imported-journeys')
     await journeys.waitFor({state:'visible'})
     for(const text of ['Paused imported journeys','Synthetic onboarding','Paused','Requirements','Configuration','Synthetic welcome call','Synthetic first login'])assert.ok((await journeys.innerText()).includes(text),'The imported journey shows '+text)
     await journeys.scrollIntoViewIfNeeded()
     await detail.screenshot({path:join(evidence,'migration-churnzero-journeys-'+width+'.png'),fullPage:true})
     await detail.locator('[data-open="account-source-details"]').click()
     const retained=JSON.parse(await detail.locator('#account-source-details pre').innerText())
     assert.deepEqual(retained.migrationHealth,{source:'churnzero',sourceId:'synthetic-buoy-1',score:4,factors:{usage:1,engagement:19},fields:{score:'ChurnScore',factors:'ChurnScore Factors'}})
     assert.equal(retained.migrationJourneys.length,1);assert.equal(retained.migrationJourneys[0].state,'paused');assert.deepEqual(retained.migrationJourneys[0].definition,structureDefinition);assert.deepEqual(retained.migrationJourneys[0].structure,expectedStructure)
     await scan(detail,`ChurnZero retained health ${width}`)
     assert.deepEqual(await detail.locator('#work button, #work a').evaluateAll(nodes=>nodes.filter(n=>!n.textContent.trim()&&!n.querySelector('img[alt]')).map(n=>n.outerHTML)),[])
     assert.equal(await detail.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
     await detail.screenshot({path:join(evidence,`migration-churnzero-health-${width}.png`),fullPage:true})
     await detail.goto(app.origin+'/app',{waitUntil:'networkidle'})
     await detail.locator('#scorecard-configure > summary').click()
     await detail.getByLabel('Scorecard name',{exact:true}).fill(churnzeroScorecard.name)
     await detail.getByLabel('At risk below (0–100)',{exact:true}).fill('40');await detail.getByLabel('Healthy at or above (0–100)',{exact:true}).fill('75')
     for(const [index,measure]of churnzeroScorecard.measures.entries()){
      await detail.locator('#scorecard-measure-'+index+' > summary').click()
      await detail.getByLabel('Name for measure '+(index+1),{exact:true}).fill(measure.name)
      await detail.getByLabel('Input for measure '+(index+1),{exact:true}).selectOption(measure.field)
      for(const [label,key]of [['Minimum','min'],['Maximum','max'],['Weight','weight']])await detail.getByLabel(label+' for measure '+(index+1),{exact:true}).fill(String(measure[key]))
     }
     await detail.getByRole('button',{name:'Preview scorecard',exact:true}).click()
     await detail.locator('#scorecard-preview').waitFor({state:'visible'})
     const previewText=await detail.locator('#scorecard-preview').innerText()
     for(const value of ['observed value 4','observed value 1','observed value 19','untracked','churnzero account synthetic-buoy-1'])assert.ok(previewText.includes(value))
     assert.equal((await state(app)).find(row=>row.id===accountId).health.scorecard,undefined,'Native preview grants no published scoring authority')
     assert.equal(await detail.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
     await detail.screenshot({path:join(evidence,`migration-churnzero-scorecard-preview-${width}.png`),fullPage:true});await detail.close()
    }
    await proof('completed')
    await page.reload({waitUntil:'networkidle'});await ready('Import completed')
    if(source==='churnzero'){
     await page.evaluate(()=>{sessionStorage.removeItem('buoy:import:plan');sessionStorage.removeItem('buoy:import:plan:source')})
     await page.reload({waitUntil:'networkidle'})
     await page.locator('button[data-import-plan="'+selectedPlanId+'"]').click();await ready('Import completed')
     assert.equal(await page.evaluate(()=>sessionStorage.getItem('buoy:import:plan')),selectedPlanId,'History reopens the intended import even when approval timestamps tie')
    }
    await page.getByRole('button',{name:'Reconcile native records',exact:true}).click()
    await page.locator('#import-reconciliation').waitFor({state:'visible'})
    assert.equal(await page.locator('#import-reconcile-summary').innerText(),'Native records reconcile with this import.')
    await proof('reconciled')
    await page.getByRole('button',{name:'Undo import',exact:true}).click();await ready('Import undone')
    assert.deepEqual(await state(app),before);await proof('undone')
   } finally {await context.close()}
  }
  assert.deepEqual(failures,[])
  // scan independently measures every text foreground against the painted gradient.
  for(const entry of manual)for(const rule of entry.rules)assert.equal(rule.id,'color-contrast','Every other incomplete accessibility check remains a failure')
 } finally {await browser.close();await app.close()}
})
test('IMPORT-001 AGENT-001 an agent prepares and proves a move of 120 customers that the owner approves once',()=>moveInJourney())
test('MIGRATE-005 AGENT-001 a sheet brings its people, prices, remarks and every wish for no mail',()=>sheetJourney())
