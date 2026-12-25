import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {csvRows} from '../src/buoy/migrate/csv.ts'
import {pairedWorker} from './cohort-journey.mjs'
import {importClient} from './import-door-client.mjs'
import {code,rpc} from './retention-fixture.mjs'

const heading='No.,Company,Last day,Notice,Contact,Email,No mail,Per year,Money,Remarks,Seats,Ours,No surveys\n'
const columns={id:'No.',name:'Company',renewalDate:'Last day',noticeDays:'Notice',contactName:'Contact',contactEmail:'Email',askedForNoMail:'No mail',askedForNoSurveys:'No surveys',contractAmount:'Per year',contractCurrency:'Money',note:'Remarks',ownerEmail:'Ours'}
const sheet=heading+
 '1,Harbour Vets,31/03/2027,30,Mira Holt,Mira@harbour.example,,1200.50,eur,"Mira Holt asked for a call, twice",4,Owner@Example.test,true\n'+
 '2,Stone Dental,30/06/2027,,Oren Pike,oren@stone.example,TRUE,900,EUR,,2,,\n'+
 '3,Phone Only,31/07/2027,60,Lena Marsh,,true,300,EUR,Never write,1,,\n'+
 '4,No Date,,30,Pia Reed,pia@nodate.example,true,100,GBP,,1,,\n'+
 '5,No Person,31/08/2027,0,,,false,50,GBP,,1,Tess@Example.test,\n'
const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10)

/** A company comes from a sheet. Its people, prices, remarks and every wish for no mail come along. */
export async function sheetJourney(){
 const app=await pairedWorker({clock:Date.now,mailSink:true})
 try{
  const scope='import.plan import.read account.inspect account.contract renewals.list renewals.update stops:read'
  const call=async(name,args)=>rpc(app,await app.signed(scope),'tools/call',{name:'buoy.'+name,arguments:args})
  const done=answer=>{assert.equal(code(answer),undefined,JSON.stringify(answer.result?.content??answer.error));return answer.result.structuredContent}
  const plan=(text,mapping=columns)=>call('import.plan',{source:'csv',format:'csv',export:text,columns:mapping,dateOrder:'day-first',idempotency_key:randomUUID()})
  const owner=importClient((path,options)=>app.request(path,{...options,headers:{...options?.headers,'x-buoy-import-source':'csv'}}),app.cookie)

  // A contact without the no-mail column could be written to against their wish.
  const {askedForNoMail:_,...without}=columns
  assert.match(JSON.stringify((await plan(sheet,without)).result.content),/Map askedForNoMail together with a contact/)
  assert.match(JSON.stringify((await plan(sheet.replace(',TRUE,',',please not,'))).result.content),/No mail must be true or false/)

  const planned=done(await plan(sheet))
  assert.deepEqual([planned.customers.new,planned.rejected.count,planned.noticeNotConfirmed],[4,1,1])
  assert.match(planned.rejected.records[0].reason,/^No Date: The source has no date here/,'Nobody finds a customer by the number of a row')
  assert.deepEqual(planned.carried.map(({collection,count,brought})=>[collection,count,brought]),[['Contact',4,3]])
  assert.deepEqual(planned.notCarried,[{field:'Seats',records:4}])
  const lift=async email=>(await app.request('/api/buoy/outreach/lift',{method:'POST',cookie:app.cookie,body:{email,confirmed:true}})).status
  const review=await owner.planUpload(new URL(planned.reviewUrl).searchParams.get('upload'))
  const words=Object.values(review.sourceReview.customers)
  assert.deepEqual(words.flatMap(text=>/ · asked for no mail: ([^·]+?)(?: ·|$)/.exec(text)?.[1]??[]),['Oren Pike','Lena Marsh'],'The owner reads who asked for no mail before the yes')
  assert.equal(words[0],'Harbour Vets · last day 2027-03-31 · 30 days notice · owner@example.test · 1 contact · asked for no surveys: Mira Holt · 1 note')
  await owner.apply(review)

  const here=done(await call('import.read',{source:'csv'})),{totals}=here
  assert.deepEqual([totals.accounts,totals.contacts,totals.askedForNoMail,totals.notes],[4,3,2,2])
  assert.deepEqual(totals.amounts.map(({currency,total})=>[currency,total]).sort(),[['EUR','2400.50'],['GBP','50']])
  const harbour=here.accounts.find(row=>row.name==='Harbour Vets'),{moveIn}=done(await call('account.inspect',{accountId:harbour.id}))
  assert.deepEqual(moveIn.contacts,[{id:'1',name:'Mira Holt',email:'mira@harbour.example',mail:'not-stopped',surveys:'stopped'}])
  // Her address and her name, apart from the requests for no mail below.
  assert.equal(await app.db.prepare('SELECT count(*) AS n FROM buoy_survey_stops').first('n'),2)
  assert.equal(moveIn.notes[0].text,'Mira Holt asked for a call, twice')
  // The colleague the sheet names looks after the customer, so their agent can work the renewal.
  assert.equal(totals.withoutOwner,3);assert.ok(harbour.ownerId)
  done(await call('account.contract',{accountId:harbour.id,accountRevision:harbour.revision,idempotency_key:randomUUID(),contract:{currency:'EUR',contractStart:'2026-04-01',contractEnd:'2027-03-31',
   lines:[{product:'Reminders',quantity:4,amountMinor:120050,frequency:'annual',entitlements:'Four seats'}],source:{reference:'Signed order in the drawer',confirmedOn:'2026-04-01'}}}))
  const {id:renewalId}=(await app.api('/renewals')).records.find(row=>row.accountId===harbour.id)
  const view=JSON.parse((await rpc(app,await app.signed(scope),'resources/read',{uri:'buoy://renewals/'+renewalId})).result.contents[0].text)
  done(await call('renewals.update',{accountId:harbour.id,accountRevision:view.pipelineUpdate.accountRevision,renewalId,renewalRevision:view.revision,sourceVersionId:view.sourceVersionId,settingsRevision:view.pipelineUpdate.settingsRevision,
   pipeline:{stage:view.stage,forecast:'at-risk',riskReasons:['Asked for a call twice and got none']},idempotency_key:randomUUID()}))
  // The sheet named a colleague who signs in only now. Within the hour the customers are theirs, and stay so until a person says otherwise.
  const theirs=async()=>(await app.api('/state')).accounts.find(row=>row.name==='No Person')
  const {settings}=await app.api('/renewals'),waiting=await theirs()
  assert.equal(waiting.ownerId,null)
  await app.api('/renewals/settings','PUT',{revision:settings.revision,stages:settings.stages,leadDays:365})
  await app.api('/accounts/'+waiting.id+'/contract','POST',{revision:waiting.revision,contract:{currency:'GBP',contractStart:'2026-09-01',contractEnd:'2027-08-31',
   lines:[{product:'Reminders',quantity:1,amountMinor:5000,frequency:'annual',entitlements:'One seat'}],source:{reference:'Signed order',confirmedOn:'2026-09-01'}}})
  // Somebody here takes this renewal over meanwhile, and a second paper is recorded beside it.
  const theirRenewals=async()=>(await app.api('/renewals')).records.filter(row=>row.accountId===waiting.id)
  const stage=settings.stages[1],[taken]=await theirRenewals(),paper={currency:'GBP',contractStart:'2027-09-01',contractEnd:'2027-10-31',
   lines:[{product:'Reminders',quantity:1,amountMinor:5000,frequency:'annual',entitlements:'One seat'}],source:{reference:'Second order',confirmedOn:'2026-09-01'}}
  await app.api('/renewals/'+taken.id,'PUT',{revision:taken.revision,stage,ownerId:harbour.ownerId,forecast:'likely',riskReasons:['Wants fewer seats']})
  const record=async extra=>app.api('/accounts/'+waiting.id+'/contract','POST',{revision:(await theirs()).revision,contract:{...paper,...extra}})
  await record()
  // An outcome is prepared for the second one before its colleague is here. It still waits for its yes once they are.
  const second=(await theirRenewals()).find(row=>row.id!==taken.id)
  const {id:outcomeId}=await app.api('/proposals','POST',{accountId:waiting.id,kind:'renewal',payload:{outcome:'deferred',reason:'They decide in spring',evidence:'Phone call',renewalId:second.id,resultArrMinor:second.expectedArrMinor}})
  const prepared=async()=>(await app.api('/state')).proposals.find(row=>row.id===outcomeId)
  assert.ok((await prepared()).approval)
  await app.setTeam([{id:'tess',role:'member',name:'Tess Nolan',email:'tess@example.test',invite:1}])
  await app.scheduled('0 * * * *',Date.now())
  assert.equal((await theirs()).ownerId,null,'An invitation alone gives nobody a customer')
  const tessCookie=await app.signIn('tess@example.test')
  await app.scheduled('0 * * * *',Date.now())
  const {ownerId:tess}=await theirs(),worked=async()=>(await theirRenewals()).map(row=>[row.ownerId,row.stage,row.forecast])
  assert.ok(tess);assert.deepEqual(await worked(),[[harbour.ownerId,stage,'likely'],[tess,settings.stages[0],'not-judged']],'A renewal that a colleague took over stays theirs')
  const asked=await prepared();assert.equal(asked.status,'prepared');assert.ok(asked.approval,'Being given an owner takes no prepared outcome away')
  // The second paper turns out to correct the first. The two become one, and being given an owner is no later judgement than what was said about it.
  await record({corrects:'2026-09-01'});await app.scheduled('0 * * * *',Date.now())
  assert.deepEqual(await worked(),[[harbour.ownerId,stage,'likely']])
  await app.api('/accounts/'+waiting.id+'/owner','PUT',{ownerId:harbour.ownerId})
  await app.scheduled('0 * * * *',Date.now())
  assert.equal((await theirs()).ownerId,harbour.ownerId)
  // The sheet goes on being kept. A customer worked on here stays, and both the agent and the owner read what the sheet has otherwise.
  const same=done(await plan(sheet))
  assert.deepEqual([same.state,same.reviewUrl,same.customers.unchanged,done(await call('import.read',{source:'csv'})).waiting],['nothing-new',null,4,null],'The same sheet leaves nothing to approve and nothing waiting')
  const corrected=sheet.replace('a call, twice','a visit'),kept=done(await plan(corrected))
  assert.deepEqual([kept.state,kept.kept.exportSays],['nothing-new',[{record:kept.kept.editedHere[0],differs:['note: Mira Holt asked for a visit (here: Mira Holt asked for a call, twice)']}]],'A change that stays out leaves nothing to approve either')
  const changed=done(await plan(corrected.replace(',900,EUR',',950,EUR')))
  assert.deepEqual([changed.state,changed.customers.changed,changed.kept.exportSays],['waiting-for-owner',1,kept.kept.exportSays])
  const again=await owner.planUpload(new URL(changed.reviewUrl).searchParams.get('upload'))
  assert.equal(again.sourceReview.customers[changed.kept.editedHere[0]],'Harbour Vets · worked on here since, so nothing changes · the export says otherwise: note: Mira Holt asked for a visit (here: Mira Holt asked for a call, twice)')
  // The wish stays stopped, for a customer who did not arrive as well. Two addresses and two names.
  assert.equal(await app.db.prepare("SELECT count(*) AS n FROM buoy_mail_optouts WHERE iif(json_valid(reason),json_extract(reason,'$.from'),reason)='moved-in'").first('n'),4)
  // The company's other tools hear of it from the agent: the address Buoy holds by its own name, the others by their number.
  const heard=done(await call('stops.read',{}))
  assert.deepEqual([heard.stops.map(({email,said_to})=>[email,said_to]),heard.address_unknown],[[['oren@stone.example','The product used before Buoy']],1])
  const stone=here.accounts.find(row=>row.name==='Stone Dental')
  await app.api('/accounts/'+stone.id+'/contract','POST',{revision:stone.revision,contract:{currency:'EUR',contractStart:day(-335),contractEnd:day(30),
   lines:[{product:'Reminders',quantity:2,amountMinor:90000,frequency:'annual',entitlements:'Two seats'}],source:{reference:'Signed order in the drawer',confirmedOn:day(-335)}}})
  const term=(await app.api('/renewals')).records.find(row=>row.accountId===stone.id)
  const allow=async()=>(await app.request('/api/buoy/renewals/'+term.id+'/permission',{method:'POST',cookie:app.cookie,body:{name:'Oren Pike',email:'oren@stone.example',template:'check-in',source:'Phone call'}})).status
  assert.equal(await allow(),409)
  assert.deepEqual([await lift('oren@stone.example'),await lift('pia@nodate.example'),await lift('mira@harbour.example')],[200,200,404])
  // The yes covers the person as the sheet names them, not the address alone.
  assert.equal(await allow(),201)
  // The same sheet still carries what the owner lifted. It has no day for that, so the yes given here stays, and the plan says whose.
  const asks=done(await call('import.plan',{source:'csv',format:'csv',export:sheet,columns,dateOrder:'day-first',replacePlanId:changed.planId,idempotency_key:randomUUID()}))
  assert.deepEqual([asks.state,asks.customers.unchanged,asks.kept.mailAgain.map(({contact})=>contact)],['nothing-new',4,['Oren Pike']])
  // A column more in the sheet is no difference for the three customers worked on here.
  const wider=done(await plan(sheet.trim().split('\n').map((line,index)=>line+(index?',blue':',Colour')).join('\n')))
  assert.deepEqual(wider.kept.exportSays.map(({differs})=>differs),[[],[],[]])
  const once=await owner.planUpload(new URL(wider.reviewUrl).searchParams.get('upload'))
  assert.match(once.sourceReview.customers[wider.kept.mailAgain[0].record],/nothing changes · asked for mail again here, so that yes stays: Oren Pike · the export says the same/)
  await owner.apply(once)
  const contactOf=async id=>done(await call('account.inspect',{accountId:id})).moveIn.contacts[0].mail,people=async name=>csvRows(await (await app.request('/api/buoy/company-files/people.csv',{cookie:app.cookie})).text()).filter(row=>row.includes(name)).map(row=>row.at(-3))
  assert.deepEqual([await allow(),await contactOf(stone.id),await people('Oren Pike'),await people('Lena Marsh')],[201,'not-stopped',['no'],['yes']],'Applied, the sheet does not take the yes back')
  // A wish for no mail holds for a customer worked on here too, and the owner reads that. Only the row without a date is left out.
  const wish=done(await plan(sheet.replace('Mira@harbour.example,,','Mira@harbour.example,true,')))
  assert.deepEqual([wish.state,wish.rejected.count],['waiting-for-owner',1])
  assert.match((await owner.planUpload(new URL(wish.reviewUrl).searchParams.get('upload'))).sourceReview.customers[changed.kept.editedHere[0]],/nothing changes, except that a wish for no mail holds · the export says otherwise: contact: .*asked for no mail/)
  // Back to a sheet: the price that only the sheet had leaves with the customer.
  const [head,...customers]=csvRows(await (await app.request('/api/buoy/company-files/customers.csv',{cookie:app.cookie})).text())
  assert.deepEqual(customers.map(row=>['Customer','Contract amount there','Currency there'].map(name=>row[head.indexOf(name)])).filter(row=>row[1]).sort(),
   [['Harbour Vets','1200.50','EUR'],['No Person','50','GBP'],['Phone Only','300','EUR'],['Stone Dental','900','EUR']])
  // Mira says it on the phone, before any message. The colleague who hears it records it, and the owner cannot permit a mail any more.
  const told=(name,email,cookie=tessCookie)=>app.request('/api/buoy/accounts/'+harbour.id+'/no-mail',{method:'POST',cookie,body:{name,email}})
  assert.equal((await told('Mira Holt','two@x.example, three@x.example')).status,400)
  assert.equal((await told('mira holt','')).status,201)
  assert.equal(await contactOf(harbour.id),'stopped')
  // It is a stop like any other: the other tools hear of it with its day, and said again it is news again. A name alone is not one more address.
  const phoned=done(await call('stops.read',{since:heard.mark}))
  assert.deepEqual([phoned.stops.map(({email,at,said_to})=>[email,at.slice(0,10),said_to]),phoned.address_unknown],[[['mira@harbour.example',day(0),'Buoy, told to a colleague']],0])
  assert.equal((await told('Mira Holt','')).status,201)
  assert.deepEqual(done(await call('stops.read',{since:phoned.mark})).stops.map(row=>[row.email,row.at>phoned.stops[0].at]),[['mira@harbour.example',true]])
  assert.match(await (await app.request('/app/accounts/'+harbour.id,{cookie:tessCookie})).text(),/Mira Holt · mira@harbour\.example · <strong>Asked for no mail<\/strong>/)
  const permit=(name,email)=>app.request('/api/buoy/renewals/'+renewalId+'/permission',{method:'POST',cookie:app.cookie,body:{name,email,template:'check-in',source:'Mail of today'}})
  for(const [name,email] of [['Mira Holt','new@harbour.example'],['Reception','mira@harbour.example']])assert.equal((await permit(name,email)).status,409,name)
  assert.equal(await lift('mira@harbour.example'),404,'Only a request from the previous product can be lifted')
  // Someone recorded in Buoy is stopped by name as well, with their address. A name nobody has here is said to be unknown.
  assert.equal((await permit('Ruth Amery','ruth@harbour.example')).status,201)
  assert.equal((await told('Ruth','')).status,400)
  assert.equal((await told('Ruth Amery','')).status,201)
  assert.equal((await permit('Reception','ruth@harbour.example')).status,409)
  // Half a name is enough with the address: the person it belongs to is stopped under their own name, at any address.
  assert.equal((await permit('Ivar Lund','ivar@harbour.example')).status,201)
  assert.equal((await told('Ivar','ivar@harbour.example')).status,201)
  assert.equal((await permit('Ivar Lund','lund@harbour.example')).status,409)

  // A person who asks to be erased leaves with the contact, and the words about them, that came from the sheet.
  // A search by name or address finds them on their account until then.
  const found=async q=>(await app.api('/search?q='+encodeURIComponent(q))).results.filter(row=>row.kind==='account').map(row=>row.id)
  assert.deepEqual([await found('mira holt'),await found('mira@harbour.example')],[[harbour.id],[harbour.id]])
  assert.match(await (await app.request('/app/accounts/'+harbour.id,{cookie:app.cookie})).text(),/To erase one of them, the owner first records them under <a href="\/app\/customer-people">/)
  await app.api('/customer-people','POST',{kind:'contact',name:'Mira Holt',accountIds:[harbour.id],source:'Phone call'})
  await app.api('/proposals','POST',{accountId:harbour.id,kind:'renewal',payload:{outcome:'deferred',reason:'Call them back first',evidence:'Phone call'}})
  const mira=(await app.api('/customer-people')).records.find(row=>row.name==='Mira Holt'),privacy='/customer-people/'+mira.id+'/privacy/',emails=[]
  const {matches,counts,fingerprint}=await app.api(privacy+'preview','POST',{revision:mira.revision,emails})
  assert.deepEqual([counts.movedInContacts,matches.map(m=>[m.recordKind,m.path,m.after])],[1,['proposal','account'].map(kind=>[kind+'-source','moveIn.notes.0.text','[redacted] asked for a call, twice'])])
  const request={verificationMethod:'verified-offline',receivedDate:day(0),requesterReference:randomUUID()},yes={revision:mira.revision,confirmation:mira.name,request}
  assert.deepEqual((await app.api(privacy+'export','POST',yes)).records.movedInContacts.map(row=>row.email),['mira@harbour.example'])
  await app.api(privacy+'erase','POST',{...yes,fingerprint,emails,redactions:matches.map(m=>m.id)})
  const left=done(await call('account.inspect',{accountId:harbour.id})).moveIn
  assert.deepEqual([left.contacts,left.notes[0].text],[[],'[redacted] asked for a call, twice'])
  assert.equal(await app.db.prepare("SELECT (SELECT count(*) FROM buoy_accounts WHERE document LIKE '%mira%')+(SELECT count(*) FROM buoy_proposals WHERE snapshot LIKE '%mira%') AS n").first('n'),0)
  assert.deepEqual(await found('mira@harbour.example'),[])
  // Her stop and her wish for no surveys stay, and the same sheet loaded again does not bring her back.
  assert.equal((await permit('Mira Holt','mira@harbour.example')).status,409)
  assert.equal(await app.db.prepare('SELECT count(*) AS n FROM buoy_survey_stops').first('n'),2)
  assert.equal((await app.request('/api/buoy/accounts/'+stone.id+'/no-mail',{method:'POST',cookie:app.cookie,body:{name:'Oren Pike',email:''}})).status,201)
  const later=done(await call('import.plan',{source:'csv',format:'csv',export:corrected.replace(',900,EUR',',950,EUR'),columns,dateOrder:'day-first',replacePlanId:wish.planId,idempotency_key:randomUUID()}))
  assert.equal(later.state,'waiting-for-owner');assert.ok(later.kept.editedHere.includes(changed.kept.editedHere[0]))
  // Oren said stop again after the yes, so neither the agent nor the owner reads that the yes stands.
  assert.equal(later.kept.mailAgain,undefined)
  const latest=await owner.planUpload(new URL(later.reviewUrl).searchParams.get('upload'))
  assert.doesNotMatch(JSON.stringify(latest.sourceReview.customers),/asked for mail again/)
  await owner.apply(latest)
  const after=done(await call('account.inspect',{accountId:harbour.id})).moveIn
  assert.deepEqual([after.contacts,after.notes[0].text],[[],'[redacted] asked for a call, twice'])
 }finally{await app.close()}
}
