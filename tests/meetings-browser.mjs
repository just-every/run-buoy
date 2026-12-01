import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {scan,submit} from './a11y-checks.mjs'
import {startWorker} from './worker.mjs'

export async function meetingsBrowser(browser,evidence){
 const app=await startWorker()
 const request=(path,{cookie=app.cookie,method='GET',body,headers}={})=>app.request('/api/buoy'+path,{cookie,method,body,headers})
 const api=async(path,options)=>{
  const response=await request(path,options)
  assert.ok(response.ok,await response.clone().text())
  return response.json()
 }
 const post=(path,body,cookie)=>api(path,{method:'POST',body,cookie})
 const accountId='synthetic-buoy-925',otherId='synthetic-buoy-926',account='/accounts/'+accountId
 const meetingApi=account+'/meetings',accountPage='/app'+account
 const scheduledTitle='Customer adoption & renewal check-in',pastTitle='Customer rollout handoff'
 const contexts=[]
 async function staff(name){
  const email=name+'@example.test'
  const invite=await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email,displayName:name,role:'member'}})
  assert.equal(invite.status,202)
  const cookie=await app.signIn(email)
  return {cookie,id:(await api('/state',{cookie})).operator.id}
 }
 async function pageFor(person,width=1440){
  const context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true})
  contexts.push(context)
  await context.addCookies(person.cookie.split('; ').map(pair=>{const [name,...rest]=pair.split('=');return {name,value:rest.join('='),url:app.origin}}))
  return context.newPage()
 }
 try{
  const csm=await staff('meeting-csm'),other=await staff('meeting-peer'),manager=await staff('meeting-manager')
  await api('/people/'+csm.id+'/manager',{method:'PUT',body:{managerId:manager.id}})
  await api('/team/settings',{method:'PUT',body:{teams:[{id:'meeting-team',name:'Customer success',pod:'',personIds:[csm.id,manager.id]}],capacities:[],rules:[],territories:[]}})

  const minute=instant=>instant.toISOString().slice(0,16)
  const now=new Date(),upcoming=new Date(+now+30*60_000),yesterday=new Date(+now-24*60*60_000)
  const localDate=(instant,timeZone)=>new Intl.DateTimeFormat('en-CA',{dateStyle:'short',timeZone}).format(instant)
  const zone=['Pacific/Kiritimati','Etc/GMT+12'].find(zone=>localDate(now,zone)===localDate(upcoming,zone)&&localDate(upcoming,zone)!==localDate(upcoming,'UTC'))
  assert.ok(zone,'The meeting is today locally on a different UTC date')
  await api('/settings/tasks',{method:'PUT',body:{remindDaysBefore:1,escalateAfterDays:1,timeZone:zone}})
  const utcToday=now.toISOString().slice(0,10),renewalDate=new Date(+now+30*86400000).toISOString().slice(0,10)
  for(const [id,owner] of [[accountId,csm],[otherId,other]]){
   await post('/accounts',{id,name:'Meeting customer '+id,renewalDate,noticeDays:30,renewalEvidence:'Signed renewal notice terms',
    billing:{observedAt:utcToday,reference:'Customer billing register',currency:'USD',totalMinor:100,creditsMinor:0,allocatedMinor:100,dueDate:utcToday},
    support:{observedAt:utcToday,reference:'Customer support register',openTickets:1,urgentTickets:1}})
   await api('/accounts/'+id+'/owner',{method:'PUT',body:{ownerId:owner.id}})
  }
  const contact=await post('/customer-people',{kind:'contact',name:'Sam Customer',accountIds:[accountId],source:'Customer directory'})
  const peerContact=await post('/customer-people',{kind:'contact',name:'Other account contact',accountIds:[otherId],source:'Customer directory'})
  const task=await post('/proposals',{accountId,kind:'playbook',payload:{title:'Confirm the adoption milestones',dueDate:utcToday,ownerId:csm.id}})
  await post('/proposals/'+task.id+'/approve',{})

  const page=await pageFor(csm)
  const goto=path=>page.goto(app.origin+path,{waitUntil:'networkidle'})
  async function create(title,start,status){
   await goto(accountPage+'#customer-meetings')
   const form=page.locator('#meeting-create')
   await form.getByLabel('Meeting title').fill(title)
   await form.getByLabel('Account contact').selectOption(contact.id)
   await form.getByLabel('Meeting start (UTC)',{exact:true}).fill(minute(start))
   await form.getByLabel('Meeting status').selectOption(status)
   const operationKey=await form.locator('[name=operationKey]').inputValue()
   await submit(page,form.getByRole('button',{name:'Save customer meeting'}))
   assert.equal(await page.locator('#meeting-brief h3').innerText(),title)
   return operationKey
  }

  const past=await create(pastTitle,yesterday,'logged')
  const scheduled=await create(scheduledTitle,upcoming,'scheduled')
  const schedule={operationKey:scheduled,title:scheduledTitle,contactId:contact.id,startsAt:minute(upcoming)+'Z',status:'scheduled'}
  assert.equal((await post(meetingApi,schedule,csm.cookie)).id,scheduled,'A form replay preserves the meeting ID')
  assert.equal((await request(meetingApi,{method:'POST',body:{...schedule,title:'Changed on replay'},cookie:csm.cookie})).status,409)
  assert.equal((await request(meetingApi,{method:'POST',body:{...schedule,operationKey:randomUUID(),contactId:peerContact.id},cookie:csm.cookie})).status,409)
  assert.equal((await request(meetingApi,{method:'POST',body:{...schedule,operationKey:randomUUID(),startsAt:'2026-02-30T10:30Z'},cookie:csm.cookie})).status,400)
  assert.equal((await request(meetingApi+'/'+scheduled+'/log',{method:'POST',body:{},cookie:csm.cookie})).status,400)
  const held=await create('Previously scheduled customer call',yesterday,'scheduled')
  await submit(page,page.getByRole('button',{name:'Mark meeting as logged'}))
  assert.equal(await page.locator('#meeting-brief').getByText('Logged',{exact:true}).count(),1)
  assert.equal((await post(meetingApi+'/'+held+'/log',{},csm.cookie)).id,held)
  await post(meetingApi,{...schedule,operationKey:randomUUID(),title:'Tomorrow’s customer meeting',startsAt:minute(new Date(+upcoming+86400000))+'Z'},csm.cookie)

  await goto(accountPage+'?activityKind=customer-meeting#record-activity')
  const timeline=page.locator('#record-activity')
  assert.deepEqual((await timeline.locator('li h3').allTextContents()).sort(),[pastTitle,'Previously scheduled customer call'].sort())
  const entry=timeline.getByRole('link',{name:pastTitle,exact:true})
  assert.equal(await entry.getAttribute('href'),accountPage+'?meeting='+past+'#meeting-brief')
  await entry.click()
  assert.equal(await page.locator('#meeting-brief h3').innerText(),pastTitle)
  const identified=await api(account+'/activity?kind=customer-meeting&personId='+contact.id,{cookie:csm.cookie})
  assert.equal(identified.records.find(row=>row.title===pastTitle).occurredAt,new Date(minute(yesterday)+'Z').toISOString())

  const self=await api('/workspace/home',{cookie:csm.cookie})
  assert.deepEqual(self.meetings.records.map(row=>row.id),[scheduled])
  const inspected=await api('/workspace/home?person='+csm.id,{cookie:manager.cookie})
  assert.deepEqual(inspected.meetings,self.meetings)
  assert.equal((await request(meetingApi+'/'+held+'/log',{method:'POST',body:{},cookie:manager.cookie})).status,403)
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:1000})
   await goto('/app/workspace')
   assert.equal(await page.locator('#csm-home').getByRole('heading',{name:scheduledTitle,exact:true}).count(),1)
   const brief=page.locator('#csm-home details').filter({hasText:'Open prep brief'})
   assert.equal(await brief.count(),1)
   await brief.locator('summary').click()
   for(const [label,anchor,sourceText] of [['Current health','health','At risk'],['Open tasks','tasks','Confirm the adoption milestones'],['Renewal evidence','evidence','Signed renewal notice terms']]){
    const link=brief.getByRole('link',{name:label,exact:true})
    assert.equal(await link.getAttribute('href'),accountPage+'#'+anchor)
    const linked=await page.context().newPage()
    try{
     const response=await linked.goto(new URL(await link.getAttribute('href'),app.origin).href)
     assert.equal(response.status(),200)
     assert.ok((await linked.locator('#'+anchor).innerText()).includes(sourceText),label)
    }finally{await linked.close()}
   }
   await scan(page,'MEET-001 CSM home and prep brief '+width)
   await page.screenshot({path:join(evidence,'customer-meeting-prep-'+width+'.png'),fullPage:true})
  }

  const peer=await pageFor(other)
  assert.equal((await peer.goto(app.origin+'/app/workspace?person='+csm.id)).status(),403)
  assert.match(await peer.locator('#work').innerText(),/Workspace unavailable/)
  assert.equal((await peer.goto(app.origin+accountPage+'?meeting='+scheduled+'#meeting-brief')).status(),403)
  assert.match(await peer.locator('#meeting-brief').innerText(),/outside your current book/)
  assert.equal((await peer.getByText(scheduledTitle,{exact:true}).count()),0)
  assert.deepEqual((await api(account+'/activity?kind=customer-meeting',{cookie:other.cookie})).records,[])
  assert.deepEqual((await api('/search?q='+encodeURIComponent(pastTitle),{cookie:other.cookie})).results,[])
  assert.equal((await api('/search?q='+encodeURIComponent(pastTitle),{cookie:csm.cookie})).results[0].kind,'activity')
  assert.equal((await request(meetingApi,{method:'POST',body:schedule,cookie:other.cookie})).status,403)
  assert.equal((await request(meetingApi,{cookie:null})).status,401)
  assert.equal((await request(meetingApi,{method:'POST',body:schedule,cookie:csm.cookie,headers:{origin:'https://foreign.invalid'}})).status,403)

  const person=(await api('/customer-people')).records.find(row=>row.id===contact.id)
  const privacy=await post('/customer-people/'+contact.id+'/privacy/preview',{revision:person.revision,emails:[]})
  assert.equal(privacy.counts.customerMeetings,4)
  console.log('MEET-001 browser scheduling, past logging, live prep sources, local-day home, manager parity, privacy inventory and peer denial passed.')
 }finally{
  for(const context of contexts)await context.close()
  await app.close()
 }
}
