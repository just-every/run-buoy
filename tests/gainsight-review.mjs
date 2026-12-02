import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { importClient } from './import-door-client.mjs'
import { startWorker } from './worker.mjs'

const companies = 'GSID,Name,Renewal Date,Notice Days,Renewal Evidence\nC1,Company One,2028-03-04,45,Order 17\n'
const person = 'GSID,Name\nP1,Person One\n'
const membership = 'GSID,Person ID,Company ID,Active\nM1,P1,C1,true\n'
const timeline = 'GSID,Company ID,Subject,Activity Date,Source\nT1,C1,Renewal review,2027-06-10,Company\n'
const bundle = (tables) => ({format:'buoy-gainsight-csv-v1', tables:Object.entries(tables).map(([entity,csv]) =>
  ({entity, csv, sha256:createHash('sha256').update(csv).digest('hex')}))})
const initial = {Company:companies, Person:person, 'Company Person':membership, 'Activity Timeline':timeline}

async function review(run) {
  const app = await startWorker()
  try {
    const door = importClient((path, options) => app.request(path, {...options, headers:{'x-buoy-import-source':'gainsight'}}), app.cookie)
    await run(app, door)
  } finally { await app.close() }
}

export function gainsightReview() {
  test('Gainsight catch-up refuses incomplete replacement of contact affiliations and account history', () => review(async (app, door) => {
    const first = await door.plan(bundle(initial))
    await door.apply(first)
    for (const input of [
      bundle({Company:companies, Person:person, 'Activity Timeline':timeline}),
      bundle({Company:companies, Person:person, 'Company Person':membership}),
      Buffer.from(companies),
    ]) {
      const result = await door.send('plan', {uploadId:await door.upload(input), catchup:true})
      assert.equal(result.status,409)
      assert.equal((await result.json()).error,'gainsight_incomplete_catchup')
    }
    assert.equal((await door.json('reconcile',{planId:first.planId})).ok,true)
  }))

  test('Gainsight review counts a native edit conflict and each affected child as refused', () => review(async (app, door) => {
    await door.apply(await door.plan(bundle(initial)))
    const { accounts:[account] } = await (await app.request('/api/buoy/state',{cookie:app.cookie})).json()
    const edited = await app.request('/api/buoy/accounts/'+account.id,{method:'PUT',cookie:app.cookie,
      body:{revision:account.revision, name:'Native edit', renewalDate:account.renewalDate,
        renewalEvidence:account.renewalEvidence, noticeDays:account.noticeDays, billing:null, support:null}})
    assert.equal(edited.status,200)
    for (const csv of [companies.replace('Order 17','Order 18'), companies]) {
      const plan = await door.plan(bundle({...initial,Company:csv}),true)
      assert.deepEqual(plan.sourceReview.entities.Company,{input:1,carried:0,rejected:1})
      assert.deepEqual(plan.sourceReview.entities['Activity Timeline'],{input:1,carried:0,rejected:1})
      assert.ok(plan.rejected.some(row=>row.sourceId==='T1' && row.reason))
      await door.json('undo',{planId:plan.planId})
    }
  }))

  test('Gainsight standalone CSV counts every repeated company row', () => review(async (app, door) => {
    const plan = await door.plan(Buffer.from(companies+'C1,Company Two,2028-03-04,45,Order 19\n'))
    assert.deepEqual(plan.sourceReview.entities?.Company,{input:2,carried:0,rejected:2})
    assert.equal(plan.counts.mapped,0)
  }))

  test('Gainsight source columns stay outside the renewal reader grant', () => review(async (app, door) => {
    await door.apply(await door.plan(bundle(initial)))
    const issued = await app.request('/api/buoy/agent-tokens',{method:'POST',cookie:app.cookie,
      body:{label:'Renewal reader',scopes:['renewals.list'],dataClasses:['account','billing','support','sentiment']}})
    assert.equal(issued.status,201)
    const {token} = await issued.json()
    const name = 'buoy.renewals.list'
    const result = await app.request('/mcp',{method:'POST',token,
      headers:{'MCP-Protocol-Version':'2025-11-25','Mcp-Method':'tools/call','Mcp-Name':name},
      body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{}}}})
    assert.equal(result.status,200)
    const reply = await result.json()
    const [record] = reply.result.structuredContent.accounts
    assert.equal(record.name,'Company One')
    assert.equal(Object.hasOwn(record,'migrationGainsight'),false)
  }))

  test('Gainsight accepts a header-only optional dataset and reports zero input rows', () => review(async (app, door) => {
    const plan = await door.plan(bundle({Company:companies,Person:'GSID,Name\n'}))
    assert.deepEqual(plan.sourceReview.entities.Person,{input:0,carried:0,rejected:0})
    assert.equal(plan.counts.mapped,1)
    await door.apply(plan)
    assert.equal((await door.json('reconcile',{planId:plan.planId})).ok,true)
  }))

  test('Gainsight checks remaining account capacity before offering a fingerprint', () => review(async (app, door) => {
    await app.db.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<500)
      INSERT INTO buoy_accounts(id,document,revision,created_at)
      SELECT 'existing-'||i,json_object('id','existing-'||i,'name','Existing '||i,'renewalDate','2028-01-01',
      'noticeDays',30,'renewalEvidence','Order','billing',NULL,'support',NULL),'original','2026-12-01' FROM n`).run()
    const result = await door.send('plan',{uploadId:await door.upload(bundle(initial))})
    assert.equal(result.status,409)
    const body = await result.json()
    assert.equal(body.error,'gainsight_account_capacity')
    assert.equal(body.details.available,0)
    assert.equal(body.details.required,1)
    assert.equal((await app.db.prepare('SELECT count(*) AS n FROM buoy_accounts').first()).n,500)
  }))

  test('Gainsight checks remaining contact capacity before offering a fingerprint', () => review(async (app, door) => {
    await app.db.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<10000)
      INSERT INTO buoy_customer_people(id,kind,name,revision,created_at)
      SELECT 'existing-'||i,'contact','Existing '||i,'original','2026-12-01' FROM n`).run()
    const result = await door.send('plan',{uploadId:await door.upload(bundle(initial))})
    assert.equal(result.status,409)
    const body = await result.json()
    assert.equal(body.error,'gainsight_contact_capacity')
    assert.equal(body.details.available,0)
    assert.equal(body.details.required,1)
  }))

  test('Gainsight strict undo preserves a subsequent trust proposal linked to a contact', () => review(async (app, door) => {
    const baseline = await door.plan(bundle({Company:companies}))
    await door.apply(baseline)
    const next = await door.plan(bundle({Company:companies,Person:person}),true)
    await door.apply(next)
    const {records:[contact]} = await (await app.request('/api/buoy/customer-people',{cookie:app.cookie})).json()
    const {accounts:[account]} = await (await app.request('/api/buoy/state',{cookie:app.cookie})).json()
    await app.db.prepare(`INSERT INTO buoy_trust_proposals(id,account_id,kind,evidence,fingerprint,status,prepared_by,prepared_at)
      VALUES('review',?,'mapping',?,'reviewed','prepared','reviewer','2027-06-01')`)
      .bind(account.id,JSON.stringify({evidence:{claim:{personId:contact.id}}})).run()
    const undo = await door.send('undo',{planId:next.planId})
    assert.equal(undo.status,409)
    assert.ok(await app.db.prepare("SELECT id FROM buoy_trust_proposals WHERE id='review'").first())
    assert.ok(await app.db.prepare('SELECT id FROM buoy_customer_people WHERE id=?').bind(contact.id).first())
  }))
}
