import assert from 'node:assert/strict'
import {importClient} from './import-door-client.mjs'
import {startWorker} from './worker.mjs'

export async function issuesJourney(){
 const on='2026-12-01', shippedOn='2026-11-30'
 let clock=Date.parse(on+'T12:00:00Z')
 const app=await startWorker({clock:()=>clock})
 const request=(path,method='GET',body,cookie=app.cookie)=>app.request('/api/buoy'+path,{method,body,cookie})
 const json=async(response,status=200)=>{assert.equal(response.status,status,await response.clone().text());return response.json()}
 const accountPath=id=>'/accounts/'+id
 const pagePath=id=>'/app'+accountPath(id)
 const issuesPath=id=>accountPath(id)+'/issues'
 const submit=(id,fields,cookie)=>app.dispatch(new Request(app.origin+pagePath(id),{
  method:'POST',headers:{origin:app.origin,cookie},body:new URLSearchParams(fields),
 }))
 const issueUrl='https://tracker.example.test/browse/CS-4182?view=issue&source=buoy'
 const ids=['synthetic-buoy-4181','synthetic-buoy-4182','synthetic-buoy-4183']
 const renewals=['2027-01-31','2027-02-28','2027-03-31']
 const account=async(id,name,renewalDate,currency,amountMinor,frequency='annual')=>{
  const saved=await json(await request('/accounts','POST',{id,name,renewalDate,noticeDays:30,renewalEvidence:'Synthetic order form',billing:null,support:null}),201)
  if(currency)await json(await request(accountPath(id)+'/contract','POST',{revision:saved.revision,contract:{
   currency,contractStart:'2026-01-01',contractEnd:renewalDate,source:{reference:'Synthetic recurring contract',confirmedOn:on},
   lines:[{product:'Workspace',quantity:1,amountMinor,frequency,entitlements:''}],
  }}),201)
 }
 try{
  const csms=[]
  for(const name of ['Casey','Morgan']){
   const email=name.toLowerCase()+'@example.test'
   await json(await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email,displayName:name,role:'member'}}),202)
   const cookie=await app.signIn(email)
   csms.push({cookie,id:(await json(await request('/state','GET',undefined,cookie))).operator.id})
  }
  const member=csms[0].cookie
  for(const [index,id] of ids.entries()){
   await account(id,'Issue customer '+(index+1),renewals[index],'USD',[100000,200000,25000][index],index===2?'monthly':'annual')
   await json(await request(accountPath(id)+'/owner','PUT',{ownerId:csms[index%2].id}))
  }
  const outside='synthetic-buoy-4184'
  await account(outside,'Unlinked customer','2027-04-30','EUR',450000)
  assert.equal((await app.request('/api/buoy'+issuesPath(ids[0]))).status,401)
  for(const url of ['javascript:alert(1)','https://user:secret@tracker.example.test/case','/browse/CS-4182']){
   assert.equal((await request(issuesPath(ids[0]),'POST',{url},member)).status,400)
  }
  const linked=await submit(ids[0],{action:'link-issue',url:issueUrl},member)
  assert.equal(linked.status,303,await linked.clone().text())
  const [issue]=await json(await request(issuesPath(ids[0]),'GET',undefined,member))
  assert.ok(linked.headers.get('location').endsWith('#issue-'+issue.id))
  for(const id of ids.slice(1)){
   assert.equal((await json(await request(issuesPath(id),'POST',{url:issueUrl},member),201)).id,issue.id)
  }
  await json(await request(issuesPath(ids[0]),'POST',{url:issueUrl},member),201)
  const [impact]=await json(await request(issuesPath(ids[1]),'GET',undefined,member))
  assert.deepEqual(impact.accounts.map(row=>[row.accountId,row.renewalDate]),ids.map((id,index)=>[id,renewals[index]]))
  assert.deepEqual(impact.totals,[{currency:'USD',arrMinor:'600000'}])
  assert.equal(impact.missingArrCount,0)
  assert.equal(impact.shippedOn,null)
  assert.deepEqual(await json(await request(issuesPath(outside))),[])
  const before=await app.request(pagePath(ids[1]),{cookie:member})
  assert.equal(before.status,200)
  const panel=(await before.text()).match(/<section class="panel" id="linked-issues">[\s\S]*?<\/section>/)?.[0]
  assert.ok(panel)
  assert.ok(panel.includes('view=issue&amp;source=buoy'))
  assert.match(panel,/Combined ARR · USD 6000\.00/)
  for(const [index,month] of ['Jan','Feb','Mar'].entries()){
   assert.match(panel,new RegExp('Issue customer '+(index+1)+'</a> · Renews [^<]*'+month+'[^<]*2027'))
  }
  assert.match(panel,/Record release/)
  const release=id=>issuesPath(id)+'/'+issue.id+'/release'
  assert.equal((await request(release(outside),'POST',{shippedOn},member)).status,404)
  assert.equal((await request(release(ids[0]),'POST',{shippedOn:'2026-12-02'},member)).status,400)
  for(const [path,body] of [[issuesPath(ids[0]),{url:issueUrl}],[release(ids[0]),{shippedOn}]]){
   assert.equal((await app.request('/api/buoy'+path,{method:'POST',cookie:member,body,headers:{origin:'https://other.example.test'}})).status,403)
  }
  assert.deepEqual((await json(await request('/tasks'))).tasks,[])
  const released=await submit(ids[0],{action:'release-issue',id:issue.id,shippedOn},member)
  assert.equal(released.status,303,await released.clone().text())
  const tasks=async()=>(await json(await request('/tasks'))).tasks
  const activity=id=>request(accountPath(id)+'/activity')
  const firstTasks=await tasks()
  assert.equal((await json(await request(release(ids[1]),'POST',{shippedOn:on},member))).shippedOn,shippedOn)
  assert.deepEqual(await tasks(),firstTasks)
  assert.equal(firstTasks.length,3)
  for(const [index,id] of ids.entries()){
   const current=firstTasks.filter(task=>task.accountId===id)
   assert.equal(current.length,1)
   assert.equal(current[0].ownerId,csms[index%2].id)
   assert.equal(current[0].title,'Tell your customer the fix shipped')
   const events=(await json(await activity(id))).records
   const releaseEvents=events.filter(row=>row.kind==='issue-released')
   assert.equal(releaseEvents.length,1)
   assert.equal(releaseEvents[0].reference,issueUrl)
   assert.ok(releaseEvents[0].href.endsWith('#issue-'+issue.id))
   assert.ok(events.every(row=>!['playbook-prepared','playbook-approved','task-created'].includes(row.kind)))
  }
  const after=await (await app.request(pagePath(ids[2]),{cookie:member})).text()
  assert.match(after,/Shipped [^<]*Nov[^<]*30[^<]*2026/)
  assert.match(after,/Tell your customer the fix shipped/)
  assert.match(after,/Product fix shipped/)
  assert.doesNotMatch(after,/>Record release<\/button>/)

  // The same issue stays shipped when linked later. Currencies remain separate.
  const late='synthetic-buoy-4185'
  await account(late,'Customer without ARR','2027-05-31')
  clock+=60*60*1000
  await Promise.all([outside,late].map(async id=>json(await request(issuesPath(id),'POST',{url:issueUrl},member),201)))
  const [updated]=await json(await request(issuesPath(ids[0])))
  assert.deepEqual(updated.totals,[{currency:'EUR',arrMinor:'450000'},{currency:'USD',arrMinor:'600000'}])
  assert.equal(updated.missingArrCount,1)
  assert.deepEqual(updated.reporting,{arrMinor:null,rateTable:'Corporate budget rates',on,missingRate:true})
  const {table:{revision:rateRevision}}=await json(await request('/revenue/rates'))
  await json(await request('/revenue/rates','POST',{revision:rateRevision,table:{
   name:'Fixture rates',mode:'corporate',
   rates:[{currency:'EUR',from:'2026-01-01',to:'2026-12-31',usdPerUnit:'1.25',source:'Synthetic budget'}],
  }}),201)
  assert.deepEqual((await json(await request(issuesPath(ids[0]))))[0].reporting,{
   arrMinor:'1162500',rateTable:'Fixture rates',on,missingRate:false,
  })
  const lateTasks=(await tasks()).filter(task=>[outside,late].includes(task.accountId))
  assert.equal(lateTasks.length,2)
  assert.ok(lateTasks.every(task=>task.ownerId===csms[0].id),'The recording CSM owns tasks for unassigned accounts')
  const [lateEvent]=(await json(await request(accountPath(late)+'/activity?kind=issue-released'))).records
  assert.equal(lateEvent.occurredAt,new Date(clock).toISOString(),'An already shipped issue appears when the account is linked')
  await json(await request(accountPath(outside),'DELETE',{confirmation:'Unlinked customer'}))
  const [remaining]=await json(await request(issuesPath(ids[0])))
  assert.deepEqual(remaining.totals,impact.totals)

  const assignRole=async roleId=>{
   const {revision}=await json(await request('/roles'))
   await json(await request('/roles/assignments','PUT',{personId:csms[0].id,roleId,scope:{kind:'own'},revision}))
  }
  await assignRole('csm')
  const [scoped]=await json(await request(issuesPath(ids[0]),'GET',undefined,member))
  assert.deepEqual(scoped.accounts.map(row=>row.accountId),[ids[0],ids[2]])
  assert.deepEqual(scoped.totals,[{currency:'USD',arrMinor:'400000'}])
  assert.equal(scoped.missingArrCount,0)
  const scopedPage=await (await app.request(pagePath(ids[0]),{cookie:member})).text()
  assert.match(scopedPage,/Combined ARR in your scope · USD 4000\.00/)
  assert.doesNotMatch(scopedPage,/Issue customer 2|Customer without ARR|Fixture rates/)
  assert.equal((await request(issuesPath(ids[1]),'GET',undefined,member)).status,403)
  assert.equal((await request(issuesPath(ids[1]),'POST',{url:issueUrl},member)).status,403)

  const ownUrl='https://tracker.example.test/browse/CS-4186'
  const scopedLink=await submit(ids[0],{action:'link-issue',url:ownUrl},member)
  assert.equal(scopedLink.status,303,await scopedLink.clone().text())
  const own=(await json(await request(issuesPath(ids[0]),'GET',undefined,member))).find(row=>row.url===ownUrl)
  const sharedUrl='https://tracker.example.test/browse/CS-4187'
  const shared=await json(await request(issuesPath(ids[0]),'POST',{url:sharedUrl},member),201)
  await json(await request(issuesPath(ids[1]),'POST',{url:sharedUrl}),201)
  const sharedRelease=issuesPath(ids[0])+'/'+shared.id+'/release'
  const taskCount=(await tasks()).length
  assert.equal((await request(sharedRelease,'POST',{shippedOn},member)).status,403)
  assert.equal((await tasks()).length,taskCount,'A scoped refusal leaves every linked account unchanged')
  assert.equal((await json(await request(issuesPath(ids[0])))).find(row=>row.id===shared.id).shippedOn,null)
  const scopedRelease=await submit(ids[0],{action:'release-issue',id:own.id,shippedOn},member)
  assert.equal(scopedRelease.status,303,await scopedRelease.clone().text())
  assert.equal((await tasks()).length,taskCount+1)
  const home=await json(await request('/workspace/home','GET',undefined,member))
  assert.equal(home.tasks.filter(task=>task.title==='Tell your customer the fix shipped').length,3)
  assert.ok(home.tasks.every(task=>task.accountId!==ids[1]))
  await assignRole('support')
  assert.equal((await request(issuesPath(ids[0]),'GET',undefined,member)).status,403)
  assert.equal((await request(release(ids[0]),'POST',{shippedOn},member)).status,403)

  const other=await startWorker({clock:()=>clock})
  try{
   const call=(path,method='GET',body)=>other.request('/api/buoy'+path,{method,body,cookie:other.cookie})
   const door=importClient(other.request,other.cookie)
   const plan=await door.plan({accounts:[{id:ids[0],name:'Separate installation',renewalDate:renewals[0],
    noticeDays:30,renewalEvidence:'Synthetic order form',billing:null,support:null}]})
   await door.apply(plan)
   assert.deepEqual(await json(await call(issuesPath(ids[0]))),[])
   const otherIssue=await json(await call(issuesPath(ids[0]),'POST',{url:issueUrl}),201)
   assert.notEqual(otherIssue.id,issue.id)
   assert.equal(otherIssue.shippedOn,null)
   assert.equal((await call(release(ids[0]),'POST',{shippedOn})).status,404)
   assert.deepEqual((await json(await call('/tasks'))).tasks,[])
   assert.equal((await door.send('undo',{planId:plan.planId})).status,409,'An open issue link protects the imported account from undo')
  }finally{await other.close()}
 }finally{await app.close()}
}
