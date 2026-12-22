import assert from 'node:assert/strict'
import {autonomousPolicy,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {playConfig} from './play-fixture.mjs'
import {account,code,complete,content,create,dueDate,finish,inspect,key,open,rpc,title} from './task-fixture.mjs'

const hold={...autonomousPolicy(),rules:[{id:'hold',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]}
const accountId='crew'
async function privacy(app,assignee){
 const {api,cookie,request,call,refresh}=app
 const path='/accounts/'+accountId
 const recipient='portal@example.test'
 assert.equal((await request('/auth/invite',{method:'POST',cookie,body:{email:recipient,displayName:'Portal reader',role:'member'}})).status,202)
 const portalCookie=await app.signIn(recipient)
 const contact=await api('/customer-people','POST',{kind:'contact',name:'Portal reader',accountIds:[accountId],source:'Fixture directory'})
 const segment=await api('/segments','POST',{name:'Checks',mode:'static',rules:{match:'all',conditions:[]},accountIds:[accountId],tier:null,stage:null,playbook:null})
 const book=await api('/playbooks','POST',{config:playConfig(assignee.id,{steps:[{id:'follow',kind:'task',title,dueDays:0,delegated:true}]})})
 const run=await api('/playbooks/'+book.id+'/enroll','POST',{accountId,operationKey:key()})
 const view=content(await call('buoy.account.inspect',{accountId},'account.inspect task.create'))
 const step=view.delegatedTasks.find(t=>t.run.id===run.id)
 const task=content(await call(create,{accountId,accountRevision:view.revision,...step,idempotency_key:key()}))
 assert.equal(task.ownerId,assignee.id)
 const old=finish(await inspect(app,accountId),task.id)
 const plan=await api(path+'/plans','POST',{accountRevision:old.accountRevision,name:'Private planning',staffOwnerId:assignee.id,customerOwnerId:contact.id,
  objectives:[{id:'statement',kind:'customer-statement',title:'Confirm results',dueOn:dueDate}],taskIds:[task.id]})
 const share={planId:plan.id,planRevision:plan.revision,email:recipient,days:2,taskIds:[]}
 const portal=await api(path+'/portal-sharing','POST',share)
 const privateChecks=async()=>{
  const plans=await api(path+'/plans')
  assert.equal(plans.tasks.find(t=>t.id===task.id).shareable,0)
  const attempt=await request('/api/buoy'+path+'/portal-sharing',{cookie,method:'POST',body:{...share,taskIds:[task.id]}})
  assert.equal(attempt.status,409)
  const recipientView=await request('/api/buoy/portal/'+portal.id,{cookie:portalCookie})
  assert.equal(recipientView.status,200)
  const data=await recipientView.json()
  assert.deepEqual(data.tasks,[])
  for(const value of [task.id,title,old.evidence,old.outcome])assert.ok(!JSON.stringify(data).includes(value))
  const report=await request('/api/buoy/outcomes',{method:'POST',cookie,body:{name:'Approved only',segmentId:segment.id,
   kind:'renewed',windowDays:1,taskIds:[task.id],operationKey:key()}})
  assert.equal(report.status,400)
  assert.match((await report.json()).error,/approved playbook tasks/)
 }
 await privateChecks()
 assert.equal(code(await call(complete,old)),'revision_conflict')
 const noon=Date.parse(dueDate+'T12:00:00Z')
 await app.scheduled('0 * * * *',noon)
 await app.scheduled('0 * * * *',noon+86400000)
 assert.ok(!(await api('/state')).notifications.some(n=>n.taskId===task.id))
 const runs=async()=> (await api('/playbooks')).runs.find(r=>r.id===run.id)
 const beforeRun=await runs(),current=await inspect(app,accountId)
 assert.deepEqual(current.completableTaskIds,[task.id])
 const mailCount=app.mails.length
 const args=finish(current,task.id)
 await refresh(heldPolicy())
 // Extra claims are refused before the task or its review changes. The same key then completes it.
 const unread=await api('/state')
 assert.equal(code(await call(complete,{...args,confirmExternal:true,resultArrMinor:120000,approved:true})),'undeclared_arguments')
 assert.deepEqual((await api('/state')).tasks,unread.tasks)
 const receipt=content(await call(complete,args),'review')
 assert.equal(receipt.id,task.id)
 const reviews=await (await request('/agents/api/reviews',{cookie})).json()
 assert.equal(reviews.reviews.filter(r=>r.tool===complete&&r.state==='open').length,1)
 assert.deepEqual(await runs(),beforeRun)
 assert.equal(app.mails.length,mailCount)
 await refresh()
 await privateChecks()
 const signedIn=async path=>{
  const result=await request('/api/buoy'+path,{cookie:assignee.cookie})
  assert.equal(result.status,200)
  return result.json()
 }
 const row=(await signedIn('/tasks')).tasks.find(t=>t.id===task.id)
 assert.equal(row.ownerId,assignee.id)
 assert.equal(row.createdBy,row.completedBy)
 assert.match(row.completedBy,/^agent:fixture-reader:.* for Harbour CS owner/)
 assert.equal(row.evidence,args.evidence)
 assert.equal(row.outcome,args.outcome)
 const page=await request('/app/accounts/'+accountId,{cookie:assignee.cookie})
 assert.equal(page.status,200)
 const html=await page.text()
 for(const verb of ['Created','Completed'])assert.ok(html.includes(verb+' by '+row.completedBy.split(':').slice(2).join(':')))
 assert.ok(html.includes(args.evidence))
 const activity=await signedIn(path+'/activity')
 assert.equal(activity.records.filter(r=>r.id==='completion:'+task.id&&r.reference.includes(row.completedBy)).length,1)
 assert.ok(!activity.records.some(r=>r.id==='approval:'+task.id))
 assert.deepEqual((await signedIn('/state')).notifications.filter(n=>n.taskId===task.id),[])
 assert.ok(!(await signedIn('/notifications')).items.some(n=>n.title===title))
 assert.ok(!app.mails.some(m=>JSON.stringify(m).includes(title)))
 assert.equal((await request('/api/buoy/proposals/'+task.id+'/approve',{method:'POST',body:{},cookie})).status,409)
 assert.deepEqual((await inspect(app,accountId)).decisions,[])
}

async function withdrawal(app){
 const {api,call,refresh,request,cookie}=app
 const reviewed=await open(app,await inspect(app,accountId))
 const args=finish(await inspect(app,accountId),reviewed.id)
 const owner=async(path,options={})=>(await request('/agents/api/'+path,{...options,cookie})).json()
 await refresh(autonomousPolicy(),{paused:true})
 assert.equal(code(await call(complete,args)),'agents_paused')
 await refresh({...autonomousPolicy(),rules:[{id:'stop',class:'standard',do:'blocked'}]})
 assert.equal(code(await call(complete,args)),'policy_blocked')
 await refresh(hold)
 const wait=async input=>{
  const result=await call(complete,input)
  assert.equal(code(result),'approval_required')
  const id=result.result._meta['com.runeditrun/error'].approval.id
  const approval=(await owner('approvals')).approvals.find(a=>a.id===id)
  const path='approvals/'+id+'/approve'
  const action={method:'POST',body:{revision:approval.revision,summary_sha256:approval.summary_sha256}}
  const self=await request('/agents/api/'+path,{...action,cookie,token:await app.signed('task.complete')})
  assert.ok([401,403].includes(self.status))
  assert.equal((await api('/state')).tasks.find(t=>t.id===input.taskId).completedAt,null)
  return ()=>owner(path,action)
 }
 const approve=await wait(args)
 assert.equal((await approve()).approval.state,'executed')
 assert.equal(content(await call(complete,args),'approval').id,reviewed.id)
 const row=(await api('/state')).tasks.find(t=>t.id===reviewed.id)
 assert.equal(row.completedBy,row.createdBy,'Policy approval leaves the agent as the actor')
 await refresh()
 // The person who actually did the work can finish it while approval waits.
 const manual=await open(app,await inspect(app,accountId))
 const waiting=finish(await inspect(app,accountId),manual.id)
 await refresh(hold)
 const stale=await wait(waiting)
 await api('/tasks/'+manual.id+'/complete','POST',{outcome:'Staff handled',evidence:'Manual record'})
 assert.equal((await stale()).approval.state,'refused')
 const retained=(await api('/state')).tasks.find(t=>t.id===manual.id)
 assert.equal(retained.evidence,'Manual record')
 assert.match(retained.completedBy,/^person:/)
 await refresh()
 const pending=await open(app,await inspect(app,accountId))
 const outstanding=finish(await inspect(app,accountId),pending.id)
 await refresh(hold)
 const decide=await wait(outstanding)
 await app.stopBusiness()
 assert.equal(code(await call(complete,outstanding)),'unauthenticated')
 assert.equal((await decide()).approval.state,'refused')
 assert.equal((await api('/state')).tasks.find(t=>t.id===pending.id).completedAt,null)
}

export async function taskAssignmentJourney(){
 const app=await pairedWorker({clock:Date.now,mailSink:true})
 const {api,call,cookie,request}=app
 const member={id:'staff-fixture',email:'staff@example.test',role:'admin',name:'Internal operator',invite:1}
 try{
  await app.setTeam([member])
  const session=await app.signIn(member.email)
  const state=()=>api('/state'),owner=(await state()).operator.id
  const assignee={...(await state()).people.find(p=>p.displayName===member.name),cookie:session}
  await api('/accounts','POST',account(accountId))
  const assign=ownerId=>api('/accounts/'+accountId+'/owner','PUT',{ownerId})
  await assign(assignee.id)
  const moved=await open(app,await inspect(app,accountId))
  assert.equal(moved.ownerId,assignee.id)
  const stale=finish(await inspect(app,accountId),moved.id)
  await assign(owner)
  assert.equal(code(await call(complete,stale)),'revision_conflict')
  assert.equal((await state()).tasks[0].ownerId,owner)
  for(const id of [owner,assignee.id]){
   await assign(id)
   const view=await inspect(app,accountId)
   assert.deepEqual(view.completableTaskIds,[])
   assert.equal(code(await call(complete,finish(view,moved.id))),'native_conflict')
  }
  const staff={outcome:'Staff review',evidence:'Desk record'}
  await api('/tasks/'+moved.id+'/complete','POST',staff)
  const [done]=(await state()).tasks
  assert.match(done.createdBy,/^agent:fixture-reader:/)
  assert.ok(done.completedBy.startsWith('person:'+owner+':'))
  assert.equal(code(await call(complete,finish(await inspect(app,accountId),moved.id))),'native_conflict')
  await privacy(app,assignee)

  // Signed admin rights disappear as soon as the native sponsor becomes a member.
  const asStaff=async(name,args)=>{
   const token=await app.signed(name.slice(5),member.id,{email:member.email,act:{sub:'staff-agent',name:'Staff helper'}})
   return (await request('/mcp',rpc(name,args,token))).json()
  }
  const task=content(await asStaff(create,{accountId,accountRevision:(await inspect(app,accountId)).revision,title,dueDate,idempotency_key:key()}))
  const view=await inspect(app,accountId),input=finish(view,task.id)
  assert.deepEqual(view.completableTaskIds,[])
  assert.equal(code(await call(complete,input)),'native_conflict')
  await app.setTeam([{...member,role:'member'}])
  assert.equal(code(await asStaff(complete,input)),'insufficient_scope')
  assert.equal((await state()).tasks.find(t=>t.id===task.id).completedAt,null)
  const fresh=await app.signIn(member.email)
  const assigned=await request('/api/buoy/tasks',{cookie:fresh})
  assert.equal(assigned.status,200)
  assert.ok((await assigned.json()).tasks.some(t=>t.ownerId===assignee.id&&t.completedBy?.startsWith('agent:fixture-reader:')))
  assert.equal((await request('/api/buoy/tasks/'+task.id+'/complete',{method:'POST',cookie:fresh,body:staff})).status,403)
  // Cover changes the handler without advancing the account revision.
  const covered=await open(app,await inspect(app,accountId))
  const prior=await inspect(app,accountId)
  assert.deepEqual(prior.completableTaskIds,[covered.id])
  await api('/people/'+assignee.id+'/away','POST',{coverId:owner,startsOn:dueDate,endsOn:dueDate})
  const changed=await inspect(app,accountId)
  assert.equal(changed.revision,prior.revision)
  assert.deepEqual(changed.completableTaskIds,[])
  assert.equal(code(await call(complete,finish(prior,covered.id))),'native_conflict')
  await assign(owner)
  await withdrawal(app)
 }finally{await app.close()}
}
