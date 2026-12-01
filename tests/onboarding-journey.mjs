import assert from 'node:assert/strict'
import {playFixture} from './play-fixture.mjs'

export async function onboardingJourney() {
 const initialClock = Date.UTC(2026,9,27,12)
 let clock = initialClock
 const {app, api, create, ownerId} = await playFixture({clock:()=>clock})
 try {
  const accountId = await create('onboarding-harbour')
  const otherId = await create('onboarding-other')
  const contact = (name, accountId) => api('/customer-people','POST',{
   kind:'contact',name,accountIds:[accountId],source:'Onboarding journey contact',
  })
  const champion = await contact('Harbour champion',accountId)
  const outsider = await contact('Other champion',otherId)
  const endpoint = account => '/accounts/'+account+'/onboarding'
  const page = '/app/accounts/'+accountId
  const internal = '/api/buoy'+endpoint(accountId)
  const request = (path, cookie = app.cookie, method = 'GET', body) => app.request(path,{cookie,method,body})
  const form = (path, fields, cookie = app.cookie, origin = app.origin) => app.dispatch(new Request(app.origin+path,{
   method:'POST',headers:{origin,cookie},body:new URLSearchParams(fields),
  }))
  const expectStatus = async (response, status) => {
   const result = await response
   assert.equal(result.status,status,await result.clone().text())
   return result
  }
  const html = async (path,cookie) => (await expectStatus(request(path,cookie),200)).text()
  const projects = async () => (await api(endpoint(accountId))).projects
  const current = async () => (await projects())[0]
  const dueDates = project => project.tasks.map(task => task.dueOn)
  const projectInput = {
   templateId:'implementation',name:'Harbour workspace launch',targetOn:'2026-11-10',
   staffOwnerId:ownerId,customerOwnerId:champion.id,
  }

  assert.equal((await request(internal,null)).status,401)
  assert.equal((await request(internal,null,'POST',projectInput)).status,401)
  const entry = await html(page)
  assert.match(entry,/href="#onboarding">Onboarding projects/)
  assert.match(entry,/Start from a template/)
  assert.match(entry,/New customer implementation/)
  assert.match(entry,/Harbour champion/)
  assert.doesNotMatch(entry,/Other champion/)
  const operationKey = entry.match(/name="operationKey" value="([^"]+)"/)[1]
  const start = {action:'onboarding-start',operationKey,...projectInput}
  await expectStatus(request(internal,app.cookie,'POST',{operationKey,...projectInput,customerOwnerId:outsider.id}),400)
  await expectStatus(form(page,start),303)
  await expectStatus(form(page,start),409)
  assert.equal((await projects()).length,1,'A repeated form cannot start another project')

  const initial = await current()
  assert.equal(initial.targetOn,'2026-11-10')
  assert.equal(initial.staffOwnerId,ownerId)
  assert.equal(initial.customerOwnerId,champion.id)
  assert.equal(initial.status,'on-track')
  assert.equal(initial.percentComplete,0)
  assert.deepEqual(dueDates(initial),['2026-10-27','2026-10-30','2026-11-03'])
  assert.deepEqual(initial.tasks.map(task=>task.dependsOn),[[],['prepare'],['configure']])
  const otherProject = await api(endpoint(otherId),'POST',{
   ...projectInput,operationKey,templateId:'rollout',name:'Other private rollout',customerOwnerId:outsider.id,
  })
  const other = (await api(endpoint(otherId))).projects[0]
  assert.deepEqual(dueDates(other),['2026-10-31','2026-11-03','2026-11-05','2026-11-08'],'Use the latest of both prerequisites')
  const staffAction = project => ({action:'onboarding-reschedule',projectId:project.id,revision:project.revision,taskId:'prepare'})
  await expectStatus(form(page,{...staffAction(other),dueOn:'2026-10-21'}),404)
  await expectStatus(form(page,{...staffAction(initial),taskId:'configure',dueOn:'2026-10-28'}),400)

  await expectStatus(form(page,{...staffAction(initial),dueOn:'2026-10-24'}),303)
  await api('/settings/tasks','PUT',{remindDaysBefore:1,escalateAfterDays:1,timeZone:'America/Los_Angeles'})
  clock = Date.UTC(2026,9,28,2)
  assert.deepEqual((await current()).overdueCustomerTasks,[],'Work due today stays open through local midnight')
  clock = Date.UTC(2026,9,28,7)
  assert.deepEqual((await current()).overdueCustomerTasks,['Confirm workspace setup'],'Local midnight makes customer work overdue')
  clock = initialClock
  await expectStatus(form(page,{...staffAction(await current()),dueOn:'2026-11-11'}),303)
  const slipped = await current()
  assert.deepEqual(dueDates(slipped),['2026-11-11','2026-11-14','2026-11-18'])
  assert.equal(slipped.status,'at-risk')
  assert.equal(slipped.beyondTarget,true)
  await expectStatus(form(page,{...staffAction(initial),dueOn:'2026-10-21'}),409)
  await expectStatus(form(page,{...staffAction(slipped),dueOn:'2026-10-21'}),303)
  const overdue = await current()
  assert.deepEqual(dueDates(overdue),['2026-10-21','2026-10-24','2026-10-28'])
  assert.equal(overdue.beyondTarget,false)
  assert.deepEqual(overdue.overdueCustomerTasks,['Confirm workspace setup'])
  assert.equal(overdue.status,'at-risk')
  const atRiskPage = await html(page)
  assert.match(atRiskPage,/Go-live at risk/)
  assert.match(atRiskPage,/Overdue customer task: Confirm workspace setup/)
  assert.match(atRiskPage,/Depends on Prepare the workspace/)
  assert.doesNotMatch(atRiskPage,/Other private rollout/)

  const email = 'harbour-onboarding@example.test'
  const share = {action:'onboarding-share',projectId:initial.id,revision:overdue.revision,email,days:30}
  const invite = (onPage, project, displayName, email) => form(onPage,{
   action:'onboarding-invite',projectId:project.id,revision:project.revision,displayName,email,
  })
  await expectStatus(invite(page,other,'Other champion',email),409)
  await expectStatus(invite(page,overdue,'Harbour champion',email),303)
  await expectStatus(form(page,share),409)
  const customer = await app.signIn(email)
  await expectStatus(form(page,share),303)
  const grant = (await current()).grant
  const portalPage = '/portal/onboarding/'+grant.id
  const portalApi = '/api/buoy'+portalPage
  assert.match(await html('/portal',customer),new RegExp(portalPage))
  assert.match(await html(portalPage,customer),/Waiting for a prerequisite/)
  const snapshot = async () => (await expectStatus(request(portalApi,customer),200)).json()
  const waiting = await snapshot()
  assert.deepEqual(waiting.tasks.map(task=>[task.id,task.dueOn,task.blocked,task.overdue]),[['configure','2026-10-24',true,true]])
  await expectStatus(request(portalApi+'/complete',customer,'POST',{revision:waiting.revision,taskId:'configure'}),409)

  const otherEmail = 'other-onboarding@example.test'
  await expectStatus(invite('/app/accounts/'+otherId,other,'Other champion',otherEmail),303)
  const otherCustomer = await app.signIn(otherEmail)
  await expectStatus(form(page,{...share,revision:(await current()).revision,email:otherEmail}),409)
  assert.equal((await current()).grant.id,grant.id,'A mismatched recipient leaves the correct grant live')
  const otherShare = await api(endpoint(otherId)+'/'+otherProject.id+'/action','POST',{
   action:'share',revision:other.revision,email:otherEmail,days:30,
  })
  await expectStatus(request('/api/buoy'+otherShare.path,customer),403)
  await expectStatus(request(portalApi,otherCustomer),403)
  await expectStatus(request(portalApi+'/complete',otherCustomer,'POST',{revision:waiting.revision,taskId:'configure'}),403)
  await expectStatus(request(internal,customer),403)
  await expectStatus(request(internal+'/'+initial.id+'/action',customer,'POST',{action:'complete',revision:waiting.revision,taskId:'prepare'}),403)
  await expectStatus(request(portalApi,null),401)
  await expectStatus(request(portalApi+'/complete',null,'POST',{revision:waiting.revision,taskId:'configure'}),401)
  assert.doesNotMatch(await html('/portal',customer),/Other private rollout/)
  assert.doesNotMatch(await html(portalPage,customer),/Prepare the workspace|Run the go-live review|Other private rollout/)
  assert.doesNotMatch(JSON.stringify(waiting),/staffOwnerId|customerOwnerId|dependsOn|accountId|health/)

  const completeInternal = async taskId => {
   const project = await current()
   await expectStatus(form(page,{action:'onboarding-complete',projectId:project.id,revision:project.revision,taskId}),303)
  }
  await expectStatus(form(page,{action:'onboarding-complete',projectId:initial.id,revision:waiting.revision,taskId:'configure'}),403)
  await completeInternal('prepare')
  assert.equal((await current()).percentComplete,33)
  assert.match(await html(portalPage,customer),/Complete onboarding task/)
  const ready = await snapshot()
  await expectStatus(form(portalPage,{revision:waiting.revision,taskId:'configure'},customer),409)
  await expectStatus(form(portalPage,{revision:ready.revision,taskId:'prepare'},customer),403)
  await expectStatus(form(portalPage,{revision:ready.revision,taskId:'configure'},customer,'https://outside.invalid'),403)
  await expectStatus(form(portalPage,{revision:ready.revision,taskId:'configure'},customer),303)
  await expectStatus(form(portalPage,{revision:ready.revision,taskId:'configure'},customer),409)

  const updated = await current()
  assert.equal(updated.completed,2)
  assert.equal(updated.percentComplete,67)
  assert.deepEqual(updated.overdueCustomerTasks,[])
  assert.equal(updated.status,'on-track')
  assert.match(await html(page),/On track<\/strong> · 67% complete/)
  assert.match(await html(portalPage,customer),/Completed/)
  const activity = await api('/accounts/'+accountId+'/activity?kind=onboarding-task-completed')
  assert.deepEqual(activity.records.map(record=>[record.title,record.source]),[
   ['Prepare the workspace','native'],['Confirm workspace setup','customer-portal'],
  ])
  assert.ok(activity.records.every(record=>record.href===page+'#onboarding'))
  await completeInternal('review')
  assert.equal((await current()).status,'complete')
  assert.match(await html(page),/100% complete/)

  const person = (await api('/customer-people')).records.find(person=>person.id===champion.id)
  await api('/customer-people/'+person.id,'PUT',{
   kind:'contact',name:person.name,revision:person.revision,accountIds:[otherId],source:'Onboarding journey membership change',
  })
  await expectStatus(request(portalApi,customer),403)
  assert.equal((await current()).customerOwnerId,null)
  assert.doesNotMatch(await html('/portal',customer),/Harbour workspace launch/)

  const otherPerson = (await api('/customer-people')).records.find(person=>person.id===outsider.id)
  const adminEmail = 'onboarding-admin@example.test'
  await expectStatus(request('/auth/invite',app.cookie,'POST',{
   role:'admin',email:adminEmail,displayName:'Onboarding administrator',
  }),202)
  await app.signIn(adminEmail)
  const operators = await (await expectStatus(request('/auth/operators'),200)).json()
  const admin = operators.find(operator=>operator.email===adminEmail)
  const otherBefore = (await api(endpoint(otherId))).projects[0]
  await api(endpoint(otherId)+'/'+otherProject.id+'/action','POST',{
   action:'assign-staff',revision:otherBefore.revision,staffOwnerId:admin.id,
  })
  const reassigned = (await api(endpoint(otherId))).projects[0]
  assert.equal(reassigned.staffOwnerId,admin.id)
  assert.deepEqual(reassigned.tasks,otherBefore.tasks)
  const privacy = '/customer-people/'+outsider.id+'/privacy'
  const verified = {
   revision:otherPerson.revision,confirmation:otherPerson.name,
   request:{verificationMethod:'verified-offline',receivedDate:'2026-10-27',requesterReference:crypto.randomUUID()},
  }
  const exported = await api(privacy+'/export','POST',verified)
  assert.equal(exported.records.onboardingProjects[0].id,otherProject.id)
  assert.equal(exported.records.onboardingGrants[0].id,otherShare.id)
  assert.equal(exported.records.onboardingRecipients[0].email,otherEmail)
  const beforeErase = (await api(endpoint(otherId))).projects[0]
  await api(endpoint(otherId)+'/'+otherProject.id+'/action','POST',{
   action:'revoke',revision:beforeErase.revision,grantId:otherShare.id,
  })
  await expectStatus(request('/api/buoy'+otherShare.path,otherCustomer),403)
  const {fingerprint} = await api(privacy+'/preview','POST',{revision:verified.revision})
  const {receipt} = await api(privacy+'/erase','POST',{...verified,fingerprint})
  assert.equal(receipt.counts.onboardingProjects,1)
  assert.equal(receipt.counts.onboardingGrants,1)
  assert.equal(receipt.counts.onboardingRecipients,1)
  assert.deepEqual((await api(endpoint(otherId))).projects,[])
  await expectStatus(request('/api/buoy'+otherShare.path,otherCustomer),403)
  await expectStatus(request('/api/buoy'+endpoint(otherId),otherCustomer),403)
 } finally {
  await app.close()
 }
}
