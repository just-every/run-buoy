import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {aiFixture} from './ai-journey.mjs'

// Bind each link to the reader's account revision and the exact quoted field.
export function sponsorEvidence(account, field, value) {
 const quote = JSON.stringify(value)
 const revision = account.revision + ':' + createHash('sha256').update(quote).digest('hex')
 const citation = '/api/buoy/ai/evidence/' + encodeURIComponent(account.id) + '/' + field + '?revision=' + encodeURIComponent(revision)
 return {accountId: account.id, accountName: account.name, field, revision, value, quote, citation}
}

export function assertSponsorDestination(location, origin, expected) {
 const url = new URL(location)
 // Decode once so %3A and : agree, while duplicate or double-encoded revisions fail.
 assert.deepEqual([...url.searchParams], [['revision', expected.revision]])
 url.search = ''
 assert.equal(url.href, origin + '/api/buoy/ai/evidence/' + encodeURIComponent(expected.accountId) + '/' + expected.field)
}

export async function aiRenewalSponsorJourney() {
 const clock = Date.parse('2026-12-01T12:00:00Z')
 const {app, api, call, configure, sent} = await aiFixture({clock})
 const question = 'Which renewals next quarter have no executive sponsor?'
 const input = {question}
 try {
  assert.equal((await call('/ai/questions', 'POST', input)).status, 403)
  assert.equal((await app.request('/api/buoy/ai/questions', {method: 'POST', body: input})).status, 401)
  await configure({provider: 'compatible', classes: []})

  const email = 'renewal-reader@example.test'
  await app.request('/auth/invite', {method: 'POST', cookie: app.cookie, body: {email, displayName: 'Scoped renewal reader', role: 'member'}})
  const cookie = await app.signIn(email)
  const owner = (await api('/state')).operator.id
  const reader = (await api('/state', 'GET', undefined, cookie)).operator.id
  const accounts = [
   ['before', 'December renewal', '2026-12-31'],
   ['first', 'January opening day', '2027-01-01'],
   ['sponsored', 'Sponsored renewal', '2027-01-02'],
   ['outside', 'Other portfolio renewal', '2027-02-01'],
   ['unknown', 'Unreviewed stakeholder roles', '2027-03-01'],
   ['last', 'March closing day', '2027-03-31'],
   ['after', 'April opening day', '2027-04-01'],
  ]
  const key = suffix => 'sponsor-' + suffix
  for (const [suffix, name, renewalDate] of accounts) {
   await api('/accounts', 'POST', {id: key(suffix), name, renewalDate, renewalEvidence: 'Recorded renewal', noticeDays: 30, billing: null, support: null})
   if (suffix !== 'outside') await api('/accounts/' + key(suffix) + '/owner', 'PUT', {ownerId: reader})
  }
  const contact = await api('/customer-people', 'POST', {name: 'Private stakeholder name', kind: 'contact', accountIds: accounts.map(([suffix]) => key(suffix)), source: 'Reviewed contacts'})
  async function assignRole(suffix, role) {
   const path = '/accounts/' + key(suffix) + '/hierarchy'
   const {account} = await api(path)
   await api(path, 'PUT', {revision: account.revision, kind: 'account', parentId: null,
    accountExecutiveId: null, executiveSponsorId: owner, supportOwnerId: null,
    stakeholders: [{personId: contact.id, roles: [role]}], source: 'Reviewed stakeholder roles'})
  }
  for (const [suffix] of accounts.filter(([suffix]) => suffix !== 'unknown')) {
   await assignRole(suffix, suffix === 'sponsored' ? 'executive-sponsor' : 'champion')
  }

  const ask = (body, session = cookie) => api('/ai/questions', 'POST', body, session)
  const ids = rows => rows.map(row => row.id)
  assert.deepEqual(ids((await ask(input, app.cookie)).claims), ['first', 'outside', 'last'].map(key))
  const assignReader = async roleId => await api('/roles/assignments', 'PUT', {revision: (await api('/roles')).revision, personId: reader, roleId, scope: {kind: 'own'}})
  let answer
  for (const role of ['csm', 'support']) {
   await assignReader(role)
   answer = await ask(input)
   assert.equal(answer.kind, 'renewal-sponsors')
   assert.equal(answer.quarter, '2027-Q1')
   assert.deepEqual(ids(answer.claims), ['first', 'last'].map(key))
   assert.deepEqual(ids(answer.unavailable), ['unknown'].map(key))
   assert.doesNotMatch(JSON.stringify(answer), /Other portfolio renewal|Sponsored renewal|Private stakeholder name/)
   const scoped = await api('/state', 'GET', undefined, cookie)
   for (const row of [...answer.claims, ...answer.unavailable]) {
    const account = scoped.accounts.find(account => account.id === row.id)
    assert.deepEqual(row.citations.map(source => source.field), ['renewal', 'stakeholders'])
    assert.deepEqual(row.citations.map(source => source.value), [{renewalDate: row.renewalDate}, {executiveSponsor: row.stakeholderStatus}])
    for (const citation of row.citations) {
     assert.deepEqual(citation, sponsorEvidence(account, citation.field, citation.value))
     const response = await app.request(citation.citation, {cookie})
     assert.equal(response.status, 200)
     assert.deepEqual((await response.json()).source, citation)
    }
   }
  }
  assert.deepEqual(ids((await ask({question: 'Which Q4 renewals have no executive contact?'})).claims), [key('before')])
  assert.deepEqual(ids((await ask({...input, accountId: key('last')})).claims), [key('last')])
  assert.deepEqual((await ask({...input, accountId: key('sponsored')})).claims, [])
  assert.equal((await call('/ai/questions', 'POST', {...input, accountId: key('outside')}, cookie)).status, 404)

  const page = await app.request('/app/ai', {cookie})
  assert.match(await page.text(), /<button type="submit">Which renewals next quarter have no executive sponsor\?<\/button>/)
  const pageResult = await app.dispatch(new Request(app.origin + '/app/ai', {method: 'POST',
   headers: {origin: app.origin, cookie, 'x-buoy-test-time': String(clock)}, body: new URLSearchParams({action: 'question', question})}))
  assert.equal(pageResult.status, 200)
  const html = await pageResult.text()
  assert.match(html, /No executive sponsor recorded[\s\S]*January opening day[\s\S]*March closing day[\s\S]*Stakeholder evidence unavailable[\s\S]*Unreviewed stakeholder roles/)
  assert.doesNotMatch(html, /Other portfolio renewal|Private stakeholder name/)
  for (const row of [...answer.claims, ...answer.unavailable]) {
   for (const citation of row.citations) assert.ok(html.includes(`href="${citation.citation}"`))
  }

  await configure({enabled: false})
  assert.equal((await call('/ai/questions', 'POST', input, cookie)).status, 403)
  for (const citation of answer.claims[0].citations) {
   assert.equal((await app.request(citation.citation, {cookie})).status, 403, citation.field + ' evidence respects AI disablement')
  }
  await configure({provider: 'compatible', classes: []})

  const priorStakeholders = answer.claims[0].citations[1].citation
  await assignRole('first', 'executive-sponsor')
  assert.equal((await app.request(priorStakeholders, {cookie})).status, 409)
  assert.deepEqual(ids((await ask(input)).claims), [key('last')])
  await assignReader('sales')
  for (const citation of answer.claims[1].citations) assert.equal((await app.request(citation.citation, {cookie})).status, 404)
  assert.deepEqual((await ask(input)).unavailable, [])
  assert.deepEqual(sent, [])
  assert.deepEqual((await api('/ai')).costs, [])
 } finally { await app.close() }
}
