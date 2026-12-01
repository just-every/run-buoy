import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {startWorker} from './worker.mjs'

export async function meetingCitationJourney({browser} = {}) {
 const on = '2026-10-15', app = await startWorker({clock: Date.parse(on+'T12:00:00Z')})
 const request = (path, method='GET', body, cookie=app.cookie, headers) => app.request('/api/buoy'+path, {method, body, cookie, headers})
 const api = async (...args) => {
  const res = await request(...args)
  assert.ok(res.ok, await res.clone().text())
  return res.json()
 }
 const form = (path, fields) => app.dispatch(new Request(app.origin+path, {
  method:'POST', headers:{origin:app.origin, cookie:app.cookie}, body:new URLSearchParams(fields),
 }))
 const a = 'synthetic-meeting-a', b = 'synthetic-meeting-b', name = 'Tidewell example'
 const accountPath = '/accounts/'+a
 const state = () => api('/state')
 const revision = async () => (await state()).accounts.find(row => row.id === a).revision
 const review = async id => api('/reviews?id='+id)
 let context
 try {
  for (const [id, label] of [[a,name],[b,'Other example']]) {
   await api('/accounts','POST',{id,name:label,renewalDate:'2026-12-31',noticeDays:30,renewalEvidence:'Synthetic order',billing:null,support:null})
  }
  const person = await api('/customer-people','POST',{kind:'contact',name:'Synthetic attendee',accountIds:[a],source:'Reviewed roster'})
  const {id:deck} = await api('/reviews','POST',{kind:'QBR',name:'Synthetic sponsor review',accountId:a})
  const {selected} = await review(deck)
  await api('/reviews/'+deck+'/review','POST',{revision:selected.revision,confirmation:'reviewed'})
  async function held(evidence) {
   return api('/reviews/'+deck+'/meetings','POST',{revision:selected.revision,accountRevision:await revision(),
    operationKey:randomUUID(),heldOn:on,evidence,followups:[]})
  }
  await held('First sponsor meeting')
  const meeting = await held('Second sponsor meeting')
  const attach = accountPath+'/meetings/'+meeting.id+'/citations'
  const omitted = 'Private side conversation', quote = '  Sponsor: send the <pilot> checklist.  '
  const input = {operationKey:randomUUID(),source:'Synthetic Zoom notes Z-17',consent:'confirmed',
   excerpt:['', quote, omitted, 'CSM: Thursday works.'].join('\r\n'),lineNumbers:[4,2],title:'Send pilot checklist',dueDate:'2026-10-22'}
  const decision = accountPath+'/meeting-citations/'+input.operationKey+'/decision'
  for (const changed of [{consent:'unknown'},{lineNumbers:[0]},{lineNumbers:[5]},{lineNumbers:[]},{lineNumbers:[2,2]}]) {
   assert.equal((await request(attach,'POST',{...input,...changed})).status,400)
  }
  assert.equal((await request(attach.replace(accountPath,'/accounts/'+b),'POST',input)).status,404)
  assert.deepEqual((await review(deck)).citations,[])
  const email = 'example-meeting-member@example.test'
  await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email,displayName:'Meeting member',role:'member'}})
  const member = await app.signIn(email)
  for (const [path,body] of [[attach,input],[decision,{action:'approve'}]]) {
   assert.equal((await request(path,'POST',body,null)).status,401)
   assert.equal((await request(path,'POST',body,member)).status,403)
   assert.equal((await request(path,'POST',body,app.cookie,{origin:'https://elsewhere.invalid'})).status,403)
  }
  const reviewPage = '/app/reviews?review='+deck, accountPage='/app'+accountPath
  const fields = {...input, lineNumbers:'2,4', id:deck, accountId:a, meetingId:meeting.id, action:'meeting-cite'}
  const attached = await form(reviewPage, fields)
  assert.equal(attached.status,303)
  const timeline = attached.headers.get('location')
  assert.equal(new URL(timeline,app.origin).searchParams.get('activityEntry'),'meeting-citation:'+input.operationKey)
  assert.equal((await api(attach,'POST',input)).id,input.operationKey)
  assert.equal((await request(attach,'POST',{...input,source:'Different source'})).status,409)
  const stored = (await review(deck)).citations
  assert.equal(stored.length,1)
  assert.deepEqual(stored[0].lines,[{number:2,text:quote},{number:4,text:'CSM: Thursday works.'}])
  assert.equal(stored[0].recordedBy,(await state()).operator.id)
  assert.equal(stored[0].consent,'confirmed')
  assert.equal(stored[0].source,input.source)
  assert.equal(stored[0].meetingId,meeting.id)
  const citationEntry = 'meeting-citation:'+input.operationKey
  assert.equal((await api(accountPath+'/activity?entry='+citationEntry,'GET',undefined,member)).records.length,0)
  const lookup = '/search?q='+encodeURIComponent(input.source)
  assert.deepEqual((await api(lookup)).results.map(r=>[r.id,r.accountIds]),[[citationEntry,[a]]])
  assert.deepEqual((await api(lookup,'GET',undefined,member)).results,[])
  assert.equal((await state()).tasks.length,0)
  const pending = await api(accountPath+'/activity?kind=meeting-follow-up-pending')
  assert.equal(pending.records.length,1)
  const citationLink = pending.records[0].href
  const activityHtml = await (await app.request(timeline,{cookie:app.cookie})).text()
  assert.ok(activityHtml.includes('href="'+citationLink+'"'))
  assert.match(activityHtml,/>Approve follow-up</)
  assert.match(activityHtml,/Lines 2, 4/)
  assert.ok(!(await api('/accounts/'+b+'/activity')).records.some(r=>r.href===citationLink))
  const destination = new URL(citationLink,app.origin)
  const meetingHtml = await (await app.request(destination.pathname+destination.search,{cookie:app.cookie})).text()
  const target = meetingHtml.split('id="meeting-'+meeting.id+'"')[1]
  assert.ok(target?.includes('id="'+destination.hash.slice(1)+'"'))
  assert.ok(target.includes('value="2"><span class="meeting-quote">  Sponsor: send the &lt;pilot&gt; checklist.  </span>'))
  assert.ok(!meetingHtml.includes(omitted))
  assert.equal((await request(decision.replace(accountPath,'/accounts/'+b),'POST',{action:'approve'})).status,404)
  assert.equal((await request(decision,'POST',{action:'approve',accountRevision:'outdated'})).status,409)
  const accountRevision = await revision()
  const approval = {action:'meeting-follow-up',citationId:input.operationKey,decision:'approve',accountRevision}
  const [first, second] = await Promise.all([form(accountPage,approval),form(accountPage,approval)])
  assert.ok([first.status,second.status].includes(303))
  assert.ok([first.status,second.status].every(status=>[303,409].includes(status)))
  const replay = await api(decision,'POST',{action:'approve',accountRevision})
  const approvedMeeting = await (await app.request(reviewPage,{cookie:app.cookie})).text()
  assert.match(approvedMeeting.split('id="meeting-'+meeting.id+'"')[1], /1 approved follow-up task\./)
  const tasks = (await state()).tasks
  assert.deepEqual(tasks.map(t=>[t.id,t.accountId,t.title,t.dueDate]),[[replay.taskId,a,input.title,input.dueDate]])
  assert.equal((await api(accountPath+'/activity?kind=meeting-follow-up-approved')).records[0].href,citationLink)
  assert.equal((await request(decision,'POST',{action:'discard'})).status,409)
  const discard = await api(attach,'POST',{...input,operationKey:randomUUID()})
  await api(accountPath,'PUT',{revision:await revision(),name,renewalDate:'2027-01-31',noticeDays:30,
   renewalEvidence:'Updated synthetic order',billing:null,support:null})
  const refreshedRevision = await revision()
  const staleDecision = accountPath+'/meeting-citations/'+discard.id+'/decision'
  assert.equal((await request(staleDecision,'POST',{action:'approve',accountRevision:refreshedRevision})).status,409,
   'Reloading after a source refresh cannot authorize an earlier proposal')
  const staleTimeline = await (await app.request(accountPage+'?activityEntry=meeting-citation:'+discard.id,{cookie:app.cookie})).text()
  assert.doesNotMatch(staleTimeline,/>Approve follow-up</)
  assert.match(staleTimeline,/>Discard follow-up</)
  assert.equal((await state()).tasks.length,1)
  await api(accountPath+'/meeting-citations/'+discard.id+'/decision','POST',{action:'discard'})
  assert.equal((await request(attach,'POST',{...input,operationKey:discard.id})).status,409,'A delayed attach cannot restore discarded text')
  assert.equal((await review(deck)).citations.length,1)

  if (browser) {
   context = await browser.newContext({ignoreHTTPSErrors:true})
   await context.addCookies(app.cookie.split('; ').map(pair=>{const [name,...rest]=pair.split('=');return {name,value:rest.join('='),url:app.origin}}))
   const page = await context.newPage()
   await page.goto(app.origin+reviewPage+'#meeting-'+meeting.id)
   const panel = page.locator('#cite-panel-'+meeting.id)
   await panel.locator('summary').click()
   await panel.getByLabel('Source name or reference').fill('Synthetic call log')
   await panel.getByLabel('Paste meeting excerpt').fill('First private line\nBring an agenda\nLast private line')
   await panel.getByRole('checkbox',{name:'2. Bring an agenda'}).check()
   await panel.getByLabel('Proposed task title').fill('Prepare agenda')
   await panel.getByLabel('Task due date').fill(on)
   await panel.getByLabel('I confirm consent').check()
   await panel.getByRole('button',{name:'Attach lines and propose follow-up'}).click()
   const journal = page.locator('#record-activity')
   await journal.getByRole('link',{name:'Prepare agenda'}).click()
   const cited = page.locator(new URL(page.url()).hash)
   assert.ok(await cited.evaluate((el,id)=>el.closest('[id^="meeting-"]').id==='meeting-'+id,meeting.id))
   assert.match(await cited.innerText(),/Bring an agenda/)
   assert.doesNotMatch(await cited.innerText(),/private line/)
   await cited.getByRole('link',{name:'Review follow-up on account timeline'}).click()
   await journal.getByRole('button',{name:'Approve follow-up'}).click()
   assert.equal((await state()).tasks.filter(t=>t.title==='Prepare agenda').length,1)
  }
  const privacy = '/customer-people/'+person.id+'/privacy'
  async function personRevision() {
   return (await api('/customer-people')).records.find(row=>row.id===person.id).revision
  }
  await api(privacy+'/hold','POST',{revision:await personRevision(),confirmation:'Synthetic attendee',operation:'set',reason:'legal-obligation'})
  const underHold = await api(attach,'POST',{...input,operationKey:randomUUID()})
  const heldDecision = accountPath+'/meeting-citations/'+underHold.id+'/decision'
  assert.equal((await request(heldDecision,'POST',{action:'discard'})).status,409)
  const heldTask = await api(heldDecision,'POST',{action:'approve',accountRevision:await revision()})
  const exported = await api(privacy+'/export','POST',{revision:await personRevision(),confirmation:'Synthetic attendee',
   request:{verificationMethod:'verified-offline',receivedDate:on,requesterReference:randomUUID()}})
  const versions = exported.records.heldVersions.filter(v=>v.record_kind==='buoy_meeting_citations' && JSON.parse(v.record_key)[0]===underHold.id)
   .map(v=>JSON.parse(v.document))
  assert.deepEqual(versions.map(v=>v.task_id).sort(),[null,heldTask.taskId].sort())
  for (const v of versions) assert.deepEqual(JSON.parse(v.document).lines,stored[0].lines)
  assert.ok(!JSON.stringify(exported.records).includes(omitted))
  await api(privacy+'/hold','POST',{revision:await personRevision(),confirmation:'Synthetic attendee',operation:'release',reason:'review-completed'})
  await api(accountPath,'DELETE',{confirmation:name})
  assert.equal((await request('/reviews?id='+deck)).status,404)
  assert.equal((await request(decision,'POST',{action:'approve',accountRevision})).status,404)
  assert.deepEqual((await state()).tasks,[])
  // A hidden orphan would also give a 404. Verify physical custody after the public erasure.
  assert.equal(await app.db.prepare('SELECT count(*) FROM buoy_meeting_citations WHERE meeting_id=?').bind(meeting.id).first('count(*)'),0)
 } finally {
  await context?.close()
  await app.close()
 }
}
