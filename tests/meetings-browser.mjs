import assert from 'node:assert/strict'
import {join} from 'node:path'
import {scan,submit} from './a11y-checks.mjs'
import {startWorker} from './worker.mjs'

export async function meetingsBrowser(browser,evidence){
 const utcDate=new Date().toISOString().slice(0,10),midnight=Date.parse(utcDate),hour=3600000
 let instant=midnight+3.5*hour
 const at=offset=>new Date(midnight+offset*hour).toISOString().slice(0,16)
 const app=await startWorker({clock:()=>instant})
 const api=async(path,method='GET',body,cookie=app.cookie)=>{
  const response=await app.request('/api/buoy'+path,{method,body,cookie})
  assert.ok(response.ok,await response.clone().text())
  return response.json()
 }
 const contextFor=async(cookie,width)=>{
  const context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true,
   extraHTTPHeaders:{'x-buoy-test-time':String(instant)}})
  await context.addCookies(cookie.split('; ').map(pair=>{
   const [name,...value]=pair.split('=')
   return {name,value:value.join('='),url:app.origin}
  }))
  return context
 }
 try{
  const [csm,peer,manager]=await Promise.all(['assigned','unrelated','manager'].map(async name=>{
   const email='meeting-'+name+'@example.test'
   const invite=await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email,displayName:'Meetings '+name,role:'member'}})
   assert.ok(invite.ok)
   const cookie=await app.signIn(email)
   return {cookie,id:(await api('/state','GET',undefined,cookie)).operator.id}
  }))
  await api('/people/'+csm.id+'/manager','PUT',{managerId:manager.id})
  await api('/team/settings','PUT',{teams:[{id:'meetings-team',name:'Customer success',pod:'',personIds:[manager.id,csm.id]}],capacities:[],rules:[],territories:[]})
  await api('/settings/tasks','PUT',{remindDaysBefore:1,escalateAfterDays:1,timeZone:'Pacific/Honolulu'})
  const accountId='synthetic-buoy-8201',otherId='synthetic-buoy-8202'
  const renewalEvidence='Confirmed by signed renewal terms'
  for(const [id,name,ownerId] of [[accountId,'Meeting customer',csm.id],[otherId,'Another customer',peer.id]]){
   await api('/accounts','POST',{id,name,renewalDate:at(24*30).slice(0,10),noticeDays:14,renewalEvidence,
    billing:{observedAt:at(-24).slice(0,10),reference:'Reviewed invoice',currency:'USD',totalMinor:100,creditsMinor:0,allocatedMinor:100,dueDate:utcDate},
    support:{observedAt:at(-24).slice(0,10),reference:'Reviewed support',openTickets:1,urgentTickets:1}})
   await api('/accounts/'+id+'/owner','PUT',{ownerId})
  }
  const contact=await api('/customer-people','POST',{kind:'contact',name:'Sam Customer',accountIds:[accountId],source:'Reviewed contact'})
  const otherContact=await api('/customer-people','POST',{kind:'contact',name:'Other contact',accountIds:[otherId],source:'Reviewed contact'})
  const account='/accounts/'+accountId,meetingPath=account+'/meetings'
  const task=await api('/proposals','POST',{accountId,kind:'playbook',payload:{title:'Review new onboarding evidence',dueDate:at(5).slice(0,10),ownerId:csm.id}})
  await api('/proposals/'+task.id+'/approve','POST',{})
  const invalid={title:'Cross-account contact',contactId:otherContact.id,status:'scheduled',startsAt:at(5)+'Z',operationKey:'foreign-contact'}
  assert.equal((await app.request('/api/buoy'+meetingPath,{method:'POST',body:invalid,cookie:csm.cookie})).status,400)
  assert.equal((await app.request('/api/buoy'+meetingPath)).status,401)

  const url=app.origin+'/app'+account,home=app.origin+'/app/workspace'
  const context=await contextFor(csm.cookie,1440)
  try{
   const page=await context.newPage()
   const saveMeeting=async(title,startsAt,status,notes='')=>{
    assert.equal((await page.goto(url)).status(),200)
    await page.locator('#meeting-create-panel summary').click()
    const form=page.locator('#meeting-create')
    await form.getByLabel('Meeting action').selectOption(status)
    await form.getByLabel('Meeting title').fill(title)
    await form.getByLabel('Customer contact').selectOption(contact.id)
    await form.getByLabel('Meeting start (UTC)').fill(startsAt)
    await form.getByLabel('Meeting notes (optional)').fill(notes)
    const operationKey=await form.locator('[name=operationKey]').inputValue()
    await submit(page,form.getByRole('button',{name:'Save meeting'}))
    assert.equal(await page.locator('[role=alert]').count(),0,await page.locator('#work').innerText())
    assert.match(await page.locator('#meeting-brief').innerText(),new RegExp(title))
    return {id:new URL(page.url()).searchParams.get('meeting'),operationKey}
   }
   const past=await saveMeeting('Previous customer check-in',at(-44),'logged','Reviewed onboarding blockers.')
   const replay=await api(meetingPath,'POST',{contactId:contact.id,title:'Previous customer check-in',startsAt:at(-44)+'Z',status:'logged',notes:'Reviewed onboarding blockers.',operationKey:past.operationKey},csm.cookie)
   assert.deepEqual(replay,{id:past.id,replayed:true})
   const today=await saveMeeting('Today customer planning',at(5),'scheduled')
   await saveMeeting('Tomorrow customer planning',at(16),'scheduled')
   assert.equal((await app.request('/api/buoy'+meetingPath+'/'+today.id,{method:'PUT',body:{notes:'Too early'},cookie:csm.cookie})).status,400)
   assert.equal((await app.request('/api/buoy'+meetingPath,{method:'POST',body:invalid,cookie:csm.cookie,headers:{origin:'https://foreign.invalid'}})).status,403)
   assert.equal((await app.request('/api/buoy/accounts/'+otherId+'/meetings?meeting='+today.id,{cookie:peer.cookie})).status,404)

   await page.goto(url+'?activityKind=meeting&activityPerson='+contact.id+'#record-activity')
   const activity=page.locator('#record-activity')
   assert.equal(await activity.locator('li.record').count(),1)
   const timeline=activity.getByRole('link',{name:'Previous customer check-in'})
   assert.equal(await timeline.getAttribute('href'),'/app'+account+'?meeting='+past.id+'#meeting-brief')
   await timeline.click()
   assert.match(await page.locator('#meeting-brief').innerText(),/Reviewed onboarding blockers/)

   for(const width of [1440,390]){
    await page.setViewportSize({width,height:1000})
    assert.equal((await page.goto(home)).status(),200)
    const homePanel=page.locator('#csm-home')
    assert.match(await homePanel.innerText(),/Today customer planning/)
    assert.match(await homePanel.innerText(),/Sam Customer/)
    assert.doesNotMatch(await homePanel.innerText(),/Previous customer check-in|Tomorrow customer planning/)
    await scan(page,'MEET-001 today on CSM home '+width)
    await homePanel.getByRole('link',{name:'Open prep brief for Today customer planning'}).click()
    const brief=page.locator('#meeting-brief')
    assert.match(await brief.innerText(),/Today customer planning/)
    assert.match(await brief.innerText(),/Review new onboarding evidence/)
    assert.match(await brief.innerText(),/Confirmed by signed renewal terms/)
    await scan(page,'MEET-001 source-linked meeting brief '+width)
    await brief.screenshot({path:join(evidence,'meeting-prep-'+width+'.png')})
    for(const [label,anchor] of [['Current health','health'],['Open tasks','tasks'],['Renewal evidence','evidence']]){
     assert.equal(await brief.getByRole('link',{name:label}).getAttribute('href'),'/app'+account+'#'+anchor)
     await brief.getByRole('link',{name:label}).click()
     assert.equal(new URL(page.url()).hash,'#'+anchor)
     assert.equal(await page.locator('#'+anchor).count(),1)
     await page.goBack()
    }
   }

   const managed=await api('/workspace/home?person='+csm.id,'GET',undefined,manager.cookie)
   assert.deepEqual(managed.meetings.records.map(meeting=>meeting.id),[today.id])
   assert.equal((await api(meetingPath+'?meeting='+today.id,'GET',undefined,manager.cookie)).selected.id,today.id)
   assert.equal((await app.request('/api/buoy'+meetingPath,{method:'POST',body:{...invalid,contactId:contact.id},cookie:manager.cookie})).status,403)

   const outsider=await contextFor(peer.cookie,390)
   try{
    const otherPage=await outsider.newPage()
    assert.equal((await otherPage.goto(home+'?person='+csm.id)).status(),403)
    assert.doesNotMatch(await otherPage.locator('#work').innerText(),/Today customer planning/)
    assert.equal((await otherPage.goto(url+'?meeting='+today.id+'#meeting-brief')).status(),403)
    const denied=await otherPage.locator('#meeting-brief').innerText()
    assert.match(denied,/outside your assigned book/)
    assert.doesNotMatch(denied,/Today customer planning|Sam Customer/)
   }finally{await outsider.close()}
   assert.equal((await app.request('/api/buoy'+meetingPath+'?meeting='+today.id,{cookie:peer.cookie})).status,403)
   assert.equal((await app.request('/api/buoy'+meetingPath,{method:'POST',body:{...invalid,contactId:contact.id},cookie:peer.cookie})).status,403)
   assert.deepEqual((await api(account+'/activity?kind=meeting','GET',undefined,peer.cookie)).records,[])

   instant=midnight+6*hour
   await context.setExtraHTTPHeaders({'x-buoy-test-time':String(instant)})
   assert.equal(new URL(page.url()).searchParams.get('meeting'),today.id)
   assert.equal((await page.reload()).status(),200)
   await page.locator('#meeting-log').getByLabel('Meeting notes (optional)').fill('Confirmed follow-up and dates.')
   await submit(page,page.locator('#meeting-log').getByRole('button',{name:'Log meeting',exact:true}))
   assert.match(await page.locator('#meeting-brief').innerText(),/Confirmed follow-up and dates/)
   const logged=(await api(account+'/activity?kind=meeting','GET',undefined,csm.cookie)).records
   assert.deepEqual(logged.map(row=>row.id),['meeting:'+today.id,'meeting:'+past.id])
   await api(meetingPath+'/'+today.id,'PUT',{},csm.cookie)
   assert.equal((await api(meetingPath+'?meeting='+today.id,'GET',undefined,csm.cookie)).selected.notes,'Confirmed follow-up and dates.')

   const assign=async(person,roleId,commercial='full')=>api('/roles/assignments','PUT',{
    revision:(await api('/roles')).revision,personId:person.id,roleId,commercial,
   })
   await assign(csm,'csm')
   await assign(manager,'cs-manager')
   await assign(peer,'csm')
   const scoped=await saveMeeting('Scoped CSM customer planning',at(8),'scheduled')
   const second=await api(meetingPath,'POST',{title:'Independent customer check-in',contactId:contact.id,
    startsAt:at(8.5)+'Z',status:'scheduled',notes:'Separate agenda',operationKey:'independent-check-in'},csm.cookie)
   const lateTask=await api('/proposals','POST',{accountId,kind:'playbook',payload:{title:'Check newly submitted customer evidence',dueDate:utcDate,ownerId:csm.id}})
   await api('/proposals/'+lateTask.id+'/approve','POST',{})
   assert.equal((await page.goto(home)).status(),200)
   const scopedHome=page.locator('#workspace-meetings')
   assert.doesNotMatch(await scopedHome.innerText(),/Tomorrow customer planning/)
   await scopedHome.getByRole('link',{name:'Open prep brief for Scoped CSM customer planning'}).click()
   const scopedBrief=page.locator('#meeting-brief')
   assert.match(await scopedBrief.innerText(),/Review new onboarding evidence/)
   assert.match(await scopedBrief.innerText(),/Check newly submitted customer evidence/)
   assert.match(await scopedBrief.innerText(),/Confirmed by signed renewal terms/)
   for(const [label,anchor] of [['Current health','scoped-account'],['Open tasks','tasks'],['Renewal evidence','evidence']]){
    await scopedBrief.getByRole('link',{name:label}).click()
    assert.equal(new URL(page.url()).hash,'#'+anchor)
    assert.ok(await page.locator('#'+anchor).isVisible())
    await page.goBack()
   }
   await scan(page,'MEET-001 assigned CSM profile at 390 px')
   const managedScopedHome=await api('/workspace/home?person='+csm.id,'GET',undefined,manager.cookie)
   assert.deepEqual(managedScopedHome.meetings.records,(await api('/workspace/home','GET',undefined,csm.cookie)).meetings.records)
   assert.equal((await api(meetingPath+'?meeting='+scoped.id,'GET',undefined,manager.cookie)).selected.id,scoped.id)
   assert.equal((await app.request('/api/buoy'+meetingPath+'/'+scoped.id,{method:'PUT',body:{},cookie:manager.cookie})).status,403)
   assert.equal((await app.request('/api/buoy'+meetingPath+'?meeting='+scoped.id,{cookie:peer.cookie})).status,403)
   assert.equal((await app.request('/api/buoy'+account+'/activity',{cookie:csm.cookie})).status,403)
   assert.equal((await app.request('/api/buoy'+account+'/activity?kind=meeting',{cookie:peer.cookie})).status,403)
   await assign(manager,'cs-manager','band')
   assert.equal((await api('/workspace/home?person='+csm.id,'GET',undefined,manager.cookie)).meetings.status,'unavailable')
   assert.equal((await app.request('/api/buoy'+meetingPath+'?meeting='+scoped.id,{cookie:manager.cookie})).status,403)

   instant=midnight+9*hour
   await context.setExtraHTTPHeaders({'x-buoy-test-time':String(instant)})
   await page.goto(url+'?meeting='+scoped.id+'#meeting-brief')
   assert.equal((await page.reload()).status(),200)
   const logNotes=page.locator('#meeting-log').getByLabel('Meeting notes (optional)')
   await logNotes.fill('Draft notes for the scoped CSM meeting.')
   await page.goto(url+'?meeting='+second.id+'#meeting-brief')
   assert.equal(await logNotes.inputValue(),'Separate agenda','An unsent draft stays with its own meeting')
   await page.goto(url+'?meeting='+scoped.id+'#meeting-brief')
   assert.equal(await logNotes.inputValue(),'Draft notes for the scoped CSM meeting.')
   await submit(page,page.locator('#meeting-log').getByRole('button',{name:'Log meeting',exact:true}))
   assert.match(await page.locator('#meeting-brief').innerText(),/Draft notes for the scoped CSM meeting/)
   await page.locator('#record-activity').getByRole('link',{name:'Scoped CSM customer planning'}).click()
   assert.equal(new URL(page.url()).searchParams.get('meeting'),scoped.id)
   assert.deepEqual((await api(account+'/activity?kind=meeting','GET',undefined,csm.cookie)).records.map(row=>row.id),
    ['meeting:'+scoped.id,'meeting:'+today.id,'meeting:'+past.id])

   const person=(await api('/customer-people')).records.find(person=>person.id===contact.id)
   await api('/customer-people/'+contact.id,'PUT',{kind:person.kind,name:'New account contact name',revision:person.revision,accountIds:[otherId],source:'Reviewed new affiliation'})
   const historical=(await api(meetingPath+'?meeting='+today.id,'GET',undefined,csm.cookie)).selected
   assert.equal(historical.contactName,'Former account contact')
   const homeAfterMove=await api('/workspace/home','GET',undefined,csm.cookie)
   assert.equal(homeAfterMove.meetings.records.find(meeting=>meeting.id===today.id).contactName,'Former account contact')
   const moved=(await api('/customer-people')).records.find(person=>person.id===contact.id)
   await api('/customer-people/'+contact.id+'/privacy/hold','POST',{revision:moved.revision,confirmation:moved.name,operation:'set',reason:'legal-obligation'})
   assert.equal((await app.request('/api/buoy'+account,{method:'DELETE',cookie:app.cookie,body:{confirmation:'Meeting customer'}})).status,409)
   assert.equal((await api(meetingPath+'?meeting='+today.id,'GET',undefined,csm.cookie)).selected.id,today.id)
  }finally{await context.close()}
  console.log('MEET-001 schedule, log, today in installation time, live brief links, manager reads and unrelated CSM denial passed.')
 }finally{await app.close()}
}
