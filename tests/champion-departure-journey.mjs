import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {startWorker} from './worker.mjs'
import {privacyCommand} from './erase-journey.mjs'

export async function championDepartureJourney(){
 const app=await startWorker()
 const request=(path,method='GET',body,cookie=app.cookie)=>app.request('/api/buoy'+path,{cookie,method,body})
 const api=async(...args)=>{
  const response=await request(...args)
  assert.ok(response.ok,await response.clone().text())
  return response.json()
 }
 try{
  const csmEmail='departure-csm@example.test'
  assert.ok((await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email:csmEmail,displayName:'Departure CSM',role:'member'}})).ok)
  const csmCookie=await app.signIn(csmEmail),owner=(await api('/state')).operator.id
  const csm=(await api('/state','GET',undefined,csmCookie)).operator.id
  const accountId='champion-departure-account',otherAccount='other-champion-account'
  for(const [id,name] of [[accountId,'Cascade Freight'],[otherAccount,'Northwest Marine']]){
   await api('/accounts','POST',{id,name,renewalDate:'2027-12-31',noticeDays:30,renewalEvidence:'Signed terms',billing:null,support:null})
   await api('/accounts/'+id+'/owner','PUT',{ownerId:id===accountId?csm:owner})
  }
  const champion=await api('/customer-people','POST',{kind:'contact',name:'Jo Chen',accountIds:[accountId,otherAccount],source:'Confirmed customer directory'})
  const hierarchy=(id=accountId)=>api('/accounts/'+id+'/hierarchy')
  const roles=async(id,selected)=>api('/accounts/'+id+'/hierarchy','PUT',{
   revision:(await hierarchy(id)).account.revision,parentId:null,kind:'account',accountExecutiveId:null,executiveSponsorId:null,supportOwnerId:null,
   stakeholders:[{personId:champion.id,roles:selected}],source:'Reviewed stakeholder directory',
  })
  await roles(accountId,['champion','admin'])
  await roles(otherAccount,['champion'])
  const config={name:'Rebuild the customer relationship',ownerId:csm,enabled:true,reentryDays:1,failureThreshold:3,trigger:{kind:'manual'},
   entry:{match:'all',conditions:[{field:'people.contact.stakeholder.champion',op:'eq',value:0}]},
   exit:null,steps:[{id:'review',kind:'task',title:'Review departure and identify a successor'}]}
  const playbook=await api('/playbooks','POST',{config})
  const runs=async()=>(await api('/playbooks')).runs.filter(run=>run.playbook_id===playbook.id)
  const notices=async(cookie=csmCookie)=>(await api('/notifications','GET',undefined,cookie)).items.filter(item=>item.title==='Champion departure confirmed')

  await roles(accountId,['admin'])
  await app.scheduled()
  assert.deepEqual(await notices(),[],'Removing a role through an ordinary edit is not a confirmation')
  assert.deepEqual(await runs(),[])
  await roles(accountId,['champion','admin'])

  const pagePath='/app/accounts/'+accountId,departurePath='/accounts/'+accountId+'/champion-departures'
  const render=await app.request(pagePath,{cookie:app.cookie})
  assert.equal(render.status,200)
  const renderedForm=(await render.text()).match(/<form[^>]+id="champion-departure"[^>]*>([\s\S]*?)<\/form>/)?.[1]
  assert.ok(renderedForm,'The account page offers a separate confirmation form')
  assert.ok(renderedForm.includes(champion.id)&&renderedForm.includes(playbook.id))
  const hidden=name=>renderedForm.match(new RegExp('name="'+name+'" value="([^"]+)"'))?.[1]
  const input={operationKey:hidden('operationKey'),revision:hidden('revision'),personId:champion.id,playbookId:playbook.id,evidence:'Customer confirmed the departure in the 7 December handover.'}
  assert.ok(input.operationKey&&input.revision)
  assert.equal((await request(departurePath,'POST',input,null)).status,401)
  assert.equal((await app.request('/api/buoy'+departurePath,{method:'POST',cookie:app.cookie,body:input,headers:{origin:'https://foreign.invalid'}})).status,403)
  assert.equal((await request(departurePath,'POST',input,csmCookie)).status,403)
  assert.equal((await request(departurePath,'POST',{...input,evidence:''})).status,400)
  assert.equal((await request(departurePath,'POST',{...input,playbookId:'missing-playbook'})).status,409)
  assert.deepEqual((await hierarchy()).stakeholders.find(p=>p.id===champion.id).roles,['admin','champion'])
  assert.deepEqual(await notices(),[])
  assert.deepEqual(await runs(),[])

  const saved=await app.dispatch(new Request(app.origin+pagePath,{
   method:'POST',headers:{origin:app.origin,cookie:app.cookie},body:new URLSearchParams({action:'champion-departure',...input}),
  }))
  assert.equal(saved.status,303,await saved.clone().text())
  const fragment='#champion-departure-'+input.operationKey
  assert.equal(new URL(saved.headers.get('location'),app.origin).hash,fragment)
  const replay=await request(departurePath,'POST',input)
  assert.equal(replay.status,200)
  const confirmation=await replay.json()
  assert.equal(confirmation.replayed,true)
  assert.equal((await request(departurePath,'POST',{...input,evidence:'Conflicting evidence'})).status,409)
  assert.equal((await request(departurePath,'POST',{...input,operationKey:randomUUID(),revision:(await hierarchy()).account.revision})).status,409)
  await app.scheduled()
  await app.scheduled()

  const [alert]=await notices()
  assert.equal((await notices()).length,1)
  assert.equal(alert.type,'signal')
  assert.equal(alert.accountId,accountId)
  assert.equal(alert.departureId,input.operationKey)
  assert.equal(alert.email,'none','The departure alert stays in Buoy')
  assert.deepEqual(await notices(app.cookie),[],'Only the CSM receives this alert')
  const inbox=await app.request('/app/notifications',{cookie:csmCookie})
  assert.equal(inbox.status,200)
  const evidenceLink=pagePath+'?departure='+input.operationKey+fragment
  assert.ok((await inbox.text()).includes('href="'+evidenceLink+'"'))
  const nativeHome=await api('/workspace/home','GET',undefined,csmCookie)
  assert.equal(nativeHome.alerts.find(item=>item.id===alert.id)?.departureId,input.operationKey)
  const nativeWorkspace=await app.request('/app/workspace',{cookie:csmCookie})
  assert.equal(nativeWorkspace.status,200)
  assert.ok((await nativeWorkspace.text()).includes('href="'+evidenceLink+'"'))
  const evidencePage=await app.request(evidenceLink,{cookie:csmCookie})
  assert.equal(evidencePage.status,200)
  assert.ok((await evidencePage.text()).includes(input.evidence))
  const [run]=await runs()
  assert.equal((await runs()).length,1)
  assert.equal(run.id,confirmation.runId)
  assert.equal(run.account_id,accountId)
  assert.equal(run.version_id,playbook.revision)
  assert.equal(run.status,'approval')
  const result=await hierarchy()
  assert.deepEqual(result.stakeholders.find(p=>p.id===champion.id).roles,['admin'])
  assert.equal(result.history.filter(row=>row.newValue.championDeparture).length,1)
  assert.deepEqual((await hierarchy(otherAccount)).stakeholders.find(p=>p.id===champion.id).roles,['champion'])

  const assign=async commercial=>api('/roles/assignments','PUT',{
   revision:(await api('/roles')).revision,personId:csm,roleId:'csm',commercial,
  })
  await assign('full')
  const home=await api('/workspace/home','GET',undefined,csmCookie)
  assert.equal(home.alerts.find(item=>item.id===alert.id).departureId,input.operationKey)
  const workspace=await app.request('/app/workspace',{cookie:csmCookie})
  assert.equal(workspace.status,200)
  assert.ok((await workspace.text()).includes('href="'+evidenceLink+'"'))
  const scopedEvidence=await app.request(evidenceLink,{cookie:csmCookie})
  assert.equal(scopedEvidence.status,200)
  assert.ok((await scopedEvidence.text()).includes(input.evidence))
  const evidenceApi=departurePath+'/'+input.operationKey
  assert.equal((await request('/accounts/'+otherAccount+'/champion-departures/'+input.operationKey,'GET',undefined,csmCookie)).status,404)
  await assign('none')
  assert.equal((await api(evidenceApi,'GET',undefined,csmCookie)).evidence,null)
  const dismissalPath='/notifications/'+alert.id+'/dismiss'
  const dismissal={reason:'Follow-up is scheduled with the account team.',until:new Date(Date.now()+86400000).toISOString()}
  assert.equal((await request(dismissalPath,'POST',dismissal)).status,404,'Only the recipient can dismiss the alert')
  assert.equal((await request(dismissalPath,'POST',{...dismissal,until:'2026-02-30T12:00:00Z'},csmCookie)).status,400)
  const scopedInbox=await app.request('/app/notifications',{cookie:csmCookie})
  assert.equal(scopedInbox.status,200)
  const inboxPage=await scopedInbox.text()
  assert.ok(inboxPage.includes('href="'+evidenceLink+'"'))
  assert.ok(inboxPage.includes('Dismiss this departure alert'))
  const dismissed=await app.dispatch(new Request(app.origin+'/app/notifications',{
   method:'POST',headers:{origin:app.origin,cookie:csmCookie},
   body:new URLSearchParams({action:'notification-dismiss',noticeId:alert.id,...dismissal}),
  }))
  assert.equal(dismissed.status,303,await dismissed.clone().text())
  assert.ok(!(await api('/workspace/home','GET',undefined,csmCookie)).alerts.some(item=>item.id===alert.id))
  const retained=(await api('/notifications','GET',undefined,csmCookie)).items.find(item=>item.id===alert.id)
  assert.equal(retained.dismissal.reason,dismissal.reason)
  assert.equal(retained.dismissal.until,dismissal.until)
  const dismissedInbox=await app.request(dismissed.headers.get('location'),{cookie:csmCookie})
  assert.ok((await dismissedInbox.text()).includes(dismissal.reason))
  assert.ok((await api('/audit?action=signal.dismissed')).entries.some(entry=>entry.action==='signal.dismissed'&&!JSON.stringify(entry).includes(dismissal.reason)))

  await api('/accounts/'+accountId+'/owner','PUT',{ownerId:owner})
  assert.equal((await request(evidenceApi,'GET',undefined,csmCookie)).status,404)
  assert.equal((await request(dismissalPath,'POST',dismissal,csmCookie)).status,404)
  assert.deepEqual((await api('/notifications','GET',undefined,csmCookie)).items,[])
  await api('/accounts/'+accountId+'/owner','PUT',{ownerId:csm})
  const customer=(await api('/customer-people')).records.find(person=>person.id===champion.id)
  const exported=await privacyCommand(api,customer,'export')
  assert.equal(exported.records.stakeholderHistory.find(item=>item.id===input.operationKey).source,input.evidence)
  assert.deepEqual(exported.records.championDepartureDismissals.map(({notice_id,reason,until})=>({notice_id,reason,until})),
   [{notice_id:alert.id,...dismissal}])
  await privacyCommand(api,customer,'erase')
  assert.equal((await request(evidenceApi,'GET',undefined,csmCookie)).status,404)
  assert.equal((await app.db.prepare('SELECT id FROM buoy_inbox WHERE id=?').bind(alert.id).first()),null)
  assert.equal((await app.db.prepare('SELECT notice_id FROM buoy_champion_departure_dismissals WHERE notice_id=?').bind(alert.id).first()),null)
  assert.ok(!(await api('/workspace/home','GET',undefined,csmCookie)).alerts.some(item=>item.id===alert.id))
 }finally{await app.close()}
}
