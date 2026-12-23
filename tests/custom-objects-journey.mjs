import assert from 'node:assert/strict'
import {importClient} from './import-door-client.mjs'
import {startWorker} from './worker.mjs'

export const productInstance = {
 name:'Product Instance',
 fields:[
  {key:'environment',label:'Environment',type:'picklist',options:['Production','Staging','Development']},
  {key:'active_seats',label:'Active seats',type:'number'},
  {key:'last_deploy',label:'Last deploy date',type:'date'},
 ],
}

const account=(id,name)=>({id,name,renewalDate:'2027-03-31',noticeDays:30,renewalEvidence:'Customer-confirmed contract',billing:null,support:null})

export async function customObjectFixture(app) {
 const call=(path,method='GET',body,cookie=app.cookie)=>app.request('/api/buoy'+path,{method,body,cookie})
 const json=async (response,status=200)=>{assert.equal(response.status,status,await response.clone().text());return response.json()}
 const own='instance-csm-book',outside='instance-other-book'
 const email='instance-csm@example.test'
 assert.equal((await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email,displayName:'Instance CSM',role:'member'}})).status,202)
 const csm=await app.signIn(email)
 const personId=(await json(await call('/state','GET',undefined,csm))).operator.id
 await json(await call('/accounts','POST',account(own,'In-scope account')),201)
 await json(await call('/accounts','POST',account(outside,'Outside account')),201)
 await json(await call('/accounts/'+own+'/owner','PUT',{ownerId:personId}))
 const {revision}=await json(await call('/roles'))
 await json(await call('/roles/assignments','PUT',{revision,personId,roleId:'csm'}))
 const adminEmail='instance-admin@example.test'
 await json(await app.request('/auth/invite',{method:'POST',cookie:app.cookie,body:{email:adminEmail,displayName:'Instance admin',role:'admin'}}),202)
 const admin=await app.signIn(adminEmail)
 return {call,json,admin,csm,personId,own,outside}
}

export async function customObjectsJourney() {
 const app=await startWorker()
 try{
  const {call,json,admin,csm,personId,own,outside}=await customObjectFixture(app)
  assert.equal((await call('/custom-objects','POST',productInstance,csm)).status,403)
  assert.equal((await call('/custom-objects','POST',{...productInstance,fields:[productInstance.fields[0],productInstance.fields[0]]})).status,400)
  const definition=await json(await call('/custom-objects','POST',productInstance,admin),201)
  assert.deepEqual(definition.fields,productInstance.fields)
  const collection=id=>'/accounts/'+id+'/custom-objects'
  const save=(account,body,cookie=csm)=>call(collection(account)+'/'+definition.id,'PUT',body,cookie)
  const read=async (account,cookie=csm)=>(await json(await call(collection(account),'GET',undefined,cookie))).objects[0].records
  const first={externalId:'instance-1042',source:'Customer rollout confirmation',values:{environment:'Production',active_seats:12,last_deploy:'2026-11-27'}}
  assert.equal((await call(collection(own),'GET',undefined,'')).status,401)
  assert.equal((await save(own,{...first,externalId:''})).status,400)
  for(const values of [{environment:'Sandbox'},{active_seats:'12'},{last_deploy:'2026-02-30'},{unknown:true}]){
   assert.equal((await save(own,{...first,values:{...first.values,...values}})).status,400)
  }
  assert.deepEqual(await read(own),[])
  const created=await json(await save(own,first))
  const update={externalId:first.externalId,source:'Customer seat review',values:{active_seats:19}}
  const updated=await json(await save(own,update))
  assert.equal(updated.id,created.id)
  assert.equal(updated.revision,2)
  assert.deepEqual(await json(await save(own,update)),updated)
  assert.equal((await save(own,{...update,revision:created.revision,values:{active_seats:35}})).status,409)
  assert.equal((await save(own,{...update,values:{active_seats:23,last_deploy:'no date'}})).status,400)
  const records=await read(own)
  assert.equal(records.length,1)
  assert.equal(records[0].id,created.id)
  assert.equal(records[0].externalId,first.externalId)
  assert.deepEqual(records[0].values,{...first.values,active_seats:19})
  assert.equal(records[0].history.length,2)
  const [change,creation]=records[0].history
  assert.deepEqual(change.changes,[{key:'active_seats',oldValue:12,newValue:19}])
  assert.equal(change.actor,'person:'+personId)
  assert.equal(change.source,update.source)
  assert.ok(Date.parse(change.recordedAt))
  assert.equal(creation.source,first.source)
  assert.equal(creation.changes.length,3)
  assert.ok(creation.changes.every(value=>value.oldValue===null))
  const timeline=(await json(await call('/accounts/'+own+'/activity'))).records.filter(entry=>entry.kind.startsWith('custom-object'))
  assert.deepEqual(timeline.map(entry=>entry.kind).sort(),['custom-object-created','custom-object-updated'])
  assert.ok(timeline.every(entry=>entry.href.endsWith('#custom-object-record-'+created.id)))

  const secret={...first,externalId:'shared-instance-id',source:'Outside source reference',values:{active_seats:788}}
  const outsideRecord=await json(await save(outside,secret,app.cookie))
  assert.equal((await save(outside,{...secret,values:{active_seats:55}})).status,404)
  const denied=await call(collection(outside),'GET',undefined,csm)
  assert.equal(denied.status,404)
  assert.doesNotMatch(await denied.text(),/shared-instance-id|Outside source reference/)
  const page=await app.request('/app/accounts/'+outside,{cookie:csm})
  assert.equal(page.status,404)
  assert.doesNotMatch(await page.text(),/shared-instance-id|Outside source reference/)
  assert.deepEqual(await read(own),records)
  const sameId=await json(await save(own,{...first,externalId:secret.externalId}))
  assert.notEqual(sameId.id,outsideRecord.id,'Another account cannot reserve this account’s external ID')
  const [other]=await read(outside,app.cookie)
  assert.equal(other.id,outsideRecord.id)
  assert.deepEqual(other.values,secret.values)
  const scoped=await read(own)
  assert.equal(scoped.length,2)
  const shared=scoped[1]
  assert.equal(shared.history.length,1)
  const [event]=shared.history
  const recordedAt=new Date(event.recordedAt).toISOString()
  function assertOwnRecords(rows,id){
   assert.ok(rows.every(row=>row.id!==outsideRecord.id))
   assert.deepEqual(rows,[...records,{
    id,externalId:secret.externalId,revision:1,values:first.values,
    history:[{revision:1,actor:'person:'+personId,source:first.source,recordedAt,
     changes:Object.entries(first.values).map(([key,newValue])=>({key,oldValue:null,newValue}))}],
   }])
  }
  assertOwnRecords(scoped,sameId.id)

  // The outside seat count can occur inside a legitimate UUID. Check each leak independently.
  const collision='00000000-0000-4000-8000-29c78860d277'
  assertOwnRecords([...records,{...shared,id:collision}],collision)
  const leakedSeats=other.values.active_seats
  const leakedChange=key=>event.changes.map(change=>change.key==='active_seats'?{...change,[key]:leakedSeats}:change)
  for(const leak of [
   {id:other.id},
   {values:{...shared.values,active_seats:leakedSeats}},
   {history:[{...event,source:other.history[0].source}]},
   {history:[{...event,changes:leakedChange('oldValue')}]},
   {history:[{...event,changes:leakedChange('newValue')}]},
  ])assert.throws(()=>assertOwnRecords([...records,{...shared,...leak}],sameId.id),assert.AssertionError)
  await json(await call('/accounts/'+outside,'DELETE',{confirmation:'Outside account'}))
  assert.equal((await call(collection(outside),'GET',undefined,app.cookie)).status,404)
  assert.deepEqual(await json(await save(own,{...first,externalId:secret.externalId})),sameId)

  // A profile limited to a band of the yearly amount keeps the record and its other fields, without amounts or the source that may name them.
  const licence=await json(await call('/custom-objects','POST',{name:'Yearly licence',fields:[{key:'fee',label:'Fee',type:'currency'},{key:'seats',label:'Seats',type:'number'}]}),201)
  const put=(body,cookie)=>call(collection(own)+'/'+licence.id,'PUT',{externalId:'L-1',source:'Order at 99,887 USD',...body},cookie)
  await json(await put({values:{fee:{currency:'USD',amountMinor:9988700},seats:3}},app.cookie))
  const licences=async()=>(await json(await call(collection(own),'GET',undefined,csm))).objects.find(object=>object.id===licence.id)
  assert.equal((await licences()).records[0].values.fee.amountMinor,9988700)
  await json(await call('/roles/assignments','PUT',{revision:(await json(await call('/roles'))).revision,personId,roleId:'csm',commercial:'band'}))
  const banded=await licences(),[record]=banded.records
  assert.deepEqual([banded.fields.map(f=>f.key),record.values,record.history.map(h=>[h.source,h.changes.map(c=>c.key)])],[['seats'],{seats:3},[[null,['seats']]]])
  assert.doesNotMatch(await (await app.request('/app/accounts/'+own,{cookie:csm})).text(),/99,887|9988700/)
  assert.equal((await put({values:{fee:{currency:'USD',amountMinor:1}}},csm)).status,403)
  await json(await put({values:{seats:4}},csm))
  const [kept]=(await json(await call(collection(own)))).objects.find(object=>object.id===licence.id).records
  assert.deepEqual(kept.values,{fee:{currency:'USD',amountMinor:9988700},seats:4})

  const imported=account('custom-object-import','Imported account with custom object')
  const door=importClient(app.request,app.cookie)
  const plan=await door.plan({accounts:[imported]})
  await door.apply(plan)
  await json(await save(imported.id,first,app.cookie))
  assert.equal((await door.send('undo',{planId:plan.planId})).status,409,'Import undo preserves dependent custom object records')
  assert.equal((await read(imported.id,app.cookie))[0].externalId,first.externalId)

  const unsupportedId='custom-object-unsupported-import'
  const unsupported=await door.plan({accounts:[{...imported,id:unsupportedId,customObjects:[first]}]},true)
  assert.equal(unsupported.counts.rejected,1)
  assert.match(unsupported.rejected[0].reason,/accounts\[0\]\.customObjects is not supported/)
  assert.equal((await call(collection(unsupportedId),'GET',undefined,app.cookie)).status,404)
 }finally{await app.close()}
}
