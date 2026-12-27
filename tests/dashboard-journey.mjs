import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFile} from 'node:fs/promises'
import {startWorker} from './worker.mjs'
import {scan,submit,failures,focused,openForms} from './a11y-checks.mjs'
export async function dashboardJourney({browser,evidence}={}){
 const on='2026-10-15',app=await startWorker({clock:Date.parse(on+'T12:00:00Z')}),cookie=app.cookie,end=on.slice(0,4)+'-12-31'
 const request=(path,method='GET',body,as=cookie,headers={})=>app.request('/api/buoy'+path,{cookie:as,method,body,headers})
 const api=async(path,method='GET',body,as=cookie)=>{const r=await request(path,method,body,as);assert.ok(r.ok,await r.clone().text());return r.json()}
 const invite=async(n,role)=>{const email='synthetic-buoy-'+n+'@example.test';await app.request('/auth/invite',{cookie,method:'POST',body:{email,displayName:'Report colleague '+n,role:'member'}});const as=await app.signIn(email),id=(await api('/state','GET',undefined,as)).operator.id;await api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId:id,roleId:role});return {id,cookie:as}}
 const spec={name:'At-risk ARR by CSM',object:'account',rules:{match:'all',conditions:[{field:'health.status',op:'eq',value:'at-risk'}]},segmentId:null,groupBy:'ownerId',measure:'revenue.arrMinor',operation:'sum',formula:null,chart:'bar',sharedRoles:['finance','csm']}
 try{
  const finance=await invite(9100,'finance'),csm=await invite(9101,'csm'),peer=await invite(9102,'csm'),ids=[]
  for(const [i,[currency,amount]]of [['USD',120000],['USD',60000],['EUR',75000],['USD',null]].entries()){
   const id='synthetic-buoy-'+(9200+i);ids.push(id);await api('/accounts','POST',{id,name:'Report customer '+i,renewalDate:end,noticeDays:30,renewalEvidence:'Reviewed terms',billing:null,support:{observedAt:on,reference:'Support register '+i,openTickets:2,urgentTickets:1}})
   await api('/accounts/'+id+'/owner','PUT',{ownerId:i<2?csm.id:peer.id})
   if(amount!==null)await api('/accounts/'+id+'/contract','POST',{revision:(await api('/state')).accounts.find(a=>a.id===id).revision,contract:{currency,contractStart:on.slice(0,4)+'-01-01',contractEnd:end,lines:[{product:'Annual seats',quantity:1,amountMinor:amount,frequency:'annual',entitlements:'Licensed seats'}],source:{reference:'Signed report order '+i,confirmedOn:on}}})
  }
  const report=await api('/reports','POST',{spec}),run=()=>api('/reports/'+report.id)
  let result=await run();assert.equal(result.result.count,4);assert.deepEqual(result.result.groups.map(g=>[g.currency,g.count,g.missing,g.value]).sort(),[['EUR',1,0,75000],['USD',2,0,180000],[null,1,1,null]].sort());assert.match(result.interpretation,/not a historical reconstruction/)
  const preview=await(await request('/reports/'+report.id+'/delivery-preview.txt')).text();assert.ok(preview.includes('180000'));assert.match(preview,/Current account evidence/);
  const csv=await(await request('/reports/'+report.id+'/export.csv')).text();for(const g of result.result.groups)assert.ok(csv.includes('"'+(g.value??'Unavailable')+'"'));assert.ok(csv.includes('"native minor units"'))
  assert.equal((await request('/reports','POST',{spec},finance.cookie)).status,403);assert.equal((await request('/dashboards','POST',{},finance.cookie)).status,403);assert.equal((await request('/reports','POST',{spec},cookie,{origin:'https://foreign.invalid'})).status,403);assert.equal((await request('/reports')).status,200);assert.equal((await request('/reports','GET',undefined,null)).status,401)
  const segment=await api('/segments','POST',{name:'Report reviewed cohort',mode:'static',accountIds:ids.slice(0,2),rules:{match:'all',conditions:[]},tier:null,stage:null,playbook:null})
  const narrowed=await api('/reports','POST',{spec:{...spec,name:'Selected at-risk ARR',segmentId:segment.id}}),filtered=await api('/reports/'+narrowed.id);assert.equal(filtered.result.count,2);assert.equal(filtered.result.groups[0].value,180000)
  const calculated=await api('/reports','POST',{spec:{...spec,name:'Half native ARR',segmentId:segment.id,formula:'revenue.arrMinor / 2'}});assert.equal((await api('/reports/'+calculated.id)).result.groups[0].value,90000);assert.match((await api('/reports/'+calculated.id)).result.inputs[0].explanation,/revenue.arrMinor/)
  assert.equal((await request('/reports','POST',{spec:{...spec,formula:'unknown.field / 2'}})).status,400)
  assert.equal((await request('/reports','POST',{spec:{...spec,formula:'process.exit()'}})).status,400)
  const currencyFormula=await api('/reports','POST',{spec:{...spec,name:'Same-currency portfolio input',formula:'sum(revenue.arrMinor)'}});const currencyResult=await api('/reports/'+currencyFormula.id);assert.ok(currencyResult.result.inputs.filter(i=>ids.slice(0,2).includes(i.id)).every(i=>i.value===180000));assert.equal(currencyResult.result.inputs.find(i=>i.id===ids[2]).value,75000)
  const zero=await api('/reports','POST',{spec:{...spec,formula:'revenue.arrMinor / 0'}});assert.ok((await api('/reports/'+zero.id)).result.groups.every(g=>g.value===null))
  const dashboard=await api('/dashboards','POST',{name:'Renewal review dashboard',sharedRoles:['finance','csm'],reportIds:[report.id,narrowed.id]})
  const view=await api('/reports','GET',undefined,finance.cookie);assert.equal(view.canManage,false);assert.ok(view.dashboards.some(d=>d.id===dashboard.id));assert.deepEqual((await api('/reports/'+report.id,'GET',undefined,finance.cookie)).result.groups,result.result.groups)
  const own=await api('/reports/'+report.id,'GET',undefined,csm.cookie);assert.equal(own.result.count,2);assert.equal(own.result.groups[0].value,180000);assert.ok(!JSON.stringify(own).includes(ids[2]));assert.ok(!JSON.stringify(own).includes('Report customer 2'))
  assert.equal((await request('/reports/'+report.id+'/export.csv','GET',undefined,csm.cookie)).status,200)
  const privateReport=await api('/reports','POST',{spec:{...spec,name:'Administrator source report',sharedRoles:[],groupBy:'support.reference'}});assert.equal((await request('/reports/'+privateReport.id,'GET',undefined,finance.cookie)).status,403)
  const stale=await run();await api('/reports','POST',{id:report.id,revision:stale.revision,spec:{...spec,name:'At-risk ARR by CSM revised'}});assert.equal((await request('/reports','POST',{id:report.id,revision:stale.revision,spec})).status,409)
  if(browser)for(const width of [1440,390]){
   const context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true})
   try{await context.addCookies(cookie.split('; ').map(pair=>{const[name,...rest]=pair.split('=');return{name,value:rest.join('='),url:app.origin}}));const page=await context.newPage();await page.goto(app.origin+'/app/reports',{waitUntil:'networkidle'});await page.locator('#report-create-panel > summary').click();const form=page.locator('#report-create');await form.getByLabel('Report name',{exact:true}).fill('Native report '+width);await form.locator('textarea[name=rules]').fill('{ invalid JSON');await submit(page,form.getByRole('button',{name:'Save report',exact:true}));assert.match(await page.locator('[role=alert]').innerText(),/valid report JSON/);assert.equal(await page.getByLabel('Report name',{exact:true}).inputValue(),'Native report '+width);await page.locator('#report-create textarea[name=rules]').fill(JSON.stringify(spec.rules));await page.getByLabel('Viewer role IDs, comma separated (optional)',{exact:true}).fill('finance');await submit(page,page.locator('#report-create').getByRole('button',{name:'Save report',exact:true}));assert.equal(await page.locator('[role=alert]').count(),0);assert.match(await page.locator('[id^=report-result-]').innerText(),/180000/);await openForms(page);await scan(page,'REPORT-002 author '+width);await page.screenshot({path:join(evidence,'reports-author-'+width+'.png'),fullPage:true});const download=page.waitForEvent('download');await page.getByRole('link',{name:'Export Native report '+width+' to CSV',exact:true}).focus();await page.keyboard.press('Enter');const artifact=await download;assert.equal(await artifact.failure(),null);for(const chart of ['table','bar']){const editedId=new URL(page.url()).searchParams.get('report'),panel=page.locator('#report-edit-panel-'+editedId);if(!await panel.evaluate(el=>el.open))await panel.locator('summary').click();const editForm=page.locator('#report-edit-'+editedId),editor=editForm.locator('textarea[name=spec]'),definition=JSON.parse(await editor.inputValue());await editor.fill(JSON.stringify({...definition,chart}));await submit(page,editForm.getByRole('button',{name:'Save report changes',exact:true}));assert.equal(await page.getByRole('alert').count(),0,await page.getByRole('alert').allTextContents().then(v=>v.join(' ')))}await page.goto(app.origin+'/app/reports?dashboard='+dashboard.id,{waitUntil:'networkidle'});await page.locator('#dashboard-create-panel > summary').click();const dform=page.locator('#dashboard-create');await dform.getByLabel('Dashboard name',{exact:true}).fill('Native dashboard '+width);await dform.locator('textarea[name=reportIds]').fill(narrowed.id);await dform.getByLabel('Dashboard viewer role IDs, comma separated (optional)',{exact:true}).fill('finance');await submit(page,dform.getByRole('button',{name:'Save dashboard',exact:true}));assert.match(await page.locator('[id^=report-result-]').innerText(),/2 matching accounts/);await scan(page,'REPORT-002 dashboard '+width);await page.screenshot({path:join(evidence,'reports-dashboard-'+width+'.png'),fullPage:true})}finally{await context.close()}
   const viewer=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true});try{await viewer.addCookies(finance.cookie.split('; ').map(pair=>{const[name,...rest]=pair.split('=');return{name,value:rest.join('='),url:app.origin}}));const page=await viewer.newPage();await page.goto(app.origin+'/app/reports?dashboard='+dashboard.id,{waitUntil:'networkidle'});assert.equal(await page.locator('form').count(),0);assert.match(await page.locator('[id^=report-result-]').first().innerText(),/180000/);await scan(page,'REPORT-002 read-only '+width);await page.screenshot({path:join(evidence,'reports-viewer-'+width+'.png'),fullPage:true})}finally{await viewer.close()}
  }
  const fresh=await run();await api('/reports','POST',{id:report.id,revision:fresh.revision,spec:{...spec,sharedRoles:[]}});assert.equal((await request('/reports/'+report.id,'GET',undefined,finance.cookie)).status,403)
  await api('/accounts/'+ids[0]+'/owner','PUT',{ownerId:peer.id});assert.equal((await api('/reports/'+narrowed.id,'GET',undefined,csm.cookie)).result.count,1)
  const personal=await api('/reports','POST',{spec:{...spec,name:'Identity-specific report',rules:{match:'all',conditions:[{field:'id',op:'eq',value:ids[0]}]}}});await api('/accounts/'+ids[0],'DELETE',{confirmation:'Report customer 0'});assert.equal((await request('/reports/'+personal.id)).status,404);assert.equal((await api('/reports/'+narrowed.id)).result.count,1)
  for(const n of [0,1]){const a=await api('/accounts','POST',{id:'synthetic-buoy-'+(9300+n),name:'Precision customer '+n,renewalDate:end,noticeDays:30,renewalEvidence:'Precision terms',billing:null,support:null});await api('/accounts/'+a.id+'/contract','POST',{revision:(await api('/state')).accounts.find(r=>r.id===a.id).revision,contract:{currency:'USD',contractStart:on.slice(0,4)+'-01-01',contractEnd:end,lines:[{product:'Exact precision contract',quantity:1,amountMinor:Number.MAX_SAFE_INTEGER,frequency:'annual',entitlements:'One seat'}],source:{reference:'Precision signed order '+n,confirmedOn:on}}})}
  const precision=await api('/reports','POST',{spec:{...spec,name:'Exact report range',rules:{match:'all',conditions:[{field:'name',op:'contains',value:'Precision customer'}]},groupBy:'revenue.currency'}}),range=await api('/reports/'+precision.id);assert.equal(range.result.count,2);assert.equal(range.result.groups[0].value,null);assert.match(range.result.groups[0].reason,/exact native minor-unit range/)
  await starterDashboards({app,api,request,browser,evidence,csm,peer,finance,on,end})
  await assignedAuthor({app,api,request,invite,browser,evidence,on,end})
  if(browser)assert.deepEqual(failures,[])
  console.log('REPORT-002 saved at-risk native ARR reports, live segment and current book scopes, missing and currency groups, formulas, dashboard role sharing, independent CSV parity, explicit readonly authority, stale edit/origin/privacy fences passed'+(browser?' at native 1440/390 with keyboard export, refusal recovery, axe and 320 reflow.':'.'))
 }finally{await app.close()}
}

// Independent cohort and totals exercise the built Worker, native forms and
// actual downloaded bytes. No expected count comes from another report.
async function starterDashboards({app,api,request,browser,evidence,csm,peer,finance,on,end}){
 const people=[csm,peer],ids=Array.from({length:6},(_,i)=>'synthetic-buoy-'+(9400+i))
 const values=[10,55,90,null,90,55].map((report_health,i)=>({report_health,report_selected:i===5?0:1}))
 const revision=async id=>(await api('/state')).accounts.find(a=>a.id===id).revision
 for(const [key,label]of [['report_health','Starter health input'],['report_selected','Starter membership input']])await api('/fields','POST',{key,label,type:'number'})
 for(const [i,score]of [10,55,90,null,90,55].entries()){
  await api('/accounts','POST',{id:ids[i],name:'Starter customer '+i,renewalDate:end,noticeDays:30,renewalEvidence:'Reviewed starter terms',billing:null,support:null})
  if(i!==4)await api('/accounts/'+ids[i]+'/owner','PUT',{ownerId:people[[0,1,0,1,0,1][i]].id})
  await api('/accounts/'+ids[i]+'/fields','PUT',{revision:await revision(ids[i]),values:{report_health:score,report_selected:i===5?0:1},source:'Reviewed independent starter register'})
 }
 await api('/scorecards/publish','POST',{revision:null,config:{name:'Starter health register',measures:[{key:'health',name:'Reviewed starter health',field:'custom.report_health',min:0,max:100,weight:1,direction:'higher',missing:'unknown'}],bands:{riskBelow:40,healthyAt:75},segments:[]}})
 const segment=await api('/segments','POST',{name:'Starter current membership',mode:'dynamic',accountIds:[],rules:{match:'all',conditions:[{field:'custom.report_selected',op:'eq',value:1}]},tier:null,stage:null,playbook:null})
 const names=['Current portfolio health distribution','Current CSM book size'],presets=['portfolio-health','csm-book-size'],created=[]
 const expectedHealth=[['at-risk','at-risk',1],['healthy','healthy',2],['unknown','unknown',1],['watch','watch',1]],expectedBooks=[[csm.id,'Report colleague 9101',2],[peer.id,'Report colleague 9102',2],[null,'Unassigned',1]]
 const order=rows=>rows.toSorted((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
 const verifyCsv=(text,name,groups)=>assert.deepEqual(order(csvCells(text)),order([['Report','Grouping','Currency','Accounts','Missing inputs','Value','Unit','Formula'],...groups.map(([,label,count])=>[name,label,'',String(count),'0',String(count),'accounts','count'])]),'Every parsed CSV field and group matches the independent cohort, without missing, extra or duplicate rows')
 async function verifyRun(item,groups,members,as){
  const run=await api('/reports/'+item.reportId,'GET',undefined,as)
  assert.equal(run.result.count,members.length)
  assert.deepEqual(order(run.result.groups.map(g=>[g.group,g.label,g.count,g.currency,g.missing,g.value,g.reason])),order(groups.map(([group,label,count])=>[group,label,count,null,0,count,null])))
  assert.deepEqual(order(run.result.inputs.map(i=>[i.id,i.value])),order(members.map(id=>[id,1])),'Current membership is applied before grouping and counting')
  verifyCsv(await(await request('/reports/'+item.reportId+'/export.csv','GET',undefined,as)).text(),names[item.kind],groups)
 }
 async function verifyPage(page,item,groups){
  const result=page.locator('#report-result-'+item.reportId)
  assert.deepEqual(order(await result.locator('tbody tr').evaluateAll(rows=>rows.map(row=>[...row.cells].map(cell=>cell.textContent.trim())))),order(groups.map(([,label,count])=>[label,'—',String(count),'0',String(count)])))
  assert.deepEqual(order(await result.locator('meter').evaluateAll(meters=>meters.map(m=>[m.getAttribute('aria-label'),Number(m.value)]))),order(groups.map(([,label,count])=>[label+'  value',count])))
  assert.deepEqual(order(await result.locator('ul[aria-label] > li').allTextContents()),order(groups.map(([,label,count])=>label+' : '+count+' '+count)))
  const download=page.waitForEvent('download');await result.getByRole('link',{name:'Export '+names[item.kind]+' to CSV',exact:true}).click()
  const artifact=await download;assert.equal(await artifact.failure(),null);verifyCsv(await readFile(await artifact.path(),'utf8'),names[item.kind],groups)
 }
 const adminEmail='synthetic-buoy-9103'+'@'+'example.test'
 assert.equal((await app.request('/auth/invite',{cookie:app.cookie,method:'POST',body:{email:adminEmail,displayName:'Starter administrator',role:'admin'}})).status,202)
 const adminCookie=await app.signIn(adminEmail)
 const all=await api('/dashboards','POST',{presetId:presets[0],segmentId:null},adminCookie)
 await verifyRun({reportId:all.reportId,kind:0},[['at-risk','at-risk',1],['healthy','healthy',2],['unknown','unknown',6],['watch','watch',2]],['synthetic-buoy-9201','synthetic-buoy-9202','synthetic-buoy-9203','synthetic-buoy-9300','synthetic-buoy-9301',...ids],adminCookie)
 const before=await api('/reports'),outbound=app.outbound.length
 for(const body of [{presetId:'absent',segmentId:null},{presetId:presets[0],segmentId:'absent'},{presetId:presets[0],segmentId:null,sharedRoles:['finance']},{presetId:presets[0],segmentId:null,schedule:{channel:'slack'}}])assert.equal((await request('/dashboards','POST',body)).status,400)
 for(const [as,headers,status]of [[null,{},401],[finance.cookie,{},403],[app.cookie,{origin:'https://foreign.invalid'},403]])assert.equal((await request('/dashboards','POST',{presetId:presets[0],segmentId:segment.id},as,headers)).status,status)
 assert.deepEqual(await api('/reports'),before,'Refused starter requests create neither reports nor dashboards')
 for(const width of browser?[1440,390]:[null]){
  const context=browser?await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true}):null
  try{
   if(context)await context.addCookies(app.cookie.split('; ').map(pair=>{const[name,...rest]=pair.split('=');return{name,value:rest.join('='),url:app.origin}}))
   const page=context?await context.newPage():null
   for(const kind of [0,1]){
    const prior=await api('/reports');let dashboardId,reportId
    if(page){
     await page.goto(app.origin+'/app/reports',{waitUntil:'networkidle'});await page.locator('#dashboard-preset-panel > summary').click()
     const form=page.locator('#dashboard-preset');await form.getByLabel('Starter dashboard',{exact:true}).selectOption(presets[kind]);await form.getByLabel('Starter segment',{exact:true}).selectOption(segment.id)
     await submit(page,form.getByRole('button',{name:'Create private starter',exact:true}));assert.equal(await page.getByRole('alert').count(),0)
     dashboardId=new URL(page.url()).searchParams.get('dashboard')
    }else{const saved=await api('/dashboards','POST',{presetId:presets[kind],segmentId:segment.id});dashboardId=saved.id;reportId=saved.reportId}
    const catalog=await api('/reports'),dashboard=catalog.dashboards.find(d=>d.id===dashboardId)
    assert.ok(dashboard);assert.equal(catalog.dashboards.length,prior.dashboards.length+1);assert.equal(catalog.reports.length,prior.reports.length+1)
    assert.deepEqual(dashboard.sharedRoles,[]);assert.equal(dashboard.reportIds.length,1);reportId??=dashboard.reportIds[0];assert.deepEqual(dashboard.reportIds,[reportId])
    const report=catalog.reports.find(r=>r.id===reportId);assert.deepEqual(report.spec.sharedRoles,[]);assert.equal(report.spec.segmentId,segment.id)
    assert.equal(report.spec.groupBy,kind===0?'health.status':'ownerId');assert.equal(report.spec.operation,'count');assert.equal(report.spec.formula,null)
    const item={id:dashboardId,reportId,kind};created.push(item)
    await verifyRun(item,kind===0?expectedHealth:expectedBooks,ids.slice(0,5))
    assert.equal((await request('/reports/'+reportId,'GET',undefined,finance.cookie)).status,403,'A starter creates no viewer grant')
    assert.ok(!(await api('/reports','GET',undefined,finance.cookie)).dashboards.some(d=>d.id===dashboardId))
    if(page){
     if(width===1440){await verifyPage(page,item,kind===0?expectedHealth:expectedBooks);await scan(page,'Private starter '+kind)}
     await page.screenshot({path:join(evidence,'starter-'+presets[kind]+'-'+width+'.png'),fullPage:true})
    }
   }
  }finally{await context?.close()}
 }
 assert.equal(app.outbound.length,outbound,'Explicit starter creation sends no provider request')
 const selected=created.filter((_,i)=>i<2)
 async function reconcile(health,books,members){
  for(const item of created)await verifyRun(item,item.kind===0?health:books,members)
  if(browser){const context=await browser.newContext({viewport:{width:1440,height:1000},ignoreHTTPSErrors:true});try{
   await context.addCookies(app.cookie.split('; ').map(pair=>{const[name,...rest]=pair.split('=');return{name,value:rest.join('='),url:app.origin}}));const page=await context.newPage()
   for(const item of selected){await page.goto(app.origin+'/app/reports?dashboard='+item.id,{waitUntil:'networkidle'});await verifyPage(page,item,item.kind===0?health:books)}
  }finally{await context.close()}}
 }
 const setValues=async(i,patch)=>{Object.assign(values[i],patch);return api('/accounts/'+ids[i]+'/fields','PUT',{revision:await revision(ids[i]),values:values[i],source:'Reviewed changed starter register'})}
 await setValues(0,{report_selected:0});await setValues(5,{report_selected:1})
 const members=ids.slice(1),memberHealth=[['healthy','healthy',2],['unknown','unknown',1],['watch','watch',2]]
 await reconcile(memberHealth,[[csm.id,'Report colleague 9101',1],[peer.id,'Report colleague 9102',3],[null,'Unassigned',1]],members)
 await api('/accounts/'+ids[2]+'/owner','PUT',{ownerId:peer.id})
 const books=[[peer.id,'Report colleague 9102',4],[null,'Unassigned',1]]
 await reconcile(memberHealth,books,members)
 await setValues(1,{report_health:90});await setValues(3,{report_health:10})
 await reconcile([['at-risk','at-risk',1],['healthy','healthy',3],['watch','watch',1]],books,members)
 // Sharing remains an explicit separate action, and follows the viewer's
 // current book on every read. A moved account is never resurrected by a share.
 const book=selected[1],saved=(await api('/reports/'+book.reportId))
 await api('/reports','POST',{id:book.reportId,revision:saved.revision,spec:{...saved.spec,sharedRoles:['csm']}})
 await verifyRun(book,[[peer.id,'Report colleague 9102',4]],ids.slice(1).filter((_,i)=>i!==3),peer.cookie)
 await api('/accounts/'+ids[1]+'/owner','PUT',{ownerId:csm.id})
 await verifyRun(book,[[peer.id,'Report colleague 9102',3]],[ids[2],ids[3],ids[5]],peer.cookie)
 const shared=await api('/reports/'+book.reportId);await api('/reports','POST',{id:book.reportId,revision:shared.revision,spec:{...shared.spec,sharedRoles:[]}})
 assert.equal((await request('/reports/'+book.reportId+'/export.csv','GET',undefined,peer.cookie)).status,403)
 await api('/accounts/'+ids[3],'DELETE',{confirmation:'Starter customer 3'})
 await reconcile([['healthy','healthy',3],['watch','watch',1]],[[csm.id,'Report colleague 9101',1],[peer.id,'Report colleague 9102',2],[null,'Unassigned',1]],[ids[1],ids[2],ids[4],ids[5]])
 assert.equal((await request('/accounts','POST',{id:ids[3],name:'Starter customer 3',renewalDate:end,noticeDays:30,renewalEvidence:'Replayed starter',billing:null,support:null})).status,409)
 for(const i of [1,2,4,5])await setValues(i,{report_selected:0})
 await reconcile([],[],[])
 console.log('REPORT-002 private health and CSM starters reconcile every HTTP, chart, table and parsed CSV group after membership, ownership, source, revocation and erasure changes; empty cohorts remain empty.')
}

function csvCells(text){
 const rows=[];let row=[],value='',quoted=false
 for(let i=0;i<text.length;i++){
  const c=text[i]
  if(c==='"'){if(quoted&&text[i+1]==='"'){value+='"';i++}else quoted=!quoted}
  else if(c===','&&!quoted){row.push(value);value=''}
  else if((c==='\r'||c==='\n')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(value);rows.push(row);row=[];value=''}
  else value+=c
 }
 assert.equal(quoted,false,'Downloaded CSV quotes are balanced')
 if(value||row.length){row.push(value);rows.push(row)}
 return rows
}

export async function portfolioHealthJourney({browser} = {}) {
 let clock = Date.parse('2026-10-04T12:00:00Z')
 const app = await startWorker({clock: () => clock})
 let owner = app.cookie
 const viewerEmail = 'portfolio-viewer@example.test'
 const reportPath = '/reports/prebuilt/portfolio-health'
 const request = (path, method = 'GET', body, cookie = owner) => app.request('/api/buoy' + path, {method, body, cookie})
 const api = async (path, method, body, cookie) => {
  const result = await request(path, method, body, cookie)
  assert.ok(result.ok, await result.clone().text())
  return result.json()
 }
 const dates = [['2026-10-06', '2026-10-11'], ['2026-10-12', '2026-10-18'], ['2026-10-19', '2026-10-20']]
 const labels = ['Healthy', 'Watch', 'At risk', 'Unknown', 'Missing history']
 const bandKeys = ['healthy', 'watch', 'at-risk', 'unknown', 'missing']
 const headers = ['Week start (UTC)', 'Week end (UTC)', ...labels]
 const filter = segmentId => new URLSearchParams({start: dates[0][0], end: dates.at(-1)[1], ...(segmentId ? {segmentId} : {})})
 const expectedRows = counts => dates.map((days, index) => [...days, ...counts[index].map(String)])
 function verifyCsv(text, expected) {
  assert.deepEqual(csvCells(text), [headers, ...expectedRows(expected)])
 }
 async function verifyResult(cookie, segmentId, expected) {
  const query = filter(segmentId)
  const result = await api(reportPath + '?' + query, 'GET', undefined, cookie)
  assert.equal(result.accountCount, expected[0].reduce((sum, count) => sum + count, 0))
  assert.equal(result.segmentId, segmentId)
  assert.deepEqual(result.weeks.map(week => [week.start, week.end, ...bandKeys.map(key => String(week.counts[key]))]), expectedRows(expected))
  const csv = await request(reportPath + '/export.csv?' + query, 'GET', undefined, cookie)
  assert.equal(csv.status, 200)
  assert.match(csv.headers.get('content-disposition'), /attachment; filename=buoy-portfolio-health\.csv/)
  verifyCsv(await csv.text(), expected)
  return result
 }
 try {
  assert.equal((await app.request('/auth/invite', {cookie: owner, method: 'POST', body: {email: viewerEmail, displayName: 'Portfolio viewer', role: 'member'}})).status, 202)
  let viewer = await app.signIn(viewerEmail)
  const viewerId = (await api('/state', 'GET', undefined, viewer)).operator.id
  await api('/roles/assignments', 'PUT', {revision: (await api('/roles')).revision, personId: viewerId, roleId: 'csm'})
  const [changing, outsideScope, unknown, outsideSegment, late] = Array.from({length: 5}, (_, i) => 'synthetic-buoy-' + (9700 + i))
  await api('/fields', 'POST', {key: 'portfolio_score', label: 'Reviewed portfolio score', type: 'number'})
  async function setScore(id, score) {
   const {revision} = (await api('/state')).accounts.find(account => account.id === id)
   await api('/accounts/' + id + '/fields', 'PUT', {revision, values: {portfolio_score: score}, source: 'Reviewed portfolio register'})
  }
  async function createAccount(id, score) {
   await api('/accounts', 'POST', {id, name: 'Portfolio customer ' + id, renewalDate: '2026-12-31', noticeDays: 30, renewalEvidence: 'Reviewed renewal terms', billing: null, support: null})
   if (id !== outsideScope) await api('/accounts/' + id + '/owner', 'PUT', {ownerId: viewerId})
   if (score !== null) await setScore(id, score)
  }
  await createAccount(changing, 10)
  await createAccount(outsideScope, 90)
  await createAccount(unknown, null)
  await createAccount(outsideSegment, 90)
  await api('/scorecards/publish', 'POST', {revision: null, config: {
   name: 'Portfolio scorecard', measures: [{key: 'health', name: 'Reviewed score', field: 'custom.portfolio_score', min: 0, max: 100, weight: 1, direction: 'higher', missing: 'unknown'}],
   bands: {riskBelow: 40, healthyAt: 75}, segments: [],
  }})
  for (const [instant, account, score, band] of [
   ['2026-10-11T23:59:59.000Z', changing, 55, 'watch'],
   ['2026-10-12T00:00:00.000Z', changing, 90, 'healthy'],
   ['2026-10-16T12:00:00.000Z', outsideScope, 55, 'watch'],
   ['2026-10-19T00:00:00.000Z', changing, 10, 'at-risk'],
  ]) {
   clock = Date.parse(instant)
   owner = await app.signIn('owner@example.test')
   await setScore(account, score)
   const {history} = await api('/scorecards')
   assert.ok(history.some(row => row.accountId === account && row.band === band && row.calculatedAt === instant))
   if (account === outsideScope) assert.ok(history.some(row => row.accountId === account && row.band === 'healthy' && row.calculatedAt === instant),
    'The earlier observation at the same timestamp must lose to the later retained change')
  }
  clock = Date.parse('2026-10-22T12:00:00Z')
  owner = await app.signIn('owner@example.test')
  viewer = await app.signIn(viewerEmail)
  await createAccount(late, 90)
  assert.equal((await api('/scorecards')).accounts.find(account => account.accountId === late).band, 'healthy')
  const staticSegment = (name, accountIds) => api('/segments', 'POST', {name, mode: 'static', accountIds, rules: {match: 'all', conditions: []}, tier: null, stage: null, playbook: null})
  const segment = await staticSegment('Reviewed portfolio cohort', [changing, outsideScope, unknown, late])
  const hidden = await staticSegment('Unassigned portfolio cohort', [outsideScope])
  const empty = await staticSegment('Empty portfolio cohort', [])
  const savedName = 'Restored health report'
  const saved = await api('/reports', 'POST', {spec: {
   name: savedName, object: 'account', rules: {match: 'all', conditions: []},
   segmentId: null, groupBy: 'health.status', measure: 'name', operation: 'count',
   formula: null, chart: 'table', sharedRoles: [],
  }})
  // Installation restores preserve opaque saved report IDs.
  await app.db.prepare('UPDATE buoy_reports SET id=? WHERE id=?').bind('portfolio-health', saved.id).run()
  assert.equal((await api('/reports/portfolio-health')).spec?.name, savedName)
  const savedCsv = await request('/reports/portfolio-health/export.csv')
  assert.equal(savedCsv.status, 200)
  const [savedHeader, ...savedRows] = csvCells(await savedCsv.text())
  assert.equal(savedHeader[0], 'Report')
  assert.ok(savedRows.length && savedRows.every(row => row[0] === savedName))

  const ownerCounts = [[1, 1, 0, 1, 1], [1, 1, 0, 1, 1], [0, 1, 1, 1, 1]]
  const viewerCounts = [[0, 1, 0, 1, 1], [1, 0, 0, 1, 1], [0, 0, 1, 1, 1]]
  await verifyResult(owner, segment.id, ownerCounts)
  await verifyResult(owner, null, ownerCounts.map(([healthy, ...other]) => [healthy + 1, ...other]))
  await verifyResult(owner, empty.id, dates.map(() => [0, 0, 0, 0, 0]))
  const scoped = await verifyResult(viewer, segment.id, viewerCounts)
  const exportReceipts = async (personId) => (await api('/audit?' + new URLSearchParams({action: 'data.exported', actor: 'person:' + personId}))).entries
  const receipts = await exportReceipts(viewerId)
  assert.equal(receipts.length, 1, 'One successful CSV download creates one export receipt')
  assert.match(receipts[0].subject, /^report:[0-9a-f-]+$/)
  assert.equal(receipts[0].detail, '')
  assert.deepEqual(scoped.segments, [{id: segment.id, name: 'Reviewed portfolio cohort'}])
  await verifyResult(viewer, null, viewerCounts.map(([healthy, ...other]) => [healthy + 1, ...other]))
  for (const endpoint of [reportPath, reportPath + '/export.csv']) {
   assert.equal((await request(endpoint, 'GET', undefined, null)).status, 401)
   assert.equal((await request(endpoint + '?' + filter(hidden.id), 'GET', undefined, viewer)).status, 404)
   for (const invalid of ['start=2026-02-30', 'start=2026-10-12&end=2026-10-11', 'end=2026-10-23', 'start=2025-01-01', 'end=2026-10-12&end=2026-10-13']) {
    assert.equal((await request(endpoint + '?' + invalid)).status, 400)
   }
  }
  const defaultReport = await api(reportPath)
  assert.deepEqual([defaultReport.start, defaultReport.end], ['2026-09-25', '2026-10-22'])
  const ownerId = (await api('/state')).operator.id
  const beforeHead = (await exportReceipts(ownerId)).length
  const csvMetadata = await request(reportPath + '/export.csv?' + filter(segment.id), 'HEAD')
  assert.equal(csvMetadata.status, 200)
  assert.equal(await csvMetadata.text(), '')
  assert.equal((await exportReceipts(ownerId)).length, beforeHead, 'A metadata request does not download or audit a CSV')

  if (browser) for (const [width, cookie, expected] of [[1440, owner, ownerCounts], [390, viewer, viewerCounts]]) {
   const context = await browser.newContext({viewport: {width, height: 1000}, ignoreHTTPSErrors: true})
   try {
    await context.addCookies(cookie.split('; ').map(pair => {
     const [name, ...value] = pair.split('=')
     return {name, value: value.join('='), url: app.origin}
    }))
    const page = await context.newPage()
    await page.goto(app.origin + '/app/reports', {waitUntil: 'networkidle'})
    const link = page.getByRole('link', {name: 'Portfolio health over time', exact: true})
    await focused(page, link, 'Portfolio dashboard keyboard focus')
    await Promise.all([page.waitForNavigation(), page.keyboard.press('Enter')])
    await page.getByLabel('Start date (UTC)').fill(dates[0][0])
    await page.getByLabel('End date (UTC)').fill(dates.at(-1)[1])
    await page.getByLabel('Segment', {exact: true}).selectOption(segment.id)
    await submit(page, page.getByRole('button', {name: 'Apply filters', exact: true}))
    const table = page.getByRole('table', {name: 'Weekly health-band counts'})
    assert.deepEqual(await table.locator('thead th').allTextContents(), headers)
    assert.deepEqual(await table.locator('tbody tr').evaluateAll(rows => rows.map(row => [...row.cells].map(cell => cell.textContent.trim()))), expectedRows(expected))
    assert.deepEqual(await table.getByRole('rowheader').allTextContents(), dates.flat())
    const chart = page.getByRole('region', {name: 'Weekly health chart'})
    const scales = await chart.getByRole('meter').evaluateAll(meters => meters.map(meter => meter.max))
    assert.deepEqual(scales, expected.flatMap(counts => {
     const total = counts.reduce((sum, count) => sum + count, 0)
     return counts.map(() => total)
    }))
    const palette = await chart.evaluate((element, tokens) => tokens.map(token => getComputedStyle(element).getPropertyValue(token).trim()),
     ['--buoy-green-ink', '--buoy-amber-ink', '--buoy-red-ink', '--buoy-muted', '--buoy-muted'])
    assert.ok(palette.every(Boolean) && new Set(palette).size === 4, 'Buoy provides distinct health-band colors')
    assert.deepEqual(await chart.locator('meter').evaluateAll(meters => meters.map(meter => [
     meter.getAttribute('aria-label'), meter.value, getComputedStyle(meter).getPropertyValue('--band-color').trim(),
    ])), dates.flatMap(([start, end], week) => labels.map((label, index) => [label + ', ' + start + ' to ' + end, expected[week][index], palette[index]])))
    const downloadLink = page.getByRole('link', {name: 'Export portfolio health to CSV', exact: true})
    await focused(page, downloadLink, 'Portfolio CSV keyboard focus')
    const download = page.waitForEvent('download')
    await page.keyboard.press('Enter')
    const artifact = await download
    assert.equal(await artifact.failure(), null)
    verifyCsv(await readFile(await artifact.path(), 'utf8'), expected)
    await scan(page, 'REPORT-002 portfolio health ' + width)
   } finally { await context.close() }
  }
  await api('/accounts/' + changing + '/owner', 'PUT', {ownerId})
  await verifyResult(viewer, segment.id, [[0, 0, 0, 1, 1], [0, 0, 0, 1, 1], [0, 0, 0, 1, 1]])
  await verifyResult(owner, segment.id, ownerCounts)
  const beforeRefusal = (await exportReceipts(viewerId)).length
  assert.equal((await request(reportPath + '/export.csv?' + filter(hidden.id), 'GET', undefined, viewer)).status, 404)
  await api('/roles/assignments', 'PUT', {revision: (await api('/roles')).revision, personId: viewerId, roleId: 'support'})
  assert.equal((await api('/state', 'GET', undefined, viewer)).accounts.length, 5)
  assert.equal((await request(reportPath, 'GET', undefined, viewer)).status, 403)
  assert.equal((await request(reportPath + '/export.csv', 'GET', undefined, viewer)).status, 403)
  assert.equal((await exportReceipts(viewerId)).length, beforeRefusal, 'Refused downloads create no successful export receipt')
  console.log('REPORT-002 portfolio health reconciled UTC boundaries, retained bands, missing history, current segment and viewer scope with CSV' + (browser ? ', chart and table at 1440 and 390 pixels.' : '.'))
 } finally { await app.close() }
}

// Explicit author assignments exercise the same native builder as administrators.
async function assignedAuthor({app,api,request,invite,browser,evidence,on,end}){
 const author=await invite(9600,'csm'),peer=await invite(9601,'csm'),viewer=await invite(9602,'finance')
 const permissions={read:'own-shared',reports:'author',export:'own-reports',commercialRead:'own'}
 const role=await api('/roles/definitions','POST',{revision:(await api('/roles')).revision,name:'Scoped report author',permissions,scope:{kind:'all'},commercial:'full'})
 const assign=async(person,extra={})=>api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId:person.id,roleId:role.id,...extra})
 await assign(author);await assign(peer)
 const ids=[0,1,2].map(i=>'synthetic-buoy-'+(9610+i))
 for(const [i,amount]of [42000,18000,75000].entries()){
  await api('/accounts','POST',{id:ids[i],name:'Author account '+i,renewalDate:end,noticeDays:30,renewalEvidence:'Reviewed author terms',billing:null,support:null})
  await api('/accounts/'+ids[i]+'/owner','PUT',{ownerId:i===2?peer.id:author.id})
  await api('/accounts/'+ids[i]+'/contract','POST',{revision:(await api('/state')).accounts.find(a=>a.id===ids[i]).revision,contract:{currency:'USD',contractStart:on.slice(0,4)+'-01-01',contractEnd:end,lines:[{product:'Author seats',quantity:1,amountMinor:amount,frequency:'annual',entitlements:'Reviewed seats'}],source:{reference:'Author signed order '+i,confirmedOn:on}}})
 }
 const spec={name:'Scoped author ARR',object:'account',rules:{match:'all',conditions:[{field:'name',op:'contains',value:'Author account'}]},segmentId:null,groupBy:'ownerId',measure:'revenue.arrMinor',operation:'sum',formula:null,chart:'bar',sharedRoles:[role.id,'finance']}
 const before=await api('/reports')
 for(const other of [{...spec,object:'contact'},{...spec,groupBy:'support.reference'},{...spec,formula:'custom.report_health * 2'}])assert.equal((await request('/reports','POST',{spec:other},author.cookie)).status,400)
 assert.deepEqual(await api('/reports'),before,'Unpermitted objects and fields leave definitions unchanged')
 const saved=await api('/reports','POST',{spec},author.cookie)
 const run=async(as)=>api('/reports/'+saved.id,'GET',undefined,as)
 const check=async(as,group,count,value)=>{
  const data=await run(as);assert.equal(data.result.count,count);assert.deepEqual(data.result.groups.map(g=>[g.group,g.count,g.value]),[[group,count,value]])
  assert.deepEqual(csvCells(await(await request('/reports/'+saved.id+'/export.csv','GET',undefined,as)).text()).slice(1),[[spec.name,as===author.cookie?'Report colleague 9600':as===peer.cookie?'Report colleague 9601':'Report colleague 9600','USD',String(count),'0',String(value),'native minor units','revenue.arrMinor']])
  return data
 }
 await check(author.cookie,author.id,2,60000);await check(peer.cookie,peer.id,1,75000)
 const all=await run(viewer.cookie);assert.equal(all.result.count,3);assert.equal(all.result.groups.reduce((n,g)=>n+g.value,0),135000)
 const dashboard=await api('/dashboards','POST',{name:'Author current book',sharedRoles:[role.id,'finance'],reportIds:[saved.id]},author.cookie)
 let inventory=await api('/reports','GET',undefined,author.cookie);assert.equal(inventory.canManage,true);assert.equal(inventory.reports.find(r=>r.id===saved.id).canEdit,true);assert.ok(inventory.dashboards.some(d=>d.id===dashboard.id))
 const peerView=await run(peer.cookie);assert.equal(peerView.canEdit,false)
 const prior=await run(author.cookie)
 assert.equal((await request('/reports','POST',{id:saved.id,revision:prior.revision,spec:{...spec,name:'Peer overwrite'}},peer.cookie)).status,403)
 const d=(await api('/reports')).dashboards.find(d=>d.id===dashboard.id)
 assert.equal((await request('/dashboards','POST',{id:d.id,revision:d.revision,name:'Peer overwrite',sharedRoles:[],reportIds:[saved.id]},peer.cookie)).status,403)
 assert.deepEqual(await run(author.cookie),prior,'A shared definition grants no edit authority to another author')
 const privateStarter=await api('/dashboards','POST',{presetId:'csm-book-size',segmentId:null},author.cookie)
 assert.equal((await api('/reports/'+privateStarter.reportId,'GET',undefined,author.cookie)).result.count,2)
 assert.equal((await request('/reports/'+privateStarter.reportId,'GET',undefined,peer.cookie)).status,403)
 if(browser)for(const width of [1440,390]){
  const context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true})
  try{
   await context.addCookies(author.cookie.split('; ').map(pair=>{const[name,...rest]=pair.split('=');return{name,value:rest.join('='),url:app.origin}}))
   const page=await context.newPage();await page.goto(app.origin+'/app/reports?dashboard='+dashboard.id,{waitUntil:'networkidle'})
   if(width===1440){
    const result=page.locator('#report-result-'+saved.id);assert.deepEqual(await result.locator('tbody tr').evaluateAll(rows=>rows.map(row=>[...row.cells].map(cell=>cell.textContent.trim()))),[['Report colleague 9600','USD','2','0','60000']])
    assert.equal(await result.locator('meter').evaluate(el=>el.value),60000)
    const download=page.waitForEvent('download');await result.getByRole('link',{name:'Export '+spec.name+' to CSV',exact:true}).click();const artifact=await download;assert.equal(await artifact.failure(),null);assert.equal(csvCells(await readFile(await artifact.path(),'utf8'))[1][5],'60000')
    await page.locator('#report-create-panel > summary').click();const form=page.locator('#report-create');await form.getByLabel('Report name',{exact:true}).fill('Native assigned author count');await form.getByLabel('Aggregation',{exact:true}).selectOption('count');await form.locator('textarea[name=rules]').fill('{ invalid');await submit(page,form.getByRole('button',{name:'Save report',exact:true}));assert.equal(await page.getByRole('alert').count(),1);assert.equal(await page.locator('#report-create').getByLabel('Report name',{exact:true}).inputValue(),'Native assigned author count');await page.locator('#report-create textarea[name=rules]').fill(JSON.stringify(spec.rules));await submit(page,page.locator('#report-create').getByRole('button',{name:'Save report',exact:true}));assert.equal(await page.getByRole('alert').count(),0)
    const reportId=new URL(page.url()).searchParams.get('report'),edit=page.locator('#report-edit-panel-'+reportId);await edit.locator('summary').click();const formEdit=page.locator('#report-edit-'+reportId),editor=formEdit.locator('textarea[name=spec]');await editor.fill(JSON.stringify({...JSON.parse(await editor.inputValue()),name:'Native assigned author revised'}));await submit(page,formEdit.getByRole('button',{name:'Save report changes',exact:true}));assert.equal(await page.getByRole('alert').count(),0);assert.equal((await api('/reports/'+reportId,'GET',undefined,author.cookie)).spec.name,'Native assigned author revised')
    await scan(page,'Assigned report author')
   }
   await page.screenshot({path:join(evidence,'reports-assigned-author-'+width+'.png'),fullPage:true})
   await page.goto(app.origin+'/app/reports?report='+saved.id,{waitUntil:'networkidle'})
  }finally{await context.close()}
  const view=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true})
  try{
   await view.addCookies(peer.cookie.split('; ').map(pair=>{const[name,...rest]=pair.split('=');return{name,value:rest.join('='),url:app.origin}}));const page=await view.newPage();await page.goto(app.origin+'/app/reports?report='+saved.id,{waitUntil:'networkidle'})
   if(width===1440){assert.equal(await page.locator('#report-edit-panel-'+saved.id).count(),0);assert.match(await page.locator('#report-result-'+saved.id).innerText(),/75000/)}
   await page.screenshot({path:join(evidence,'reports-shared-author-'+width+'.png'),fullPage:true})
  }finally{await view.close()}
 }
 const personal=await api('/reports','POST',{spec:{...spec,name:'Private identity-filtered author report',rules:{match:'all',conditions:[{field:'id',op:'eq',value:ids[0]}]},sharedRoles:[]}},author.cookie)
 await api('/accounts/'+ids[0]+'/owner','PUT',{ownerId:peer.id});await check(author.cookie,author.id,1,18000);await check(peer.cookie,peer.id,2,117000)
 const moved=await api('/reports/'+personal.id,'GET',undefined,author.cookie);assert.equal(moved.result.count,0)
 await api('/reports','POST',{id:personal.id,revision:moved.revision,spec:{...moved.spec,name:'Edited after book transfer'}},author.cookie)
 await api('/accounts/'+ids[0],'DELETE',{confirmation:'Author account 0'})
 assert.equal((await request('/reports/'+personal.id,'GET',undefined,author.cookie)).status,404,'A transfer and definition edit cannot detach identity-filter custody from erasure')
 assert.equal((await request('/accounts','POST',{id:ids[0],name:'Author account 0',renewalDate:end,noticeDays:30,renewalEvidence:'Erased author replay',billing:null,support:null})).status,409)
 await check(peer.cookie,peer.id,1,75000)
 await assign(author,{commercial:'band'})
 assert.equal((await request('/reports/'+saved.id,'GET',undefined,author.cookie)).status,403)
 assert.equal((await request('/reports/'+saved.id+'/export.csv','GET',undefined,author.cookie)).status,403)
 inventory=await api('/reports','GET',undefined,author.cookie);assert.ok(!Object.hasOwn(inventory.catalog,'revenue.arrMinor'));assert.ok(!inventory.reports.some(r=>r.id===saved.id))
 const count=await api('/reports','POST',{spec:{...spec,name:'Noncommercial count',operation:'count',measure:'count',sharedRoles:[]}},author.cookie)
 const counted=await api('/reports/'+count.id,'GET',undefined,author.cookie);assert.deepEqual(counted.result.groups.map(g=>[g.count,g.value]),[[1,1]]);assert.ok(!JSON.stringify(counted).includes('18000'))
 const denied=await api('/reports')
 assert.equal((await request('/reports','POST',{spec},author.cookie)).status,400)
 assert.deepEqual(await api('/reports'),denied,'Unavailable commercial fields cannot be authored')
 await api('/roles/definitions','POST',{revision:(await api('/roles')).revision,id:role.id,name:'Scoped report author',permissions:{...permissions,reports:'none'},scope:{kind:'all'},commercial:'full'})
 const revokedBefore=await api('/reports')
 assert.equal((await api('/reports','GET',undefined,author.cookie)).canManage,false)
 assert.equal((await request('/reports/'+count.id,'GET',undefined,author.cookie)).status,403)
 assert.equal((await request('/reports','POST',{spec},author.cookie)).status,403)
 assert.equal((await request('/dashboards','POST',{presetId:'portfolio-health',segmentId:null},author.cookie)).status,403)
 assert.deepEqual(await api('/reports'),revokedBefore,'Revoked author requests leave all saved definitions unchanged')
 await api('/roles/assignments/'+peer.id,'DELETE',{revision:(await api('/roles')).revision})
 assert.equal((await request('/reports/'+saved.id,'GET',undefined,peer.cookie)).status,403)
 console.log('REPORT-002 explicitly assigned authors build and edit their own definitions; role viewers retain independent current books, field withdrawals and author revocations refuse unchanged writes and exports.')
}
