import assert from 'node:assert/strict'
import {planFixture} from './plan-fixture.mjs'

export async function onboardingFollowThroughJourney(){
 let instant=Date.parse('2026-11-10T09:00:00Z')
 const f=await planFixture({clock:()=>instant}),{app,api,accountId,other}=f
 try{
  const csm=await f.invited('onboarding-csm@example.test','Onboarding CSM')
  const teammate=await f.invited('onboarding-staff@example.test','Implementation engineer')
  await api('/accounts/'+accountId+'/owner','PUT',{ownerId:csm.id})
  await api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId:csm.id,roleId:'csm'})
  const makeTask=async(accountId,title,dueDate,ownerId=teammate.id)=>{
   const proposal=await api('/proposals','POST',{accountId,kind:'playbook',payload:{title,dueDate,ownerId,type:'onboarding'}})
   await api('/proposals/'+proposal.id+'/approve','POST',{})
   return (await api('/state')).tasks.find(t=>t.proposalId===proposal.id).id
  }
  const customerTask=await makeTask(accountId,'Send signed import file','2026-11-08')
  const dependent=await makeTask(accountId,'Import customer data','2026-11-10')
  const staffTask=await makeTask(accountId,'Confirm training room','2026-11-09')
  const unrelated=await makeTask(other,'Unrelated account task','2026-11-08')
  const taskIds=[customerTask,dependent,staffTask]
  const onboarding={goLiveOn:'2026-11-10',tasks:[
   {taskId:customerTask,customer:true},
   {taskId:dependent,customer:false,dependsOn:customerTask},
   {taskId:staffTask,customer:false}
  ]}
  assert.equal((await f.post(await f.body({taskIds,onboarding:{...onboarding,tasks:[{taskId:unrelated,customer:true}]}}))).status,400)
  assert.equal((await f.post(await f.body({taskIds,onboarding:{...onboarding,tasks:[
   {...onboarding.tasks[0],dependsOn:dependent},onboarding.tasks[1]
  ]}}))).status,400)
  const accountPage='/app/accounts/'+accountId
  const editor=await app.request(accountPage,{cookie:app.cookie})
  assert.match(await editor.text(),/Target go-live date/)
  const form=await f.body()
  const submitted=await app.dispatch(new Request(app.origin+accountPage,{
   method:'POST',headers:{origin:app.origin,cookie:app.cookie,'x-buoy-test-time':String(instant)},
   body:new URLSearchParams({
    action:'plan-save',name:form.name,accountRevision:form.accountRevision,staffOwnerId:form.staffOwnerId,
    customerOwnerId:form.customerOwnerId,objectives:JSON.stringify(form.objectives),goLiveOn:onboarding.goLiveOn,
    ['onboardTask:'+customerTask]:'on',['onboardOwner:'+customerTask]:'customer',
    ['onboardTask:'+dependent]:'on',['onboardPrior:'+dependent]:customerTask,['onboardTask:'+staffTask]:'on'
   })
  }))
  assert.equal(submitted.status,303,await submitted.text())
  const plan=(await f.plans()).plans[0]
  assert.deepEqual(new Set(plan.taskIds),new Set(taskIds),'Tracking a task in the plan editor links it')
  assert.equal((await f.post(await f.body({taskIds,onboarding}))).status,409,'A task cannot be tracked by two onboarding plans')
  const email='onboarding-customer@example.test'
  await api('/portal-invitations','POST',{email,displayName:'Onboarding customer'})
  const customer=await app.signIn(email)
  const sharing='/accounts/'+accountId+'/portal-sharing'
  const shareBody={planId:plan.id,planRevision:plan.revision,email,days:30,taskIds:[customerTask]}
  const share=()=>api(sharing,'POST',shareBody)
  assert.equal((await app.request('/api/buoy'+sharing,{
   method:'POST',cookie:app.cookie,body:{...shareBody,taskIds:[staffTask]}
  })).status,400,'Portal grants cannot share staff-only onboarding tasks')
  const revoke=async grant=>{
   const record=(await api(sharing)).grants.find(g=>g.id===grant.id)
   await api(sharing+'/'+grant.id,'DELETE',{revision:record.revision})
  }
  const portal=(grant,cookie=customer)=>app.request('/api/buoy/portal/'+grant.id,{cookie})
  const cron=()=>app.scheduled('0 * * * *',instant)
  const notices=(cookie,title)=>api('/notifications','GET',undefined,{cookie}).then(r=>r.items.filter(n=>n.title===title))
  const stopped=await share()
  await revoke(stopped)
  await cron()
  assert.equal((await portal(stopped)).status,403)
  const grant=await share()
  assert.deepEqual((await (await portal(grant)).json()).reminders,[],'A revoked grant cannot receive a new reminder')
  const prior=(await f.plans()).onboarding[plan.id].proposal
  assert.deepEqual(prior.changes,[{taskId:dependent,dependencyId:customerTask,from:'2026-11-10',to:'2026-11-11'}])
  const native=(await api('/state')).notifications.filter(n=>taskIds.includes(n.taskId))
  assert.deepEqual(native.map(n=>[n.taskId,n.kind]),[[staffTask,'escalated']],'Staff tasks retain native manager escalation')
  instant+=3600000
  await api('/agents/settings','PUT',{disabled:true})
  await cron()
  assert.deepEqual((await (await portal(grant)).json()).reminders,[],'Pause prevents recording reminders for a live grant')
  await api('/agents/settings','PUT',{disabled:false})
  await cron()
  await cron()
  const state=(await f.plans()).onboarding[plan.id]
  assert.equal(state.proposal.id,prior.id)
  assert.equal(state.tasks.find(t=>t.id===dependent).dueDate,'2026-11-10')
  const view=await (await portal(grant)).json()
  assert.deepEqual(view.reminders.map(r=>[r.taskId,r.dueDate]),[[customerTask,'2026-11-08']])
  assert.equal((await portal(grant,teammate.cookie)).status,403)
  const page=await app.request('/portal/'+grant.id,{cookie:customer})
  assert.equal(page.status,200)
  const html=await page.text()
  assert.equal([...html.matchAll(/Overdue onboarding task/g)].length,1)
  assert.match(html,/Send signed import file/)
  assert.doesNotMatch(html,/Import customer data|Confirm training room|Unrelated account task/)
  const staff=await notices(teammate.cookie,'Overdue onboarding task')
  assert.deepEqual(staff.map(n=>n.body),['Confirm training room was due 2026-11-09.'])
  const risk=await notices(csm.cookie,'Onboarding go-live at risk')
  assert.equal(risk.length,1)
  assert.match(risk[0].body,/Send signed import file/)
  assert.match(risk[0].body,/Import customer data/)
  assert.doesNotMatch(risk[0].body,/Confirm training room|Unrelated account task/)
  const inbox=await app.request('/app/notifications',{cookie:csm.cookie})
  assert.equal(inbox.status,200)
  assert.match(await inbox.text(),/Onboarding go-live at risk/)
  const review=await app.request(accountPage,{cookie:csm.cookie})
  assert.equal(review.status,200)
  const reviewHtml=await review.text()
  assert.match(reviewHtml,/Approve revised dates/)
  assert.equal([...reviewHtml.matchAll(/Blocking go-live/g)].length,2)
  const approve='/api/buoy/accounts/'+accountId+'/plans/'+plan.id+'/onboarding-approval'
  const approveAs=(cookie,proposalId,path=approve)=>app.request(path,{method:'POST',cookie,body:{proposalId}})
  assert.equal((await approveAs(teammate.cookie,prior.id)).status,403)
  assert.equal((await approveAs(customer,prior.id)).status,403)
  assert.equal((await approveAs(csm.cookie,prior.id,approve.replace(accountId,other))).status,403)
  assert.equal((await approveAs(csm.cookie,crypto.randomUUID())).status,409)
  await f.update(accountId,{name:'Refreshed onboarding account'})
  assert.equal((await approveAs(csm.cookie,prior.id)).status,409,'An account refresh invalidates a held date proposal')
  assert.equal((await f.plans()).onboarding[plan.id].proposal,null)
  assert.equal((await f.plans()).onboarding[plan.id].tasks.find(task=>task.id===dependent).dueDate,'2026-11-10')
  await cron()
  const replacement=(await f.plans()).onboarding[plan.id].proposal
  assert.notEqual(replacement.id,prior.id)
  assert.deepEqual(replacement.changes,prior.changes)
  const response=await app.dispatch(new Request(app.origin+accountPage,{
   method:'POST',headers:{origin:app.origin,cookie:csm.cookie,'x-buoy-test-time':String(instant)},
   body:new URLSearchParams({action:'onboarding-approve',planId:plan.id,proposalId:replacement.id})
  }))
  assert.equal(response.status,303,await response.text())
  const approved=(await f.plans()).onboarding[plan.id]
  assert.equal(approved.tasks.find(t=>t.id===dependent).dueDate,'2026-11-11')
  assert.equal(approved.proposal,null)
  assert.equal((await api('/audit?action=onboarding.dates-approved')).entries.length,1)
  assert.equal((await approveAs(csm.cookie,replacement.id)).status,409)
  const newEmail='replacement-onboarding-customer@example.test'
  await api('/portal-invitations','POST',{email:newEmail,displayName:'Replacement onboarding customer'})
  const replacementCustomer=await app.signIn(newEmail)
  const replacementGrant=await api(sharing,'POST',{...shareBody,email:newEmail})
  assert.equal((await portal(grant)).status,403,'Replacing a customer recipient withdraws the old grant')
  assert.deepEqual((await (await portal(replacementGrant,replacementCustomer)).json()).reminders,[])
  await cron()
  assert.equal((await (await portal(replacementGrant,replacementCustomer)).json()).reminders.length,1)
  await revoke(replacementGrant)
  assert.equal((await portal(replacementGrant,replacementCustomer)).status,403)
  await api('/accounts/'+accountId+'/owner','PUT',{ownerId:f.ownerId})
  assert.deepEqual(await notices(csm.cookie,'Onboarding go-live at risk'),[],'Reassignment removes the alert from the former CSM’s current scope')
  assert.equal((await app.request('/api/buoy/notifications/'+risk[0].id+'/read',{method:'POST',cookie:csm.cookie,body:{}})).status,404)
  assert.equal((await portal(grant)).status,403)
  assert.equal((await app.request('/portal/'+grant.id,{cookie:customer})).status,403)
  // Nobody can make a customer a colleague's manager, and one recorded by an older version is written to about no work.
  const guestId=(await (await app.request('/auth/operators',{cookie:app.cookie})).json()).find(person=>person.email===email).id
  assert.equal((await app.request('/api/buoy/people/'+teammate.id+'/manager',{method:'PUT',cookie:app.cookie,body:{managerId:guestId}})).status,409)
  await app.db.prepare('INSERT INTO buoy_people(person_id,manager_id) VALUES(?,?) ON CONFLICT(person_id) DO UPDATE SET manager_id=excluded.manager_id').bind(teammate.id,guestId).run()
  await makeTask(other,'Private staff task on another account','2026-11-08')
  await cron()
  assert.ok(!app.mails.some(mail=>mail.to.includes(email)&&/overdue|go-live/i.test(mail.subject)))
 }finally{await app.close()}
}
