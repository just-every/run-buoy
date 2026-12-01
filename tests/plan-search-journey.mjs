import assert from 'node:assert/strict'
import {planDependencies,planFixture} from './plan-fixture.mjs'

export async function planSearchJourney(){
 const f=await planFixture(),{api,app,accountId,other}=f
 try{
  const marker='Harbour rollout',dep=await planDependencies(f)
  const staff=await f.invited('plan-reader@example.test','Plan reader')
  await f.update(accountId,{name:marker+' account'})
  await api('/accounts/'+accountId+'/owner','PUT',{ownerId:staff.id})
  const plan=await f.save({name:marker+' pilot',objectives:[{...f.objectives[0],title:'Adopt the dispatch workflow'}],
   milestones:[{...dep.milestones[0],title:'Finish the 80%_review'}]})
  const second=await f.save({name:marker+' expansion'})
  const contact=await api('/customer-people','POST',{kind:'contact',name:'Other champion',accountIds:[other],source:'Customer directory'})
  const hidden=await api('/accounts/'+other+'/plans','POST',{...await f.body(),accountRevision:(await api('/state')).accounts.find(a=>a.id===other).revision,
   customerOwnerId:contact.id,name:marker+' embargo',objectives:[{...f.objectives[0],title:'Embargo objective'}],
   milestones:[{...dep.milestones[0],title:'Embargo milestone',outcomeId:dep.foreignOutcomeId}]})
  const find=(cookie,q,extra={})=>api('/search?'+new URLSearchParams({q,...extra}),'GET',undefined,{cookie})
  const grant=async(roleId,extra={})=>api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId:staff.id,roleId,...extra})
  const href='/app/accounts/'+accountId+'#success-plan-'+plan.id
  async function checkHit(cookie,term){
   const page=await find(cookie,term.toUpperCase())
   assert.deepEqual(page.results.map(r=>[r.kind,r.id,r.title,r.accountIds,r.href]),[['plan',plan.id,marker+' pilot',[accountId],href]])
   assert.ok(page.results[0].excerpt.includes(term))
   assert.equal(page.nextCursor,null)
  }
  for(const term of [marker+' pilot','dispatch workflow','80%_review'])await checkHit(app.cookie,term)
  assert.deepEqual((await find(app.cookie,'embargo')).results.map(r=>r.id),[hidden.id])
  assert.deepEqual((await find(staff.cookie,'dispatch workflow')).results,[],'An unassigned member cannot read plan prose')
  await grant('finance',{scope:{kind:'own'}})
  const readable=await api('/accounts/'+accountId+'/plans','GET',undefined,{cookie:staff.cookie})
  assert.equal(readable.canEdit,false,'Read-only staff can find and open plans')
  assert.equal((await app.request('/api/buoy/accounts/'+other+'/plans',{cookie:staff.cookie})).status,403)
  for(const term of [marker+' pilot','dispatch workflow','80%_review'])await checkHit(staff.cookie,term)
  const accountPage=await find(staff.cookie,marker,{limit:'1'})
  assert.deepEqual(accountPage.results.map(r=>[r.kind,r.id]),[['account',accountId]])
  let cursor=accountPage.nextCursor
  for(const id of [plan.id,second.id].sort()){
   assert.ok(cursor)
   const page=await find(staff.cookie,marker,{limit:'1',cursor})
   assert.deepEqual(page.results.map(r=>[r.kind,r.id]),[['plan',id]])
   assert.ok(page.results[0].excerpt.includes(marker))
   assert.doesNotMatch(JSON.stringify(page),/embargo/i)
   cursor=page.nextCursor
  }
  assert.equal(cursor,null,'Hidden matches cannot create another page')
  for(const term of [hidden.id,'embargo','Embargo objective','Embargo milestone']){
   const page=await find(staff.cookie,term)
   assert.deepEqual(page.results,[])
   assert.equal(page.nextCursor,null)
  }
  const html=async path=>{
   const response=await app.request(path,{cookie:staff.cookie})
   assert.equal(response.status,200)
   return response.text()
  }
  const results=await html('/app/search?'+new URLSearchParams({q:'dispatch workflow'}))
  assert.ok(results.includes('<p>Success plan</p>')&&results.includes('href="'+href+'"'))
  assert.doesNotMatch(results,/embargo/i)
  assert.ok((await html(href)).includes('id="success-plan-'+plan.id+'"><h3>'+marker+' pilot</h3>'))
  await grant('csm',{sharedAccountIds:[other]})
  assert.ok((await find(staff.cookie,other)).results.some(r=>r.kind==='account'&&r.id===other))
  assert.deepEqual((await find(staff.cookie,'embargo')).results,[],'An account share alone cannot reveal commercial plan text')
  await grant('csm',{commercial:'none'})
  assert.equal((await app.request('/api/buoy/accounts/'+accountId+'/plans',{cookie:staff.cookie})).status,403)
  const withdrawn=await find(staff.cookie,marker,{limit:'1',cursor:accountPage.nextCursor})
  assert.deepEqual(withdrawn.results,[],'A cursor cannot retain plan access after field permissions change')
  assert.equal(withdrawn.nextCursor,null)
  const current=(await f.plans()).plans.find(p=>p.id===plan.id)
  await f.save({id:plan.id,revision:current.revision})
  assert.deepEqual((await find(app.cookie,'80%_review')).results,[],'Removed milestone text is absent from live search')
 }finally{await app.close()}
}
