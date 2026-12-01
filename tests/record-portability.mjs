import {ratesFixture} from './reporting-journey.mjs'
import {playConfig} from './play-fixture.mjs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
// Public-door fixtures and comparisons for the real rer archive journey.
export async function seedRecordPortability(call,fixture,personId){
 const parent='synthetic-buoy-1400',child='synthetic-buoy-1401',on=new Date().toISOString().slice(0,10)
 for(const [id,name]of [[parent,'Portable parent company'],[child,'Portable product relationship']])await call('/accounts','POST',{...fixture,id,name})
 const revision=async id=>(await call('/state')).accounts.find(a=>a.id===id).revision
 const p=(await call('/customer-people')).records.find(p=>p.id===personId)
 await call('/customer-people/'+personId,'PUT',{kind:p.kind,name:p.name,revision:p.revision,accountIds:[...p.accountIds,child],source:'Confirmed portable product membership'})
 const operator=(await call('/state')).operator.id
 await call('/accounts/'+child+'/hierarchy','PUT',{revision:await revision(child),parentId:parent,kind:'relationship',accountExecutiveId:operator,executiveSponsorId:operator,supportOwnerId:operator,stakeholders:[{personId,roles:['champion','end-user']}],source:'Reviewed portable organization directory'})
 await call('/fields','POST',{key:'portable_used',label:'Portable product seats used',type:'number'})
 await call('/fields','POST',{key:'portable_tree',label:'Portable descendant seats',type:'formula',formula:'descendantsSum(custom.portable_used)'})
 for(const id of [parent,child])await call('/accounts/'+id+'/fields','PUT',{revision:await revision(id),values:{portable_used:id===child?12:0},source:'Reviewed portable product register'})
 const settings=(await call('/renewals')).settings;await call('/renewals/settings','PUT',{revision:settings.revision,leadDays:730,stages:settings.stages})
 await call('/accounts/'+child+'/contract','POST',{revision:await revision(child),contract:{currency:'USD',contractStart:'2026-01-01',contractEnd:'2027-03-31',lines:[{product:'Portable product',quantity:20,amountMinor:120000,frequency:'annual',entitlements:'20 named users'}],source:{reference:'Confirmed portable product contract',confirmedOn:on}}})
 const renewal=(await call('/renewals')).records.find(r=>r.accountId===child)
 await call('/renewal-fields','POST',{key:'portable_risk',label:'Portable review confirmed',type:'boolean'})
 await call('/renewals/'+renewal.id+'/fields','PUT',{revision:renewal.revision,values:{portable_risk:true},source:'Confirmed portable renewal review'})
 let r=(await call('/renewals')).records.find(r=>r.id===renewal.id)
 await call('/renewals/'+r.id,'PUT',{revision:r.revision,stage:'Negotiation',forecast:'commit',ownerId:operator,riskReasons:['Customer procurement review']})
 const proposal=await call('/proposals','POST',{accountId:child,kind:'renewal',payload:{renewalId:renewal.id,outcome:'renewed-with-expansion',resultArrMinor:180000,reason:'customer-confirmed',evidence:'Signed portable expansion'}})
 await call('/proposals/'+proposal.id+'/approve','POST',{})
 const view=await call('/workspace/views','POST',{view:{name:'Portable shared product view',kind:'account',shared:true,rules:{match:'all',conditions:[{field:'hierarchy.kind',op:'eq',value:'relationship'}]},columns:['name','hierarchy.parentId','custom.portable_tree'],sort:{field:'name',direction:'asc'}}})
 const input={kind:'account',recordIds:[child],action:'assign',ownerId:operator,note:'Explicit portable reviewed book handover',operationKey:'synthetic-buoy-1402'},review=await call('/workspace/bulk/preview','POST',input)
 const bulk={...input,fingerprint:review.fingerprint};await call('/workspace/bulk/apply','POST',bulk)
 const card=await call('/scorecards/publish','POST',{revision:null,config:{name:'Portable independent product scorecard',measures:[{key:'seats',name:'Product seats',field:'custom.portable_used',min:0,max:20,weight:1,direction:'higher',missing:'unknown'}],bands:{riskBelow:40,healthyAt:75},segments:[]}})
 await call('/accounts/'+child+'/scorecard','PUT',{revision:await revision(child),versionId:card.versionId})
 await call('/revenue/rates','POST',{revision:(await call('/revenue/rates')).table.revision,table:ratesFixture()});
 const playbook=await call('/playbooks','POST',{config:playConfig(operator,{name:'Portable versioned follow-up'})}),playRun=await call('/playbooks/'+playbook.id+'/enroll','POST',{accountId:child,operationKey:'synthetic-buoy-1403'});
 const pending=(await call('/playbooks?accountId='+child)).runs.find(r=>r.id===playRun.id);await call('/proposals/'+pending.proposalId+'/approve','POST',{});
 await call('/playbook-runs/'+playRun.id+'/action','POST',{revision:(await call('/playbooks?accountId='+child)).runs.find(r=>r.id===playRun.id).revision,action:'receipt',outcome:'failed',reference:'synthetic-buoy-1404'});
 await call('/playbook-runs/'+playRun.id+'/action','POST',{revision:(await call('/playbooks?accountId='+child)).runs.find(r=>r.id===playRun.id).revision,action:'retry'});
 const childBook=await call('/playbooks','POST',{config:playConfig(operator,{name:'Portable pinned child',steps:[{id:'review',kind:'approval',title:'Review portable child'}]})}),parentBook=await call('/playbooks','POST',{config:playConfig(operator,{name:'Portable approved parent',steps:[{id:'start',kind:'playbook',title:'Start portable child',playbookId:childBook.id}]})}),parentRun=await call('/playbooks/'+parentBook.id+'/enroll','POST',{accountId:child,operationKey:'synthetic-buoy-1405'});
 await call('/playbook-runs/'+parentRun.id+'/action','POST',{revision:(await call('/playbooks?accountId='+child)).runs.find(r=>r.id===parentRun.id).revision,action:'approve',reference:'synthetic-buoy-1406'});
 const forecastSnapshot=await call('/renewals/forecast/snapshots','POST',{})
 const report=await call('/reports','POST',{spec:{name:'Portable current account count',object:'account',rules:{match:'all',conditions:[]},segmentId:null,groupBy:'name',measure:'count',operation:'count',formula:null,chart:'table',sharedRoles:['finance']}})
 const dashboard=await call('/dashboards','POST',{name:'Portable reviewed dashboard',sharedRoles:['finance'],reportIds:[report.id]})
 const deck=await call('/reviews','POST',{accountId:child,name:'Portable retained QBR',kind:'QBR'})
 const prepared=(await call('/reviews?id='+deck.id)).selected;await call('/reviews/'+deck.id+'/review','POST',{revision:prepared.revision,confirmation:'reviewed'})
 const meeting = await call('/reviews/'+deck.id+'/meetings','POST',{revision:prepared.revision,accountRevision:await revision(child),
  operationKey:randomUUID(),heldOn:on,evidence:'Portable meeting receipt',followups:[]})
 const attach = '/accounts/'+child+'/meetings/'+meeting.id+'/citations'
 const followup = {source:'Portable meeting notes',excerpt:'Unselected portable aside\n  Cited portable commitment  ',lineNumbers:[2],
  consent:'confirmed',title:'Send the portable checklist',dueDate:on}
 const approved = await call(attach,'POST',{...followup,operationKey:randomUUID()})
 await call('/accounts/'+child+'/meeting-citations/'+approved.id+'/decision','POST',{action:'approve',accountRevision:await revision(child)})
 await call(attach,'POST',{...followup,title:'Review the portable checklist',operationKey:randomUUID()})
 return {reportId:report.id,dashboardId:dashboard.id,reviewId:deck.id,playbook,playRun,parent,child,viewId:view.id,bulk,card,personId,forecastSnapshotId:forecastSnapshot.id}
}
export async function recordPortabilityImage(call,ids){
 const hierarchy=await call('/accounts/'+ids.parent+'/hierarchy'),relationship=await call('/accounts/'+ids.child+'/hierarchy'),workspace=await call('/workspace?view='+ids.viewId),cards=await call('/scorecards')
 assert.equal(hierarchy.rollup['hierarchy.userCount'],1);assert.equal(hierarchy.rollup.arrByCurrency.USD,120000)
 assert.equal(relationship.link.kind,'relationship');assert.ok(relationship.stakeholders.find(p=>p.id===ids.personId).roles.includes('champion'))
 const renewals=await call('/renewals');assert.equal(renewals.records.find(r=>r.accountId===ids.child).outcome,'renewed-with-expansion')
 const forecast=await call('/renewals/forecast?period=quarter&start=2027-01-01&snapshotId='+ids.forecastSnapshotId);assert.ok(forecast.baseline.some(r=>r.accountId===ids.child&&r.nativeArrMinor===120000&&r.actualNativeMinor===180000))
 const {selected,meetings,citations}=await call('/reviews?id='+ids.reviewId)
 assert.equal(meetings.length,1)
 assert.equal(citations.length,2)
 assert.equal(citations.filter(c=>c.taskId).length,1)
 for(const citation of citations){
  assert.equal(citation.meetingId,meetings[0].id)
  assert.deepEqual(citation.lines,[{number:2,text:'  Cited portable commitment  '}])
 }
 return {meetings,citations,report:{...(await call('/reports/'+ids.reportId)),spec:{...(await call('/reports/'+ids.reportId)).spec,sharedRoles:[]}},review:selected,forecast:{snapshot:forecast.snapshot,baseline:forecast.baseline,previous:forecast.previous},rates:await call('/revenue/rates'),retention:await call('/revenue/retention?period=quarter&end=2026-06-30'),plays:await call('/playbooks?accountId='+ids.child),hierarchy,relationship,view:workspace.selected,records:workspace.records,renewals,fields:await call('/fields'),assignments:cards.assignments}
}
export async function assertRecordPortability(call,request,ids,before){
 assert.deepEqual(await recordPortabilityImage(call,ids),before,'ACCOUNT-001 RENEW-001 ACCOUNT-003 full native records, sources, fields/formulas/history, independent card, shared view and expanded outcome restore exactly')
 const restoredReports=await call('/reports');assert.deepEqual(restoredReports.reports.find(r=>r.id===ids.reportId).spec.sharedRoles,[],'Restored report definitions do not restore role shares');assert.deepEqual(restoredReports.dashboards.find(d=>d.id===ids.dashboardId).sharedRoles,[],'Restored dashboards need fresh role sharing');
 const replay=await request('/api/buoy/workspace/bulk/apply',{method:'POST',body:ids.bulk})
 assert.equal(replay.status,409,'Restored bulk receipts do not grant the fresh owner the former actor’s replay authority')
 const shared=await call('/workspace?view='+ids.viewId)
 assert.notEqual(shared.selected.ownerId,(await call('/state')).operator.id,'A fresh owner can read a shared view without becoming its creator')
}
