import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from '@playwright/test'
import {aiFixture,seedQuestionEvidence} from './ai-journey.mjs'
import {assertSponsorDestination,sponsorEvidence} from './ai-renewal-sponsors.mjs'
import {scriptedQuestionBrowser} from './ai-question-browser.mjs'
import {scan,submit,failures} from './a11y-checks.mjs'
const evidence=process.env.EVIDENCE_DIR??'../evidence/ai';await mkdir(evidence,{recursive:true})
const browser=await chromium.launch({headless:true,...(process.env.BUOY_CHROMIUM_PATH?{executablePath:process.env.BUOY_CHROMIUM_PATH}:{}),args:['--no-sandbox','--use-mock-keychain','--password-store=basic']})
try{
 for(const width of [1440,390]){
 const fixture=await aiFixture(),{app,api,configure,sent}=fixture;const context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true})
 try{
  await context.addCookies(app.cookie.split('; ').map(pair=>{const[name,...rest]=pair.split('=');return{name,value:rest.join('='),url:app.origin}}))
  const page=await context.newPage(),proof=async label=>{await scan(page,'AI '+label+' '+width);await page.screenshot({path:join(evidence,label+'-'+width+'.png'),fullPage:true})}
  await page.goto(app.origin+'/app/team',{waitUntil:'networkidle'});await proof('team-settings-link');await page.getByRole('link',{name:'AI model and data settings',exact:true}).click();assert.match(await page.locator('main').innerText(),/Provider no-training attestation: unverified/);await proof('disabled-settings')
  const settings=page.locator('#ai-settings');await settings.getByLabel('Enable AI assistance',{exact:true}).check();await settings.getByLabel('Total budget in USD cents',{exact:true}).fill('100');await settings.getByLabel('No-training terms reference',{exact:true}).fill('synthetic-buoy-8001');await settings.getByLabel('I confirm the configured provider terms prohibit training on this data',{exact:true}).check();await settings.getByLabel('transcripts',{exact:true}).check()
  await submit(page,settings.getByRole('button',{name:'Save AI settings',exact:true}));assert.equal(await page.getByRole('alert').count(),0);assert.match(await page.locator('main').innerText(),/Provider no-training attestation: unverified/);assert.equal(await page.locator('#ai-settings').getByLabel('transcripts',{exact:true}).isChecked(),true);await proof('enabled-settings')
  await page.getByRole('link',{name:'Open AI assistance',exact:true}).click();let q=page.locator('#ai-question');await q.getByLabel('Question',{exact:true}).fill('Prepare a meeting brief');await q.getByLabel('Send the selected permitted evidence for this request',{exact:true}).check();await submit(page,q.getByRole('button',{name:'Ask with citations',exact:true}));assert.equal(await page.getByRole('alert').count(),0);assert.ok(await page.getByRole('link',{name:'Visible Harbour',exact:true}).count());assert.match(await page.locator('main').innerText(),/health unknown; renewal 2027-12-31/);await proof('cited-answer');await page.getByRole('link',{name:'Visible Harbour',exact:true}).click();assert.equal(new URL(page.url()).pathname,'/app/accounts/synthetic-buoy-8002');assert.equal(await page.getByRole('heading',{name:'Visible Harbour',exact:true,level:1}).count(),1);await proof('cited-account-destination');await page.goto(app.origin+'/app/ai',{waitUntil:'networkidle'})
  q=page.locator('#ai-question');await q.getByLabel('Question',{exact:true}).fill('Prepare a generated meeting brief');await q.getByLabel('Generate an answer with supporting records',{exact:true}).check();await q.getByLabel('Send the selected permitted evidence for this request',{exact:true}).check();await submit(page,q.getByRole('button',{name:'Ask with citations',exact:true}));assert.equal(await page.getByRole('alert').count(),0);assert.ok(await page.locator('blockquote').count());assert.match(await page.locator('main').innerText(),/Generated interpretations require human review/);const citation=page.getByRole('link',{name:'Visible Harbour: identity',exact:true});assert.equal(await citation.count(),1);await proof('generated-meeting-brief');await citation.click();assert.equal(new URL(page.url()).pathname,'/api/buoy/ai/evidence/synthetic-buoy-8002/identity');const source=JSON.parse(await page.locator('body').innerText());assert.equal(source.source.value.name,'Visible Harbour');await page.goto(app.origin+'/app/ai',{waitUntil:'networkidle'})
  let conversation=page.locator('#ai-conversation');await conversation.getByLabel('Account',{exact:true}).selectOption('synthetic-buoy-8002');await conversation.getByLabel('Transcript with one statement per line',{exact:true}).fill('synthetic-buoy-8301 I commit to send the implementation checklist.\nsynthetic-buoy-8302 A competitor was mentioned.\nsynthetic-buoy-8303 We request an expansion.\nsynthetic-buoy-8304 unselected confidential aside.');await conversation.getByLabel('Send the selected permitted evidence for this request',{exact:true}).check();await submit(page,conversation.getByRole('button',{name:'Prepare proposals',exact:true}));assert.equal(await page.getByRole('alert').count(),0);assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).filter(key=>key.startsWith('buoy:draft:/app/ai:')).length),0,'Transcript text and consent never become automatic browser drafts');const proposals=page.locator('article').filter({has:page.getByRole('link',{name:'Source account',exact:true})});assert.deepEqual(await proposals.locator('h3').allTextContents(),['task','risk','expansion']);assert.deepEqual(await proposals.locator('p:first-of-type').allTextContents(),['Line 1: synthetic-buoy-8301 I commit to send the implementation checklist.','Line 2: synthetic-buoy-8302 A competitor was mentioned.','Line 3: synthetic-buoy-8303 We request an expansion.']);assert.doesNotMatch(await page.locator('main').innerText(),/8304/);await proof('cited-proposals')
  const task=page.locator('form[id^="ai-proposal-"]').filter({has:page.getByRole('button',{name:'Accept and create task',exact:true})});await task.getByLabel('Task due date',{exact:true}).fill('2027-01-01');await submit(page,task.getByRole('button',{name:'Accept and create task',exact:true}));assert.deepEqual((await api('/state')).tasks.map(t=>t.title),['synthetic-buoy-8301 I commit to send the implementation checklist.']);await proof('accepted-task')
  const discarded=page.locator('article').filter({has:page.getByRole('heading',{name:'expansion',exact:true})});await submit(page,discarded.getByRole('button',{name:'Discard proposal',exact:true}));assert.equal(await page.getByRole('heading',{name:'expansion',exact:true}).count(),0);assert.doesNotMatch(await page.locator('main').innerText(),/8303|8304/);assert.equal((await api('/state')).tasks.length,1);assert.doesNotMatch(JSON.stringify(await api('/audit?action=ai.')),/synthetic-buoy-830[1-4]/);await proof('discarded-proposal')
  fixture.setFail(true);q=page.locator('#ai-question');await q.getByLabel('Question',{exact:true}).fill('Show the current evidence');await q.getByLabel('Send the selected permitted evidence for this request',{exact:true}).check();await submit(page,q.getByRole('button',{name:'Ask with citations',exact:true}));assert.equal(await page.getByRole('alert').count(),1);fixture.setFail(false);await page.goto(app.origin+'/app/settings/ai',{waitUntil:'networkidle'});assert.equal(await page.locator('#ai-settings').getByLabel('No-training terms reference',{exact:true}).inputValue(),'synthetic-buoy-8001');const costs=(await api('/ai')).costs;assert.deepEqual(costs.filter(c=>c.status==='completed').map(c=>[c.feature,c.chargedMinor,c.heldMinor]).sort(),[['answers',1,0],['conversations',1,0],['questions',1,0]]);assert.equal(costs.find(c=>c.status==='unknown').feature,'questions');assert.ok(costs.find(c=>c.status==='unknown').heldMinor>0);for(const cost of costs)assert.equal(await page.getByText(cost.feature+' · '+cost.status+' · '+cost.requests+' requests · USD '+(cost.chargedMinor/100).toFixed(2)+' charged · USD '+(cost.heldMinor/100).toFixed(2)+' reserved',{exact:true}).count(),1);assert.match(await page.locator('main').innerText(),/Costs use measured provider tokens and owner-recorded tariffs/);await proof('feature-costs-and-held-reservation');await page.goto(app.origin+'/app/ai',{waitUntil:'networkidle'})
  await configure({classes:[]});const before=sent.length;conversation=page.locator('#ai-conversation');await conversation.getByLabel('Account',{exact:true}).selectOption('synthetic-buoy-8002');await conversation.getByLabel('Transcript with one statement per line',{exact:true}).fill('synthetic-buoy-private-transcript');await conversation.getByLabel('Send the selected permitted evidence for this request',{exact:true}).check();await submit(page,conversation.getByRole('button',{name:'Prepare proposals',exact:true}));assert.equal(await page.getByRole('alert').count(),1);assert.equal(sent.length,before);assert.equal(await page.locator('#ai-conversation textarea').inputValue(),'synthetic-buoy-private-transcript');await proof('excluded-transcript')
  await configure({enabled:false});await page.goto(app.origin+'/app/ai',{waitUntil:'networkidle'});assert.equal(await page.locator('#ai-question,#ai-conversation').count(),0);await proof('disabled-assistance')
  await configure();await seedQuestionEvidence(fixture)
  await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email:'synthetic-buoy-8009@example.test',displayName:'Scoped reader',role:'member'}})
  const scopedCookie=await app.signIn('synthetic-buoy-8009@example.test'),person=(await api('/state','GET',undefined,scopedCookie)).operator
  await api('/accounts/synthetic-buoy-8002/owner','PUT',{ownerId:person.id})
  for(const role of ['csm','support','sales','finance']){
   await api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId:person.id,roleId:role,scope:{kind:'own'}})
   await context.clearCookies();await context.addCookies(scopedCookie.split('; ').map(pair=>{const[name,...rest]=pair.split('=');return{name,value:rest.join('='),url:app.origin}}))
   await page.goto(app.origin+'/app/ai',{waitUntil:'networkidle'})
   assert.equal(await page.locator('#ai-conversation').count(),0)
   q=page.locator('#ai-question');await q.getByLabel('Question',{exact:true}).fill('Prepare a meeting brief');await q.getByLabel('Send the selected permitted evidence for this request',{exact:true}).check();await submit(page,q.getByRole('button',{name:'Ask with citations',exact:true}))
   assert.equal(await page.getByRole('alert').count(),0);assert.equal(await page.getByRole('link',{name:'Visible Harbour',exact:true}).count(),role==='sales'?0:1);assert.doesNotMatch(await page.locator('main').innerText(),/Outside Coastal/);assert.doesNotMatch(JSON.stringify(sent.at(-1)),/Outside Coastal|8003/);assert.match(await page.locator('main').innerText(),/executive contacts/);const emitted=sent.at(-1).body.messages[0].content;const records=JSON.parse(emitted.slice(emitted.indexOf('{'))).records;assert.deepEqual(records,role==='sales'?[]:[{id:'synthetic-buoy-8002',name:'Visible Harbour',renewalDate:'2026-12-31',health:'at-risk',commercial:role==='support'?{currency:'USD',label:'100,000 or more USD'}:{currency:'USD',arrMinor:65432100,mrrMinor:5452675},citation:'/app/accounts/synthetic-buoy-8002'}]);if(role!=='sales')assert.match(await page.locator('main').innerText(),/Visible Harbour: health at-risk; renewal 2026-12-31/);assert.doesNotMatch(await page.locator('main').innerText(),/98765432|openTickets|urgentTickets/);await proof(role+'-scoped-answer')
   if(role!=='sales'){await page.getByRole('link',{name:'Visible Harbour',exact:true}).click();assert.equal(new URL(page.url()).pathname,'/app/accounts/synthetic-buoy-8002');assert.equal(await page.getByRole('heading',{name:'Visible Harbour',exact:true,level:1}).count(),1);await proof(role+'-citation-destination');await page.goto(app.origin+'/app/ai',{waitUntil:'networkidle'})}
   q=page.locator('#ai-question');await q.getByLabel('Question',{exact:true}).fill('Prepare a generated meeting brief');await q.getByLabel('Generate an answer with supporting records',{exact:true}).check();await q.getByLabel('Send the selected permitted evidence for this request',{exact:true}).check();await submit(page,q.getByRole('button',{name:'Ask with citations',exact:true}));assert.equal(await page.getByRole('alert').count(),role==='sales'?1:0);assert.equal(await page.getByRole('link',{name:'Visible Harbour: identity',exact:true}).count(),role==='sales'?0:1);assert.doesNotMatch(await page.locator('main').innerText(),/Outside Coastal/);assert.doesNotMatch(JSON.stringify(sent.at(-1)),/Outside Coastal|8003/);await proof(role+'-generated-answer')
  }
  await configure({requestsPerMinute:100,budgetMinor:10000});await scriptedQuestionBrowser({fixture,page,person,api,proof})
  const callsBeforeSponsorQuestion=sent.length
  await page.goto(app.origin+'/app/ai',{waitUntil:'networkidle'})
  await submit(page,page.getByRole('button',{name:'Which renewals next quarter have no executive sponsor?',exact:true}))
  const sponsorResult=page.locator('section').filter({has:page.getByRole('heading',{name:'Executive sponsors for 2027-Q1 renewals',exact:true})})
  assert.match(await sponsorResult.innerText(),/Stakeholder evidence unavailable[\s\S]*Selected Harbour/)
  assert.equal(sent.length,callsBeforeSponsorQuestion)
  await proof('renewal-sponsor-answer')
  const scoped=await api('/state','GET',undefined,scopedCookie)
  assert.equal(scoped.roleAccess.roleId,'support')
  assert.ok(!scoped.accounts.some(account=>account.id==='synthetic-buoy-8003'))
  const selected=scoped.accounts.find(account=>account.id==='synthetic-buoy-8020')
  assert.equal(selected.name,'Selected Harbour')
  for(const [label,field,value] of [
   ['Renewal date evidence','renewal',{renewalDate:'2027-02-15'}],
   ['Stakeholder role evidence','stakeholders',{executiveSponsor:'unavailable'}],
  ]){
   const link=sponsorResult.getByRole('link',{name:label+' for Selected Harbour',exact:true})
   const expected=sponsorEvidence(selected,field,value)
   assert.equal(await link.getAttribute('href'),expected.citation)
   const [tab]=await Promise.all([context.waitForEvent('page'),link.click({button:'middle'})])
   try{
    // The page event can precede the document. Inspect this tab's navigation, even if it already finished.
    await tab.waitForURL(url=>url.href!=='about:blank',{waitUntil:'domcontentloaded'})
    const navigations=(await tab.requests()).filter(request=>request.isNavigationRequest())
    assert.equal(navigations.length,1,'Evidence must open directly without a redirect')
    const response=await navigations[0].response()
    assert.ok(response,'Evidence navigation received a response')
    assert.equal(response.status(),200)
    assert.match(response.headers()['content-type'],/^application\/json(?:;|$)/i)
    assertSponsorDestination(tab.url(),app.origin,expected)
    assertSponsorDestination(response.url(),app.origin,expected)
    const body=await response.json()
    assert.deepEqual(body.source,expected)
    assert.deepEqual(JSON.parse(await tab.locator('body').innerText()),body)
   }finally{await tab.close()}
  }
  assert.equal(await page.locator('button').filter({hasText:/^[+−×]$/}).count(),0,'AI screens introduce no icon-only controls');console.log('AI browser proof passed',width)
 }finally{await context.close();await app.close()}
 }
 assert.deepEqual(failures,[],'AI screens retain accessibility at both widths and 320 reflow')
}finally{await browser.close()}
