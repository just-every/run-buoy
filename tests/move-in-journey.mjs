import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {company,pages,plus} from '../fixtures/move-in/churnzero/company.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {importClient} from './import-door-client.mjs'
import {afterTheMove} from './move-in-after.mjs'
import {code,rpc} from './retention-fixture.mjs'
import {csvRows} from '../src/buoy/migrate/csv.ts'

const target=id=>'migration_'+createHash('sha256').update(JSON.stringify(['churnzero',id])).digest('hex').slice(0,40)
const columns={id:'ExternalId',name:'Name',renewalDate:'NextRenewalDate',noticeDays:'Cf/NoticeDays',renewalEvidence:'Cf/ContractReference',contractCurrency:'Cf/Currency'}
const relay='https://relay.example.test/mail'
/** Join the pages the way an agent would, checking that none is missing. */
function join(source){
 const joined={}
 for(const [file,page] of pages(source)){const entity=file.split('.')[0];(joined[entity]??=[]).push(...page.value)}
 const {Account,...rest}=joined
 return {accounts:Account,...rest}
}
const sum=(rows,currency)=>rows.filter(row=>row.currency===currency).reduce((all,row)=>all+Math.round(Number(row.amount)*100),0)

/** A company of 120 customers moves out of ChurnZero. An agent prepares and
 * proves the move, the owner approves one plan, and the open work goes on here. */
export async function moveInJourney({show=()=>{},clock=Date.now,scopes='',next}={}){
 const today=new Date().toISOString().slice(0,10),source=company(today),{truth}=source,mails=[]
 // One contact of the second customer has two addresses.
 source.collections.Contact[3].Email+='; zoe@home.example'
 const app=await pairedWorker({clock,mailSink:true,mailRelay:{url:relay,async fetch(request){mails.push(await request.json());return Response.json({messageId:'<m@relay.example.test>'},{status:202})}},
  bindings:()=>({MAIL_PROVIDER:'rer',MAIL_RELAY_URL:relay,MAIL_API_KEY:randomUUID()+randomUUID()})}),{api}=app
 try{
  const scope='import.plan import.read account.inspect account.contract task.create renewals.list renewals.update outreach.send'+scopes
  const call=async(name,args)=>rpc(app,await app.signed(scope),'tools/call',{name:'buoy.'+name,arguments:args})
  const done=answer=>{assert.equal(code(answer),undefined,JSON.stringify(answer.result?.content??answer.error));return answer.result.structuredContent}
  const said=answer=>JSON.parse(answer.result.content[0].text)
  const write=(name,args)=>call(name,{...args,idempotency_key:randomUUID()})
  const inspect=async id=>done(await call('account.inspect',{accountId:id}))
  const owner=importClient((path,options)=>app.request(path,{...options,headers:{...options?.headers,'x-buoy-import-source':'churnzero'}}),app.cookie)
  const plan=(data,extra={})=>write('import.plan',{source:'churnzero',format:'json',export:JSON.stringify(data),columns,timeZone:source.zone,...extra})
  // Each colleague opens their own sign-in mail. That step is theirs.
  const signIn=async email=>{
   assert.equal((await app.request('/auth/magic-link',{method:'POST',body:{email}})).status,202)
   const token=mails.findLast(mail=>mail.to.includes(email)&&mail.html.includes('/auth/confirm')).html.match(/token=([^"&]+)/)[1]
   const session=await app.request('/auth/confirm',{method:'POST',body:{token}})
   assert.equal(session.status,303)
   return session.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
  }
  const read=async()=>{
   const first=done(await call('import.read',{source:'churnzero'})),accounts=[...first.accounts]
   for(let {next}=first;next;){const page=done(await call('import.read',{source:'churnzero',after:next}));accounts.push(...page.accounts);next=page.next}
   return {...first,accounts}
  }

  // Look first. A date without its time zone is refused, and nothing is applied.
  const blind=done(await plan(join(source),{timeZone:undefined}))
  assert.ok(blind.rejected.records.some(row=>/Give the time zone/.test(row.reason)))
  const waiting=await plan(join(source))
  assert.equal(code(waiting),'native_conflict');assert.match(said(waiting).next,/replacePlanId/)
  const raw=done(await plan(join(source),{replacePlanId:blind.planId}))
  show('first look',raw)
  assert.deepEqual(raw.customers,{new:118,changed:0,unchanged:0,absentButKept:0,editedHereAndKept:0})
  assert.deepEqual(raw.rejected.records.map(row=>row.record),['row-21','row-120','row-121','row-122','row-123','row-124'])
  assert.equal(raw.noticeNotConfirmed,2);assert.equal(raw.ownersNotHere,118)
  assert.equal((await api('/state')).accounts.length,0,'A plan changes nothing')

  // The agent drops the CRM's empty copy. The owner invites the team and gives the one missing date.
  await app.setTeam(source.collections.UserAccount.filter(user=>user.IsActive).map(user=>({id:'u'+user.Id,email:user.Email,role:'member',name:user.Name,invite:1})))
  for(const user of source.collections.UserAccount)if(user.IsActive)await signIn(user.Email)
  const missing=plus(today,200)
  const ready=()=>{
   const data=join(source)
   data.accounts=data.accounts.filter(row=>row.Id!==41999)
   Object.assign(data.accounts.find(row=>row.ExternalId==='NL-1120'),{NextRenewalDate:missing+'T00:00:00Z','Cf/ContractReference':'Renewal date confirmed by the owner from the signed order'})
   return data
  }
  Object.assign(truth.at(-1),{renewal:missing})
  const reviewed=done(await plan(ready(),{replacePlanId:raw.planId}))
  assert.equal(reviewed.customers.new,120);assert.equal(reviewed.ownersNotHere,5,'One former colleague still holds five accounts')
  // The owner's one decision: the exact plan the review link opens.
  const review=await owner.planUpload(new URL(reviewed.reviewUrl).searchParams.get('upload'))
  assert.equal(review.fingerprint,reviewed.fingerprint);assert.equal(review.created,false)
  // What the owner reads before the yes: every customer by name, with the date and notice that arrive.
  const words=review.sourceReview.customers
  assert.equal(Object.values(words).filter(text=>/ · asked for no mail: \S/.test(text)).length,1)
  assert.deepEqual(Object.entries(words).map(([id,text])=>[id,...text.split(' · ').slice(0,3)]).sort(),
   truth.map(row=>[row.externalId,row.name,'last day '+row.renewal,row.notice===null?'notice period not confirmed':row.notice+(row.notice===1?' day':' days')+' notice']).sort())
  await owner.apply(review)

  // What arrived equals what was there.
  const moved=await read(),{totals}=moved
  show('totals after approval',{applied:moved.applied,totals})
  assert.equal(moved.applied.unchangedSinceImport,true)
  assert.equal(moved.accounts.length,120)
  const byId=new Map(moved.accounts.map(row=>[row.sourceId,row]))
  for(const row of truth){
   const here=byId.get(row.externalId)
   assert.deepEqual([here.name,here.renewalDate,here.noticeDays,here.healthScore,here.contract],[row.name,row.renewal,row.notice,row.score,{amount:row.amount,currency:row.currency,startDate:row.start}],row.externalId)
  }
  for(const {currency,total} of totals.amounts)assert.equal(Math.round(Number(total)*100),sum(truth,currency),String(currency))
  assert.deepEqual([totals.contacts,totals.askedForNoMail,totals.openWork,totals.notes,totals.playbooks,totals.withoutOwner,totals.noticeNotConfirmed],[240,1,24,22,4,5,2])

  // Undo leaves nothing behind, and the same export can come again.
  await owner.undo(review)
  assert.equal((await api('/state')).accounts.length,0);assert.deepEqual((await read()).totals.accounts,0)
  await owner.apply(await owner.planUpload(new URL(done(await plan(ready())).reviewUrl).searchParams.get('upload')))
  assert.deepEqual((await read()).totals,totals)

  // The old product stays in charge until its last export. A late change catches up.
  const [first]=source.collections.Account,late=source.collections.Contact.find(row=>row.AccountId===40007)
  late.MarketingEmailUnsubscribed=true;first.NextRenewalDate=plus(today,6)+'T00:00:00Z'
  const last=done(await plan(ready()))
  assert.equal(last.updatesEarlierImport,true)
  assert.deepEqual(last.customers,{new:0,changed:2,unchanged:118,absentButKept:0,editedHereAndKept:0})
  await owner.apply(last)
  const final=await read()
  show('totals after the last export',final.totals)
  assert.equal(final.totals.askedForNoMail,2)
  assert.equal(final.accounts.find(row=>row.sourceId==='NL-1001').renewalDate,plus(today,6))

  // Open work goes on, once, with the person who had it.
  for(const account of final.accounts.filter(row=>row.openWork)){
   let {revision,moveIn}=await inspect(account.id)
   for(const item of moveIn.openWork){
    const args={accountId:account.id,openWorkId:item.id,title:item.title,dueDate:item.dueDate}
    done(await write('task.create',{...args,accountRevision:revision}));({revision}=await inspect(account.id))
    if(account.sourceId==='NL-1001'){
     const twice=await write('task.create',{...args,accountRevision:revision})
     assert.equal(code(twice),'native_conflict');assert.match(said(twice).message,/already here/)
    }
   }
  }
  assert.equal((await read()).totals.openWorkHere,24)
  // It is theirs to finish too, and nobody else's.
  const {tasks,people:here}=await api('/state'),active=source.collections.UserAccount.filter(user=>user.IsActive)
  const holder=task=>active.find(user=>user.Name===here.find(row=>row.id===task.ownerId)?.displayName),carried=tasks.find(holder),their=holder(carried).Email
  const finish=async email=>(await app.request('/api/buoy/tasks/'+carried.id+'/complete',{method:'POST',cookie:await signIn(email),body:{outcome:'Done',evidence:'Phone call'}})).status
  const other=active.find(user=>user.Email!==their).Email
  assert.equal(await finish(other),403);assert.equal(await finish(their),200)
  const listed=done(await call('renewals.list',{cohort:{metric:'worklist',from:today,to:plus(today,31)}})).cohort.rows
  assert.deepEqual(listed.filter(row=>row.dueOn<plus(today,31)).map(row=>row.dueOn).sort(),[plus(today,6),...truth.slice(1,6).map(row=>row.renewal)])
  // Later terms are listed too, exactly when their last notice day falls in the coming week.
  assert.deepEqual(listed.filter(row=>row.dueOn>=plus(today,31)).map(row=>row.accountId).sort(),
   final.accounts.filter(({renewalDate,noticeDays})=>renewalDate>=plus(today,31)&&noticeDays&&plus(renewalDate,-noticeDays)>=today&&plus(renewalDate,-noticeDays)<=plus(today,7)).map(item=>item.id).sort())
  for(const row of listed)assert.equal(row.noticeDeadline,plus(row.dueOn,-final.accounts.find(item=>item.id===row.accountId).noticeDays))
  const people=new Map((await api('/state')).people.map(row=>[row.id,row.displayName])),call1=(await api('/state')).tasks.find(row=>row.title==='Call Maja, do not write')
  assert.equal(people.get(call1.ownerId),'Tomás Reyes');assert.equal(call1.dueDate,plus(today,2))
  // The old product reminded the colleague of this call. Someone still has to.
  await app.scheduled('0 * * * *',Date.parse(plus(today,1)+'T12:00:00Z'))
  assert.ok(mails.some(mail=>mail.to.includes('tomas@nordlicht.example')&&/^Due .*: Call Maja, do not write$/.test(mail.subject)),'The colleague who has the work is reminded')

  // She asked the old product for no mail. A permission recorded here does not undo that.
  for(const [key,label] of [['email','Email address'],['renewal_outreach','Permitted renewal and template']])await api('/customer-fields','POST',{key,label,type:'text'})
  await api('/outreach','PUT',{renewals:true,playbooks:false,templates:{'check-in':{subject:'Your renewal',body:'Your term ends {{account.renewalDate}}.\nNordlicht, 1 Quay Road'}}})
  /** Everything a renewal mail needs: confirmed terms, a risk and a permission. */
  const permit=async(row,name,email)=>{
   const id=target(row.externalId),{revision}=await inspect(id)
   done(await write('account.contract',{accountId:id,accountRevision:revision,contract:{currency:'EUR',contractStart:plus(row.renewal,-365),contractEnd:row.renewal,
    lines:[{product:'Service',quantity:1,amountMinor:384000,frequency:'annual',entitlements:'As ordered'}],source:{reference:row.reference,confirmedOn:today}}}))
   const renewal=(await api('/renewals')).records.find(item=>item.accountId===id)
   // A renewal without any risk still needs someone to ask the customer.
   const next=args=>inspect(id).then(({revision})=>write('task.create',{accountId:id,accountRevision:revision,title:'Ask for the signed order',dueDate:today,...args}))
   if(id===target(truth[1].externalId))assert.equal(code(await next({})),'native_conflict')
   const step=done(await next({renewalId:renewal.id}))
   const listed=(await api('/state')).tasks.find(task=>task.id===step.id)
   assert.deepEqual([listed.type,listed.renewalId],['renewal',renewal.id],'The step shows on the page of its renewal')
   await api('/renewals/'+renewal.id,'PUT',{revision:renewal.revision,stage:renewal.stage,ownerId:null,forecast:'at-risk',riskReasons:['Usage down since the reorganisation']})
   const made=await api('/customer-people','POST',{kind:'contact',name,accountIds:[id],source:'Account page'})
   const person=(await api('/customer-people')).records.find(item=>item.id===made.id)
   await api('/customer-people/'+made.id+'/fields','PUT',{revision:person.revision,values:{email,renewal_outreach:renewal.id+':check-in'},sourceAccountId:id,source:'Account page'})
   return renewal.id
  }
  const permission=async renewalId=>{
   const resource=JSON.parse((await rpc(app,await app.signed(scope),'resources/read',{uri:'buoy://renewals/'+renewalId})).result.contents[0].text),[found]=resource.outreach.permissions
   assert.equal(resource.outreach.permit.page,app.origin+'/app/renewals?renewal='+renewalId+'#renewal-permission')
   return {blocked:found.blocked,send:()=>write('outreach.send',{renewalId,renewalRevision:resource.revision,contactRevision:found.contactRevision,template:found.template,templateRevision:found.templateRevision})}
  }
  const asked=await permission(await permit(truth[1],'M. Sorensen','M.Sorensen@advisor.example'))
  assert.match(asked.blocked,/asked for no more/)
  // Without an exchange rate a euro amount is unknown in dollars, not the smallest.
  const unrated=done(await call('renewals.list',{cohort:{metric:'worklist',from:today,to:plus(today,60)}})).cohort
  assert.match(unrated.reason,/no exchange rate is entered for EUR/)
  // A last notice day of this week leads, the nearest first.
  const places=unrated.rows.map(row=>[row.priority,row.signals.some(({kind})=>kind==='notice-ends')?row.noticeDeadline:'9999',row.daysLeft])
  assert.deepEqual(places,places.toSorted((a,b)=>a[0]-b[0]||a[1].localeCompare(b[1])||a[2]-b[2]))
  assert.ok(places.some(([,notice])=>notice!=='9999')&&places.some(([priority,notice])=>priority===1&&notice==='9999'))
  const refused=await asked.send()
  show('mail to the person who said stop',said(refused))
  assert.equal(code(refused),'native_conflict');assert.ok(!mails.some(mail=>mail.to.includes('advisor.example')))
  // The person who knows the customer records who may get the message, without field keys or JSON.
  const theirs=(await api('/renewals')).records.find(row=>row.accountId===target(truth[1].externalId)),page='/app/renewals?renewal='+theirs.id
  const record=person=>app.dispatch(new Request(app.origin+'/app/renewals',{method:'POST',headers:{origin:app.origin,cookie:app.cookie},
   body:new URLSearchParams({action:'renewal-permission',renewalId:theirs.id,template:'review',source:'Asked for it on the phone',...person})}))
  // One choice for each address, and room for a person who did not come over.
  const form=await (await app.request(page,{cookie:app.cookie})).text(),choices=[...form.matchAll(/<option value="(\[[^"]+\])"/g)].map(([,value])=>value.replaceAll('&quot;','"'))
  assert.deepEqual(choices.map(value=>JSON.parse(value)[1]),['kontakt1@nl-1002.example','zoe@home.example'])
  assert.match(form,/id="renewal-permission"[^]+Someone else, named below[^]+name="email" type="email"/)
  assert.match(await (await record({person:choices[1],name:'Ida Holm'})).text(),/not both/)
  assert.match(await (await record({name:'M. Sorensen',email:'m.sorensen@advisor.example'})).text(),/asked for no mail/)
  for(const time of ['first','repeated'])assert.equal((await record({person:JSON.stringify(['Ida Holm','ida.holm@buyer.example'])})).status,303,time)
  const ida=(await api('/customer-people')).records.filter(person=>person.name==='Ida Holm')
  assert.deepEqual(ida.map(({accountIds,values:{email,renewal_outreach}})=>[accountIds,{email,renewal_outreach}]),[[[theirs.accountId],{email:'ida.holm@buyer.example',renewal_outreach:theirs.id+':review'}]])
  // The way out: every customer, and nobody who asked for no mail loses that.
  const file=async(name,cookie=app.cookie)=>app.request('/api/buoy/company-files/'+name+'.csv',{cookie}),rows=async name=>csvRows(await (await file(name)).text())
  const [customers,contacts,work]=await Promise.all(['customers','people','work','renewals','notes'].map(rows)),stopped=contacts.filter(row=>/sorensen/i.test(row[3]))
  assert.equal(customers.length-1,(await api('/state')).accounts.length)
  assert.equal(new Set(customers.slice(1).map(row=>row[0])).size,customers.length-1)
  assert.ok(stopped.length&&stopped.every(row=>row[4]==='yes'),'The request for no mail goes along')
  assert.equal(contacts.find(row=>row[3]==='ida.holm@buyer.example')[4],'no')
  assert.ok(work.some(row=>row[5].startsWith('open')))
  const contracts=await rows('contracts'),running=new Set(contracts.filter(row=>row[4]==='in force').map(row=>row[0]))
  assert.deepEqual(customers.filter(row=>row[2]==='in force').map(row=>row[0]).toSorted(),[...running].toSorted());assert.ok(running.size)
  assert.equal((await file('messages')).status,200)
  assert.equal((await file('customers',null)).status,401)
  assert.equal((await file('constructor')).status,404)
  await afterTheMove({app,api,signIn,call,done,said,write,plan,ready,read,inspect,owner,target,truth,today,mails,permit,permission,columns})
  await next?.({app,api,call,done,said,write,inspect,read,target,source,today,truth})
 }finally{await app.close()}
}
if(process.argv[2]==='--show')await moveInJourney({show:(title,value)=>console.log('\n## '+title+'\n'+JSON.stringify(value,null,1))})
