import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {PDFDocument} from 'pdf-lib'
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {createCanvas,GlobalFonts} from '@napi-rs/canvas'
import {fileURLToPath} from 'node:url'
import {startWorker} from './worker.mjs'
import {scan,submit,failures,focused} from './a11y-checks.mjs'
const require=createRequire(import.meta.url),Zip=createRequire(require.resolve('pptxgenjs'))('jszip')
const customerName='Město Łódź',supportReference='Výkaz podpory · Ελληνικά · Привет'
const start='2026-07-16',end='2026-10-13',usageGap='2026-08-03 through 2026-08-04',supportGap='2026-07-17 through 2026-10-12'
const priorSupport='Support before review',laterSupport='Support after review',peerSupport='Other account support'
const unicodeTitle='Łódź · Ελληνικά · Привет',unicodeComment='Příliš žluťoučký kůň. Καλημέρα κόσμε. Съешь ещё этих мягких булок.'
const longWord='Łąka'.repeat(70),longComment=unicodeComment+'\n'+longWord+'\n'+Array.from({length:20},(_,i)=>'Review section '+(i+1)+': '+unicodeComment+' Customer priorities remain unchanged.').join('\n')
const compact=value=>value.replace(/\s/gu,'')
GlobalFonts.registerFromPath(fileURLToPath(new URL('../src/buoy/reviews/fonts/DejaVuSans.ttf',import.meta.url)),'Review reference')
async function inspectPowerPoint(bytes,usageHref,supportHref,origin){
 const archive=await Zip.loadAsync(bytes)
 const slides=await Promise.all(archive.file(/^ppt\/slides\/slide\d+\.xml$/).map(file=>file.async('string')))
 assert.ok(slides.length>=7)
 const usage=slides.find(xml=>xml.includes('>Product adoption<')),support=slides.find(xml=>xml.includes('>Support evidence<'))
 assert.ok(usage&&support,'PowerPoint contains the adoption and support slides')
 for(const figure of ['Observed events: 89','Observed active users: 2','Dates without observations (UTC): '+usageGap])assert.ok(usage.includes(figure),figure)
 for(const figure of ['Support on '+start+': Open tickets: 3 · Urgent tickets: 0','Support on '+end+': Open tickets: 7 · Urgent tickets: 2',supportReference,'Dates without observations (UTC): '+supportGap])assert.ok(support.includes(figure),figure)
 for(const outside of [priorSupport,laterSupport,peerSupport,'Superseded support'])assert.ok(!support.includes(outside),outside)
 const links=(await Promise.all(archive.file(/slides\/_rels\/slide\d+\.xml\.rels$/).map(file=>file.async('string')))).join('\n')
 for(const href of [usageHref,supportHref])assert.ok(links.includes(new URL(href,origin).href.replaceAll('&','&amp;')),href)
 return slides.join('\n')
}
async function inspectPdf(bytes,{document,origin,evidence,label,render=false}){
 const task=getDocument({data:bytes.slice(),useSystemFonts:false,isEvalSupported:false}),pdf=await task.promise
 try{
  assert.ok(pdf.numPages>document.slides.length,'Long commentary continues onto additional PDF pages')
  const content=[],links=new Set(),pages=[]
  for(let index=1;index<=pdf.numPages;index++){
   const page=await pdf.getPage(index),text=await page.getTextContent(),items=text.items.filter(item=>'str'in item)
   const body=items.filter(item=>item.transform[5]>30)
   for(const item of body){assert.ok(item.transform[4]>=31&&item.transform[4]+item.width<=811,'PDF text fits the page width');assert.ok(item.transform[5]>=44&&item.transform[5]<=561,'PDF text stays above its footer')}
   content.push(body.map(item=>item.str).join('\n'));pages.push({page,items})
   for(const annotation of await page.getAnnotations())if(annotation.subtype==='Link'){
    links.add(annotation.url)
    const [left,bottom,right,top]=annotation.rect,linkedText=compact(items.filter(item=>item.transform[5]>=bottom&&item.transform[5]<=top&&item.transform[4]>=left-1&&item.transform[4]<=right+1).map(item=>item.str).join(''))
    assert.ok(linkedText&&document.slides.some(slide=>slide.facts.some(fact=>new URL(fact.href,origin).href===annotation.url&&compact('Source: '+fact.source).includes(linkedText))),'Each source line links to its own original target')
   }
  }
  const expected=document.slides.map(slide=>[slide.title,slide.commentary,...slide.facts.flatMap(fact=>[fact.label+': '+fact.value,'Source: '+fact.source]),document.interpretation].join('\n')).join('\n')
  assert.equal(compact(content.join('\n')),compact(expected),'The actual PDF retains every reviewed title, commentary, source fact and interpretation in order')
  assert.match(content.join('\n'),/Łódź · Ελληνικά · Привет/)
  assert.ok(content.join('\n').includes(unicodeComment),'Customer sentences retain their word spacing')
  assert.ok(compact(content.join('\n')).includes(compact(unicodeComment)));assert.ok(content.join('\n').includes(supportReference),'The PDF preserves non-WinAnsi captured source text')
  assert.ok(compact(content.join('\n')).includes(longWord),'An unbroken Unicode word survives measured wrapping')
  const wrappedWord=content.join('\n').split(unicodeComment+'\n')[1].split('\nReview section 1:')[0]
  assert.equal(wrappedWord.replace(/\n/g,''),longWord,'Wrapping an unbroken customer word never inserts spaces within it')
  assert.deepEqual([...links].sort(),[...new Set(document.slides.flatMap(slide=>slide.facts.map(fact=>new URL(fact.href,origin).href)))].sort(),'Every original source target remains a PDF link')
  if(render){
   const {page}=pages[0],viewport=page.getViewport({scale:2}),canvas=createCanvas(viewport.width,viewport.height),context=canvas.getContext('2d')
   await page.render({canvasContext:context,viewport}).promise
   const reference=createCanvas(viewport.width,viewport.height),expectedContext=reference.getContext('2d')
   expectedContext.fillStyle='white';expectedContext.fillRect(0,0,reference.width,reference.height);expectedContext.fillStyle='black';expectedContext.font='38px "Review reference"';expectedContext.fillText(unicodeTitle,64,70)
   const actual=context.getImageData(60,24,1100,50).data,wanted=expectedContext.getImageData(60,24,1100,50).data
   let ink=0,union=0,difference=0
   for(let offset=0;offset<actual.length;offset+=4){const a=actual[offset]<160,b=wanted[offset]<160;if(a)ink++;if(a||b)union++;if(a!==b)difference++}
   assert.ok(ink>400,'The PDF renderer paints the non-WinAnsi title glyphs')
   assert.ok(difference/union<0.3,'Rendered Latin, Greek and Cyrillic glyph shapes match an independent font renderer, rather than missing-glyph boxes: '+difference/union)
   if(evidence)await writeFile(join(evidence,label+'-glyphs.png'),canvas.toBuffer('image/png'))
   const continuation=pages[1].page,continuedViewport=continuation.getViewport({scale:1}),continued=createCanvas(continuedViewport.width,continuedViewport.height)
   await continuation.render({canvasContext:continued.getContext('2d'),viewport:continuedViewport}).promise
   if(evidence)await writeFile(join(evidence,label+'-continued.png'),continued.toBuffer('image/png'))
  }
 }finally{await task.destroy()}
}
export async function reviewJourney({browser,evidence}={}){
 const clock=Date.UTC(2026,9,15,12),app=await startWorker({clock}),cookie=app.cookie,on=new Date(clock).toISOString().slice(0,10),accountId='synthetic-buoy-9400',otherAccountId='synthetic-buoy-9407'
 const request=(path,method='GET',body,as=cookie,headers={})=>app.request('/api/buoy'+path,{cookie:as,method,body,headers})
 const api=async(path,method='GET',body)=>{const r=await request(path,method,body);assert.ok(r.ok,await r.clone().text());return r.json()}
 const current=async id=>(await api('/reviews?id='+id)).selected
 try{
  const accountValues={name:customerName,renewalDate:'2026-12-31',noticeDays:30,renewalEvidence:'Customer-confirmed review order',billing:null}
  const support=(observedAt,reference,openTickets,urgentTickets)=>({observedAt,reference,openTickets,urgentTickets})
  await api('/accounts','POST',{id:accountId,...accountValues,support:support('2026-07-15',priorSupport,61,21)})
  await api('/accounts','POST',{id:otherAccountId,...accountValues,name:'Other review account',support:support(end,peerSupport,63,23)})
  const revise=async()=>(await api('/state')).accounts.find(a=>a.id===accountId).revision
  const recordSupport=async observation=>api('/accounts/'+accountId,'PUT',{...accountValues,revision:await revise(),support:observation})
  await recordSupport(support(start,'First review support report',3,0))
  await recordSupport(support(end,'Superseded support',60,20))
  await recordSupport(support(end,supportReference,7,2))
  await recordSupport(support(on,laterSupport,62,22))
  await api('/accounts/'+accountId+'/contract','POST',{revision:await revise(),contract:{currency:'USD',contractStart:on.slice(0,4)+'-01-01',contractEnd:on.slice(0,4)+'-12-31',lines:[{product:'Review workspace',quantity:20,amountMinor:120000,frequency:'annual',entitlements:'Twenty licenses'}],source:{reference:'Signed review contract',confirmedOn:on}}})
  const person=await api('/customer-people','POST',{kind:'user',name:'synthetic-buoy-9401',accountIds:[accountId],source:'Reviewed customer directory'})
  const peerPerson=await api('/customer-people','POST',{kind:'contact',name:'synthetic-buoy-9408',accountIds:[accountId],source:'Reviewed customer directory'});
  const otherPerson=await api('/customer-people','POST',{kind:'user',name:'Other review user',accountIds:[otherAccountId],source:'Reviewed customer directory'})
  const source=await api('/usage/sources','POST',{name:'Review product activity',kind:'native',reference:'Review product backend',staleDays:365}),credential=await api('/usage/sources/'+source.id+'/credentials','POST',{label:'Review ingestion',scope:['event','identify']})
  const primaryClaim={userId:'synthetic-buoy-9402',groupId:'synthetic-buoy-9403'}
  const peerClaim={...primaryClaim,userId:'synthetic-buoy-9408'},otherClaim={userId:'other-review-user',groupId:'other-review-group'}
  const event=(messageId,timestamp,claim=primaryClaim)=>({messageId,type:'event',event:'Review report opened',timestamp,...claim})
  const events=Array.from({length:89},(_,i)=>event('synthetic-buoy-'+(9500+i),new Date(Date.parse(start)+i*86400000).toISOString()))
   .filter(e=>!['2026-08-03','2026-08-04'].includes(e.timestamp.slice(0,10)))
  events.push(event('just-before','2026-07-15T23:59:59.999Z'),
   event('last-in-window','2026-10-14T00:59:59.999+01:00'),event('just-after','2026-10-14T00:00:00Z'),
   event('second-person',start+'T12:00:00Z',peerClaim),event('other-account',end+'T12:00:00Z',otherClaim),
   event('unmapped','2026-08-03T12:00:00Z',{...primaryClaim,userId:'unmapped-review-user'}),
   {messageId:'identify-only',timestamp:'2026-08-04T00:00:00Z',type:'identify',...primaryClaim})
  const intake=batch=>app.dispatch(new Request(app.origin+'/api/buoy/usage/intake/'+source.id,{method:'POST',headers:{authorization:'Bearer '+credential.secret,'content-type':'application/json'},body:JSON.stringify({batch})}))
  const received=await intake(events);assert.equal(received.status,202);assert.equal((await received.json()).accepted,events.length)
  for(const [claim,mappedAccountId,personId] of [[primaryClaim,accountId,person.id],[peerClaim,accountId,peerPerson.id],[otherClaim,otherAccountId,otherPerson.id]]){
   const mapping={sourceId:source.id,...claim,accountId:mappedAccountId,personId},preview=await api('/usage/mappings/preview','POST',mapping)
   await api('/usage/mappings','POST',{...mapping,fingerprint:preview.fingerprint})
  }
  await api('/adoption/seats','PUT',{accountId,seats:20,reference:'Confirmed review licenses',observedAt:on})
  await api('/surveys/responses','POST',{accountId,personId:person.id,surveyName:'Received quarterly relationship survey',kind:'nps',value:8,observedAt:end+'T00:00:00Z',reference:'Received review response',sourceResponseId:'synthetic-buoy-9404',accountRevision:await revise()})
  const renewal=(await api('/renewals')).records.find(r=>r.accountId===accountId),p=await api('/proposals','POST',{accountId,kind:'renewal',payload:{renewalId:renewal.id,outcome:'renewed',resultArrMinor:120000,reason:'customer-confirmed',evidence:'Signed review renewal'}});await api('/proposals/'+p.id+'/approve','POST',{})
  const generated=await api('/reviews','POST',{accountId,name:'Quarterly customer review',kind:'QBR',start,end}),id=generated.id
  const deck=await current(id),facts=deck.document.slides.flatMap(s=>s.facts),usageHref=facts.find(f=>f.label==='Observed events').href,supportHref=facts.find(f=>f.source===supportReference).href
  assert.equal(deck.document.slides.length,7)
  assert.ok(facts.some(f=>f.label==='Success plan'&&f.value==='Unavailable'),'A review without a plan states the missing source explicitly')
  assert.equal(facts.find(f=>f.label==='Contracted ARR (native minor units)').value,'120000')
  assert.equal(facts.find(f=>f.label==='nps').value,'8')
  assert.equal(facts.find(f=>f.label==='Approved outcomes').value,'0','A decision recorded after the selected dates is excluded')
  assert.ok(facts.every(f=>f.href.startsWith('/app/')))
  assert.deepEqual(deck.document.slides[3].facts.map(({label,value})=>[label,value]),[
   ['Observed events','89'],['Observed active users','2'],['Dates without observations (UTC)',usageGap],
  ])
  assert.deepEqual(deck.document.slides[4].facts.map(({label,value})=>[label,value]),[
   ['Support on '+start,'Open tickets: 3 · Urgent tickets: 0'],['Support on '+end,'Open tickets: 7 · Urgent tickets: 2'],
   ['Dates without observations (UTC)',supportGap],
  ])
  const evidencePath='/reviews/evidence?'+new URLSearchParams({accountId,start,end})
  const report=deck.document.evidence
  assert.deepEqual(report.usage.days[0],{day:start,events:2,people:2})
  assert.deepEqual(report.usage.days.at(-1),{day:end,events:1,people:1})
  assert.deepEqual(report.usage.sources,[{name:'Review product activity',reference:'Review product backend',events:89}])
  assert.deepEqual(report.support,[support(start,'First review support report',3,0),support(end,supportReference,7,2)])
  const {accountName,...legacyReport}=await api(evidencePath)
  assert.equal(accountName,customerName)
  assert.deepEqual(legacyReport,report)
  const empty=await api('/reviews','POST',{accountId,name:'No retained observations',kind:'QBR',start:'2026-08-03',end:'2026-08-04'})
  const emptySlides=(await current(empty.id)).document.slides
  assert.equal(emptySlides[3].facts.find(f=>f.label==='Observed events').value,'0')
  for(const slide of emptySlides.slice(3,5))assert.ok(slide.facts.some(f=>f.label==='Dates without observations (UTC)'&&f.value===usageGap))
  const later=await api('/reviews','POST',{accountId,name:'Review through the decision',kind:'QBR',start,end:on})
  assert.ok((await current(later.id)).document.slides[1].facts.some(f=>f.source.includes('Signed review renewal')))
  assert.equal((await request('/reviews/'+id+'/export/pdf')).status,409)
  const edited=deck.document.slides.map((s,i)=>({title:i===0?unicodeTitle:s.title,commentary:i===0?longComment:s.commentary}));await api('/reviews/'+id,'PUT',{revision:deck.revision,slides:edited});assert.equal((await request('/reviews/'+id,'PUT',{revision:deck.revision,slides:edited})).status,409)
  let r=await current(id);assert.deepEqual(r.document.slides.flatMap(s=>s.facts),facts);assert.equal((await request('/reviews/'+id+'/review','POST',{revision:r.revision,confirmation:''})).status,400);await api('/reviews/'+id+'/review','POST',{revision:r.revision,confirmation:'reviewed'})
  const pdf=await request('/reviews/'+id+'/export/pdf'),pptx=await request('/reviews/'+id+'/export/pptx');assert.equal(pdf.status,200,await pdf.clone().text());assert.equal(pptx.status,200,await pptx.clone().text())
  const pdfBytes=new Uint8Array(await pdf.arrayBuffer()),pptxBytes=new Uint8Array(await pptx.arrayBuffer())
  assert.ok((await PDFDocument.load(pdfBytes)).getPageCount()>=6)
  const xml=await inspectPowerPoint(pptxBytes,usageHref,supportHref,app.origin)
  assert.ok(xml.includes(unicodeTitle));assert.ok(xml.includes('120000'))
  await inspectPdf(pdfBytes,{document:(await current(id)).document,origin:app.origin,evidence,label:'review',render:true});assert.deepEqual((await current(id)).document.slides.flatMap(s=>s.facts),facts)
  if(evidence){await writeFile(join(evidence,'review.pdf'),pdfBytes);await writeFile(join(evidence,'review.pptx'),pptxBytes)}
  const reviewedDocument=(await current(id)).document;const unsupported=edited.map((slide,i)=>({...slide,commentary:i===0?'Customer text 漢字':slide.commentary}));r=await current(id);await api('/reviews/'+id,'PUT',{revision:r.revision,slides:unsupported});r=await current(id);await api('/reviews/'+id+'/review','POST',{revision:r.revision,confirmation:'reviewed'});const missingGlyph=await request('/reviews/'+id+'/export/pdf');assert.equal(missingGlyph.status,400);assert.match(await missingGlyph.text(),/Unsupported character U\+6F22/);assert.equal((await request('/reviews/'+id+'/export/pptx')).status,200);r=await current(id);await api('/reviews/'+id,'PUT',{revision:r.revision,slides:edited});r=await current(id);await api('/reviews/'+id+'/review','POST',{revision:r.revision,confirmation:'reviewed'});assert.deepEqual((await current(id)).document.slides,reviewedDocument.slides)
  const meeting={revision:r.revision,accountRevision:await revise(),operationKey:'synthetic-buoy-9405',heldOn:on,evidence:'Customer reviewed the captured figures and agreed next steps',followups:[{title:'Review agreed adoption milestones',dueDate:on}]};const sourceBefore=(await api('/state')).accounts.find(a=>a.id===accountId);await api('/accounts/'+accountId,'PUT',{name:sourceBefore.name,renewalDate:sourceBefore.renewalDate,noticeDays:sourceBefore.noticeDays,renewalEvidence:sourceBefore.renewalEvidence,billing:sourceBefore.billing,support:{...sourceBefore.support,openTickets:sourceBefore.support.openTickets+1},revision:sourceBefore.revision});assert.equal((await request('/reviews/'+id+'/meetings','POST',meeting)).status,409);assert.equal((await api('/state')).tasks.length,0,'A stale account review creates no follow-up task');assert.equal((await api('/reviews?id='+id)).meetings.length,0,'A stale account review creates no meeting');meeting.accountRevision=await revise();const receipt=await api('/reviews/'+id+'/meetings','POST',meeting);assert.equal(receipt.taskIds.length,1);assert.equal((await api('/reviews/'+id+'/meetings','POST',meeting)).replayed,true);assert.equal((await request('/reviews/'+id+'/meetings','POST',{...meeting,evidence:'Changed replay'})).status,409);assert.equal((await api('/state')).tasks.filter(t=>t.title==='Review agreed adoption milestones').length,1)
  const timeline=await api('/accounts/'+accountId+'/activity?limit=200');assert.ok(timeline.records.some(t=>t.kind==='review-meeting'&&t.href==='/app/reviews?review='+id));assert.ok(timeline.records.some(t=>t.kind==='task-created'&&t.title==='Review agreed adoption milestones'))
  await app.request('/auth/invite',{cookie,method:'POST',body:{email:'synthetic-buoy-9406@example.test',displayName:'Review staff member',role:'member'}});const member=await app.signIn('synthetic-buoy-9406@example.test')
  assert.equal((await request(evidencePath,'GET',undefined,member)).status,403)
  assert.equal((await request(evidencePath,'GET',undefined,null)).status,401)
  for(const [path,method,body]of [['/reviews','GET'],['/reviews','POST',{accountId,name:'Forbidden',kind:'QBR'}],['/reviews/'+id,'PUT',{revision:r.revision,slides:edited}],['/reviews/'+id+'/review','POST',{revision:r.revision,confirmation:'reviewed'}],['/reviews/'+id+'/meetings','POST',meeting],['/reviews/'+id+'/export/pptx','GET'],['/reviews/'+id+'/export/pdf','GET']]){assert.equal((await request(path,method,body,member)).status,403);assert.equal((await request(path,method,body,null)).status,401);if(method!=='GET')assert.equal((await request(path,method,body,cookie,{origin:'https://foreign.invalid'})).status,403)}
  if(browser)for(const width of [1440,390]){
   const context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true})
   try{await context.addCookies(cookie.split('; ').map(pair=>{const[name,...rest]=pair.split('=');return{name,value:rest.join('='),url:app.origin}}));const page=await context.newPage();await page.goto(app.origin+'/app/reviews',{waitUntil:'networkidle'});await page.locator('#review-create-panel > summary').click();const form=page.locator('#review-create');await form.getByLabel('Review name',{exact:true}).fill('Native QBR '+width);await form.getByLabel('Account',{exact:true}).selectOption(accountId);await form.getByLabel('Review start (UTC)',{exact:true}).fill(start);await form.getByLabel('Review end (UTC)',{exact:true}).fill(end);await submit(page,form.getByRole('button',{name:'Generate review',exact:true}));assert.equal(await page.getByRole('alert').count(),0);const selected=new URL(page.url()).searchParams.get('review')
    const adoptionSlide=page.locator('#review-slide-3'),supportSlide=page.locator('#review-slide-4')
    assert.match(await adoptionSlide.getByRole('row',{name:/Observed events/}).innerText(),/89/)
    assert.ok((await adoptionSlide.getByRole('row',{name:/Dates without observations/}).innerText()).includes(usageGap))
    assert.ok((await supportSlide.getByRole('row',{name:/Dates without observations/}).innerText()).includes(supportGap))
    const supportSource=supportSlide.getByRole('link',{name:supportReference,exact:true})
    assert.match(await supportSlide.getByRole('row',{name:new RegExp('Support on '+end)}).innerText(),/Open tickets: 7 · Urgent tickets: 2/)
    await supportSource.click()
    await page.waitForLoadState('networkidle')
    const browserSupportHref='/app/reviews?review='+selected+'&sources=1#review-support-evidence-'+end
    const browserUsageHref='/app/reviews?review='+selected+'&sources=1#review-usage-evidence'
    assert.equal(page.url(),app.origin+browserSupportHref)
    assert.match(await page.locator('#review-usage-evidence').innerText(),/89 observed events · 2 distinct active users/)
    assert.match(await page.locator('#review-support-evidence-'+end).innerText(),/7\s+2/)
    await scan(page,'REVIEW-001 dated sources '+width)
    await page.getByRole('link',{name:'Return to this review'}).click()
    assert.equal(new URL(page.url()).searchParams.get('review'),selected)
    await page.locator('input[name="title:0"]').fill(unicodeTitle);await page.locator('textarea[name="commentary:0"]').fill('Customer-approved native context.');await submit(page,page.getByRole('button',{name:'Save slide edits',exact:true}));assert.equal(await page.getByRole('alert').count(),0,await page.getByRole('alert').allTextContents().then(v=>v.join(' ')));assert.match(await page.locator('#review-status').innerText(),/Review required/);await page.locator('textarea[name="commentary:0"]').fill(longComment);await submit(page,page.getByRole('button',{name:'Save slide edits',exact:true}));assert.equal(await page.getByRole('alert').count(),0,await page.getByRole('alert').allTextContents().then(v=>v.join(' ')));assert.equal(await page.locator('input[name="title:0"]').inputValue(),unicodeTitle);assert.equal(await page.locator('textarea[name="commentary:0"]').inputValue(),longComment);await scan(page,'REVIEW-001 edit '+width);await page.screenshot({path:join(evidence,'review-edit-'+width+'.png'),fullPage:true});await page.locator('#review-approve input[type=checkbox]').check();await submit(page,page.getByRole('button',{name:'Record deck review',exact:true}));for(const name of ['Export PowerPoint','Export PDF']){assert.match(await page.locator('#review-status').innerText(),/Current revision reviewed/);await page.getByRole('link',{name,exact:true}).focus();const [download]=await Promise.all([page.waitForEvent('download'),page.keyboard.press('Enter')]);assert.equal(await download.failure(),null);if(name==='Export PDF'){const downloaded=await readFile(await download.path());await inspectPdf(new Uint8Array(downloaded),{document:(await current(selected)).document,origin:app.origin,evidence,label:'native-review-'+width,render:true});await download.saveAs(join(evidence,'native-review-'+width+'.pdf'))}
     else await inspectPowerPoint(await readFile(await download.path()),browserUsageHref,browserSupportHref,app.origin)
    }
    await page.locator('#review-meeting-panel > summary').click();await page.locator('#review-meeting textarea[name=evidence]').fill('Native meeting agreement '+width);await page.locator('#review-meeting textarea[name=followups]').fill('{bad');await submit(page,page.getByRole('button',{name:'Log meeting and approve follow-ups',exact:true}));assert.match(await page.getByRole('alert').innerText(),/valid follow-up JSON/);assert.equal(await page.locator('#review-meeting textarea[name=evidence]').inputValue(),'Native meeting agreement '+width);await page.locator('#review-meeting textarea[name=followups]').fill(JSON.stringify([{title:'Native follow-up '+width,dueDate:on}]));await submit(page,page.getByRole('button',{name:'Log meeting and approve follow-ups',exact:true}));assert.equal(await page.getByRole('alert').count(),0);assert.match(await page.locator('#review-meetings').innerText(),/1 approved follow-up tasks/);await scan(page,'REVIEW-001 reviewed and logged '+width);await page.screenshot({path:join(evidence,'review-logged-'+width+'.png'),fullPage:true});await page.getByRole('link',{name:'Open account timeline',exact:true}).click();await page.waitForLoadState('networkidle');assert.match(await page.locator('#record-activity').innerText(),new RegExp('Native follow-up '+width));const toggle=page.locator('.rw-open').first();await focused(page,toggle,'Review timeline tooltip keyboard focus');assert.equal(await toggle.evaluate(el=>getComputedStyle(el).opacity),'1','The focused icon control paints its tooltip');await page.screenshot({path:join(evidence,'review-tooltip-focus-'+width+'.png')});assert.equal(await toggle.evaluate(el=>getComputedStyle(el,'::after').visibility),'visible');assert.match(await toggle.evaluate(el=>getComputedStyle(el,'::after').content),/Open account|Close account/);assert.equal(await toggle.evaluate(el=>getComputedStyle(el,'::after').transitionDelay),'0s');await page.locator('.back-link a').focus();await toggle.hover();await page.waitForTimeout(100);assert.equal(await toggle.evaluate(el=>getComputedStyle(el,'::after').visibility),'hidden');await page.waitForTimeout(250);assert.equal(await toggle.evaluate(el=>getComputedStyle(el,'::after').visibility),'visible');assert.equal(await toggle.evaluate(el=>getComputedStyle(el).opacity),'1');await page.screenshot({path:join(evidence,'review-tooltip-hover-'+width+'.png')});await page.mouse.move(0,0);await scan(page,'REVIEW-001 timeline and tooltips '+width);assert.ok((await current(selected)).reviewedRevision)}finally{await context.close()}
  }
  const correctedSupport='Corrected support after deck capture'
  await recordSupport(support(end,correctedSupport,26,4))
  const late=await intake([event('late-in-window','2026-08-03T12:00:00Z')])
  assert.equal(late.status,202);assert.equal((await late.json()).accepted,1)
  const refreshed=await api('/reviews','POST',{accountId,name:'Fresh review after source changes',kind:'QBR',start,end})
  const refreshedEvidence=(await current(refreshed.id)).document.evidence
  assert.equal(refreshedEvidence.usage.totals.events,90)
  assert.equal(refreshedEvidence.support.at(-1).reference,correctedSupport)
  r=await current(id)
  assert.deepEqual(r.document.evidence,report,'A reviewed deck keeps its exact dated evidence after later observations')
  const sourcesPage=await app.request(supportHref.split('#')[0],{cookie})
  assert.equal(sourcesPage.status,200)
  const sourceHtml=await sourcesPage.text()
  assert.ok(sourceHtml.includes(supportReference)&&sourceHtml.includes('89 observed events'))
  assert.ok(!sourceHtml.includes(correctedSupport))
  assert.equal((await app.request(supportHref.split('#')[0],{cookie:member})).status,403)
  await api('/reviews/'+id,'PUT',{revision:r.revision,slides:edited});assert.equal((await request('/reviews/'+id+'/export/pdf')).status,409,'Editing withdraws the previous explicit review')
  const personNow=(await api('/customer-people')).records.find(p=>p.id===person.id),privacy={revision:personNow.revision,confirmation:personNow.name,request:{verificationMethod:'verified-offline',receivedDate:on,requesterReference:randomUUID()}}
  const peerNow=(await api('/customer-people')).records.find(p=>p.id===peerPerson.id);await api('/customer-people/'+peerPerson.id+'/privacy/hold','POST',{revision:peerNow.revision,confirmation:peerNow.name,operation:'set',reason:'legal-obligation'});const heldPreview=await api('/customer-people/'+person.id+'/privacy/preview','POST',{revision:personNow.revision,emails:[]});assert.equal(heldPreview.held,true);const held=await api('/customer-people/'+person.id+'/privacy/erase','POST',{...privacy,emails:[],fingerprint:heldPreview.fingerprint,redactions:[]});assert.equal(held.receipt.outcome,'held');assert.ok((await api('/customer-people')).records.some(p=>p.id===person.id));assert.ok((await current(id)).id,'A shared deck survives erasure while another linked customer has a hold');const peerHeld=(await api('/customer-people')).records.find(p=>p.id===peerPerson.id);await api('/customer-people/'+peerPerson.id+'/privacy/hold','POST',{revision:peerHeld.revision,confirmation:peerHeld.name,operation:'release',reason:'review-completed'});
  const exported=await api('/customer-people/'+person.id+'/privacy/export','POST',privacy);assert.ok(exported.records.businessReviews.some(r=>r.id===id));const discovery=await api('/customer-people/'+person.id+'/privacy/preview','POST',{revision:personNow.revision,emails:[]});const erased=await api('/customer-people/'+person.id+'/privacy/erase','POST',{...privacy,emails:[],fingerprint:discovery.fingerprint,redactions:[]});assert.ok(erased.receipt.counts.businessReviews>=1);assert.equal((await request('/reviews?id='+id)).status,404,'Linked customer erasure removes captured person-derived review facts');const remaining=await api('/reviews','POST',{accountId,name:'Account-only review',kind:'QBR'});
  await api('/accounts/'+accountId,'DELETE',{confirmation:customerName});assert.equal((await request('/reviews?id='+id)).status,404);assert.equal((await request('/reviews/'+id+'/export/pptx')).status,404);assert.equal((await request('/reviews/'+id+'/export/pdf')).status,404);assert.equal((await request('/reviews?id='+remaining.id)).status,404)
  const unavailable=await app.request('/app/reviews?review='+id,{cookie});assert.equal(unavailable.status,404);assert.match(await unavailable.text(),/Return to business reviews/)
  assert.equal((await app.request(supportHref.split('#')[0],{cookie})).status,404,'Erasure also withdraws the captured source page')
  if(browser)for(const width of [1440,390]){const context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true});try{await context.addCookies(cookie.split('; ').map(pair=>{const[name,...rest]=pair.split('=');return{name,value:rest.join('='),url:app.origin}}));const page=await context.newPage(),response=await page.goto(app.origin+'/app/reviews?review='+id,{waitUntil:'networkidle'});assert.equal(response.status(),404);await scan(page,'REVIEW-001 erased review recovery '+width);await page.screenshot({path:join(evidence,'review-unavailable-'+width+'.png'),fullPage:true});await page.getByRole('link',{name:'Return to business reviews',exact:true}).focus();await Promise.all([page.waitForNavigation({waitUntil:'networkidle'}),page.keyboard.press('Enter')]);assert.match(await page.locator('#saved-reviews').innerText(),/No business reviews/)}finally{await context.close()}}
  if(browser)assert.deepEqual(failures,[])
  console.log('REVIEW-001 90-day native account evidence, dated adoption and support gaps, independently matched source figures, immutable source links, editable slides, explicit current-review gate, actual PPTX/PDF, replay-safe meeting follow-ups and account timeline/erasure passed'+(browser?' with native 1440/390, keyboard downloads, refusal recovery, axe/reflow and delayed/focus icon tooltips.':'.'))
 }finally{await app.close()}
}
