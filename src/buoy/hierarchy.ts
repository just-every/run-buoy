import {Hono} from 'hono'
import type {Bindings} from '../auth.server'
import {jsonBody} from './access'
import {accountAudit} from './audit-records'
import {authority,commit,guard,id,insist,now,object,Problem,requirePerson,stmt,text,type Actor} from './core'
import {descendantIds} from './fields/model'
import {revenueState} from './revenue'
import {state} from './accounts'
import {championDepartureNotice} from './notify'
import {planChampionDeparture} from './play/engine'
import {readableIds,roleAccess,roleFence,scopeFence,scopeImage} from './roles/access'
import {STAFF_STATUS} from './staff'

export const STAKEHOLDER_ROLES=['champion','executive-sponsor','economic-buyer','admin','billing-contact','end-user']
export type StakeholderSponsorStatus = 'sponsored' | 'missing' | 'unavailable'
// Keep customer stakeholder evidence separate from the installation's staff assignments.
// Stakeholder roles reference current account memberships and cascade when those disappear.
export const STAKEHOLDER_SPONSOR_SQL = `CASE
 WHEN EXISTS(SELECT 1 FROM buoy_stakeholder_roles WHERE account_id=a.id AND role='executive-sponsor') THEN 'sponsored'
 WHEN EXISTS(SELECT 1 FROM buoy_stakeholder_roles WHERE account_id=a.id) THEN 'missing'
 ELSE 'unavailable' END`
export const HIERARCHY_SQL=`SELECT json_object(
 'links',json((SELECT json_group_array(json_object('accountId',account_id,'parentId',parent_id,'kind',kind)) FROM(SELECT * FROM buoy_account_hierarchy ORDER BY account_id))),
 'staff',json((SELECT json_group_array(json_object('accountId',account_id,'accountExecutiveId',account_executive_id,'executiveSponsorId',executive_sponsor_id,'supportOwnerId',support_owner_id)) FROM(SELECT * FROM buoy_account_staff ORDER BY account_id))),
 'stakeholders',json((SELECT json_group_array(json_object('accountId',account_id,'personId',person_id,'role',role)) FROM(SELECT * FROM buoy_stakeholder_roles ORDER BY account_id,person_id,role))),
 'accounts',json((SELECT json_group_array(json_object('id',id,'name',json_extract(document,'$.name'),'revision',revision)) FROM(SELECT * FROM buoy_accounts ORDER BY id))),
 'people',json((SELECT json_group_array(json_object('id',p.id,'name',p.name,'kind',p.kind,'revision',p.revision,'accountIds',json((SELECT json_group_array(account_id) FROM(SELECT account_id FROM buoy_customer_memberships WHERE person_id=p.id ORDER BY account_id))))) FROM(SELECT * FROM buoy_customer_people ORDER BY id) p)),
 'operators',json((SELECT json_group_array(json_object('id',id,'status',status,'version',version)) FROM(SELECT id,${STAFF_STATUS} AS status,version FROM oa_operators ORDER BY id))))`
export interface HierarchyImage {links:{accountId:string;parentId:string|null;kind:'account'|'relationship'}[];staff:{accountId:string;accountExecutiveId:string|null;executiveSponsorId:string|null;supportOwnerId:string|null}[];stakeholders:{accountId:string;personId:string;role:string}[];accounts:{id:string;name:string;revision:string}[];people:{id:string;name:string;kind:'contact'|'user';revision:string;accountIds:string[]}[];operators:{id:string;status:string;version:number}[]}
export async function hierarchyImage(db:D1Database){const row=await db.prepare(HIERARCHY_SQL+' AS snapshot').first<{snapshot:string}>();insist(row,'Hierarchy unavailable.',503);return {raw:row.snapshot,value:JSON.parse(row.snapshot) as HierarchyImage}}
export function hierarchyNativeValues(image:HierarchyImage,accountId:string){const descendants=descendantIds(image,accountId),cohort=new Set([accountId,...descendants]),link=image.links.find(l=>l.accountId===accountId);return {'hierarchy.parentId':link?.parentId??null,'hierarchy.kind':link?.kind??'account','hierarchy.childCount':image.links.filter(l=>l.parentId===accountId).length,'hierarchy.descendantCount':descendants.length,'hierarchy.userCount':image.people.filter(p=>p.kind==='user'&&p.accountIds.some(id=>cohort.has(id))).length}}
export async function hierarchyState(db:D1Database,actor:Actor,accountId:string){
 insist(actor.kind==='person','Hierarchy requires a staff session.',403)
 const [data,accounts,revenue,history]=await Promise.all([hierarchyImage(db),state(db,actor),revenueState(db,actor),stmt(db,'SELECT id,old_value AS oldValue,new_value AS newValue,actor,source,recorded_at AS recordedAt FROM buoy_hierarchy_history WHERE account_id=? ORDER BY recorded_at DESC,id',accountId).all<{id:string;oldValue:string;newValue:string;actor:string;source:string;recordedAt:string}>()])
 const current=data.value.accounts.find(a=>a.id===accountId);insist(current,'Account not found.',404)
 const descendants=descendantIds(data.value,accountId),cohort=descendants.length?descendants.filter(id=>!data.value.links.some(l=>l.parentId===id)):[accountId],children=data.value.links.filter(l=>l.parentId===accountId),amounts=new Map<string,bigint>(),missing:string[]=[]
 for(const key of cohort){const r=revenue.accounts.find(a=>a.accountId===key)!.revenue;if(r.arrMinor===null||!r.currency){missing.push(key);continue}amounts.set(r.currency,(amounts.get(r.currency)??0n)+BigInt(r.arrMinor))}
 const totals=Object.fromEntries([...amounts].sort(([a],[b])=>a.localeCompare(b)).map(([currency,amount])=>[currency,amount>BigInt(Number.MAX_SAFE_INTEGER)?null:Number(amount)])),currencies=Object.keys(totals),complete=!missing.length&&Object.values(totals).every(v=>v!==null),healthRows=cohort.map(key=>accounts.accounts.find(a=>a.id===key)!),bands=['at-risk','unknown','watch','healthy'],healthBand=bands.find(b=>healthRows.some(a=>a.health.status===b))??'unknown',scores=healthRows.map(a=>(a.health as {score?:number|null}).score),score=scores.length&&scores.every(s=>typeof s==='number')?scores.reduce((sum,s)=>sum+Number(s),0)/scores.length:null,link=data.value.links.find(l=>l.accountId===accountId)
 return {account:current,link:link??{accountId,parentId:null,kind:'account'},staff:data.value.staff.find(s=>s.accountId===accountId)??{accountId,accountExecutiveId:null,executiveSponsorId:null,supportOwnerId:null},stakeholders:data.value.people.filter(p=>p.accountIds.includes(accountId)).map(p=>({id:p.id,name:p.name,kind:p.kind,roles:data.value.stakeholders.filter(s=>s.accountId===accountId&&s.personId===p.id).map(s=>s.role)})),accounts:data.value.accounts,children:children.map(c=>({...c,...data.value.accounts.find(a=>a.id===c.accountId)!})),descendants:descendants.map(key=>data.value.accounts.find(a=>a.id===key)!),rollup:{...hierarchyNativeValues(data.value,accountId),arrByCurrency:totals,arrMinor:complete&&currencies.length===1?totals[currencies[0]]:null,currency:complete&&currencies.length===1?currencies[0]:null,missingAccountIds:missing,complete,health:{band:healthBand,score,accounts:healthRows.map(a=>({id:a.id,name:a.name,score:(a.health as {score?:number|null}).score??null,band:a.health.status}))}},history:history.results.map(h=>({...h,oldValue:JSON.parse(h.oldValue),newValue:JSON.parse(h.newValue)})),interpretation:'Relationships are full native account records, each with its own ID, CSM, selected scorecard, renewal and native activity. ARR sums each terminal descendant native recurring record once (a leaf uses its own record), by currency without conversion; intermediate organization sources are shown separately on their own records, never added again. Missing sources keep the total unknown. User rollups count distinct current product users once across the whole subtree, including direct memberships. Health lists every terminal descendant’s own current assessment once (a leaf uses itself), worst band in risk/unknown/watch/healthy order, and an unweighted mean only when every numeric score exists. Erasing a parent preserves other native accounts as detached records, with their identities and kind unchanged; erased-parent source history is removed.'}
}
export async function saveHierarchy(db:D1Database,actor:Actor,accountId:string,input:Record<string,unknown>){
 requirePerson(actor);insist(Object.keys(input).every(k=>['revision','parentId','kind','accountExecutiveId','executiveSponsorId','supportOwnerId','stakeholders','source'].includes(k)),'Unsupported hierarchy property.')
 const data=await hierarchyImage(db),current=data.value.accounts.find(a=>a.id===accountId);insist(current,'Account not found.',404);insist(current.revision===input.revision,'Account changed. Reload before saving hierarchy.',409);insist(input.kind==='account'||input.kind==='relationship','Choose account or relationship.');const parentId=input.parentId===null?null:text(input.parentId,'Parent account',100);insist(!parentId||data.value.accounts.some(a=>a.id===parentId),'Parent account not found.');insist(input.kind!=='relationship'||parentId,'A relationship needs an existing company; detached relationships can be explicitly reattached or converted.')
 const links=[...data.value.links.filter(l=>l.accountId!==accountId),{accountId,parentId,kind:input.kind}],chain=[accountId];let cursor=parentId;while(cursor){insist(!chain.includes(cursor),'Hierarchy cycle refused: '+[...chain,cursor].join(' -> '),409);chain.push(cursor);cursor=links.find(l=>l.accountId===cursor)?.parentId??null}
 const staffValues=Object.fromEntries(['accountExecutiveId','executiveSponsorId','supportOwnerId'].map(key=>{const value=input[key]===null?null:text(input[key],key,100);insist(!value||data.value.operators.some(p=>p.id===value&&p.status==='active'),'Choose an active staff owner.');return [key,value]}))
 insist(Array.isArray(input.stakeholders)&&input.stakeholders.length<=10000,'List at most 10000 explicitly linked stakeholders.');const seen=new Set<string>(),stakeholders=input.stakeholders.flatMap(raw=>{const row=object(raw);insist(Object.keys(row).every(k=>['personId','roles'].includes(k)),'Unsupported stakeholder property.');const personId=text(row.personId,'Stakeholder',100);insist(!seen.has(personId),'A stakeholder must appear once.');seen.add(personId);insist(data.value.people.some(p=>p.id===personId&&p.accountIds.includes(accountId)),'Stakeholders must explicitly belong to this account.');insist(Array.isArray(row.roles)&&row.roles.length<=STAKEHOLDER_ROLES.length&&new Set(row.roles).size===row.roles.length&&row.roles.every(v=>STAKEHOLDER_ROLES.includes(String(v))),'Choose the declared unique stakeholder roles.');return row.roles.map(role=>({personId,role}))})
 const before={link:data.value.links.find(l=>l.accountId===accountId)??{accountId,parentId:null,kind:'account'},staff:data.value.staff.find(s=>s.accountId===accountId)??null,stakeholders:data.value.stakeholders.filter(s=>s.accountId===accountId)},next={link:{accountId,parentId,kind:input.kind},staff:{accountId,...staffValues},stakeholders},source=text(input.source,'Hierarchy source reference',1000),historyId=id(),personIds=[...new Set([...before.stakeholders.map(p=>p.personId),...stakeholders.map(p=>p.personId)])],sources=[...new Set([accountId,...[before.link.parentId,parentId].filter((id):id is string=>!!id)])]
 await db.batch([authority(db,actor,true),guard(db,`(${HIERARCHY_SQL})=?`,data.raw),stmt(db,'INSERT INTO buoy_account_hierarchy(account_id,parent_id,kind) VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET parent_id=excluded.parent_id,kind=excluded.kind',accountId,parentId,input.kind),stmt(db,'INSERT INTO buoy_account_staff(account_id,account_executive_id,executive_sponsor_id,support_owner_id) VALUES(?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET account_executive_id=excluded.account_executive_id,executive_sponsor_id=excluded.executive_sponsor_id,support_owner_id=excluded.support_owner_id',accountId,staffValues.accountExecutiveId,staffValues.executiveSponsorId,staffValues.supportOwnerId),stmt(db,'DELETE FROM buoy_stakeholder_roles WHERE account_id=?',accountId),stmt(db,"INSERT INTO buoy_stakeholder_roles(account_id,person_id,role) SELECT ?,json_extract(value,'$.personId'),json_extract(value,'$.role') FROM json_each(?)",accountId,JSON.stringify(stakeholders)),stmt(db,'INSERT INTO buoy_hierarchy_history(id,account_id,old_value,new_value,actor,source,recorded_at) VALUES(?,?,?,?,?,?,?)',historyId,accountId,JSON.stringify(before),JSON.stringify(next),`person:${actor.id}`,source,now()),stmt(db,'INSERT INTO buoy_hierarchy_history_people(history_id,person_id) SELECT ?,value FROM json_each(?)',historyId,JSON.stringify(personIds)),stmt(db,'INSERT INTO buoy_hierarchy_history_accounts(history_id,account_id) SELECT ?,value FROM json_each(?)',historyId,JSON.stringify(sources)),stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',id(),accountId),...accountAudit(db,actor,accountId,'account.hierarchy-saved'),stmt(db,'DELETE FROM buoy_assertions')]);return {id:accountId}
}

export async function confirmChampionDeparture(db:D1Database,actor:Actor,accountId:string,input:Record<string,unknown>){
 requirePerson(actor)
 insist(Object.keys(input).every(key=>['operationKey','revision','personId','playbookId','evidence'].includes(key)),'Unsupported departure property.')
 const operationKey=text(input.operationKey,'Departure operation key',36)
 insist(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(operationKey),'Choose a valid departure operation key.')
 const revision=text(input.revision,'Account revision',100),personId=text(input.personId,'Champion',100)
 const playbookId=text(input.playbookId,'Follow-up playbook',100),evidence=text(input.evidence,'Departure evidence',1000)
 const priorConfirmation=async()=>{
  const prior=await stmt(db,`SELECT actor,source,json_extract(new_value,'$.championDeparture') AS departure
   FROM buoy_hierarchy_history WHERE id=? AND account_id=?`,operationKey,accountId).first<{actor:string;source:string;departure:string|null}>()
  if(!prior)return
  const recorded=prior.departure?JSON.parse(prior.departure):null
  insist(prior.actor==='person:'+actor.id&&prior.source===evidence&&recorded?.personId===personId&&recorded.playbookId===playbookId&&recorded.revision===revision,'This confirmation key already belongs to a different change.',409)
  return {id:operationKey,runId:recorded.runId as string,replayed:true}
 }
 const prior=await priorConfirmation()
 if(prior)return prior

 const account=await stmt(db,`SELECT a.revision,p.id AS csmId,p.role AS csmRole FROM buoy_accounts a
  LEFT JOIN buoy_account_owners o ON o.account_id=a.id LEFT JOIN oa_operators p ON p.id=o.owner_id AND p.status='active'
  WHERE a.id=?`,accountId).first<{revision:string;csmId:string|null;csmRole:string}>()
 insist(account,'Account not found.',404)
 const champion="EXISTS(SELECT 1 FROM buoy_stakeholder_roles WHERE account_id=? AND person_id=? AND role='champion')"
 try{
  insist(account.revision===revision,'Account changed. Reload before confirming the departure.',409)
  insist(account.csmId,'Assign an active CSM before confirming the departure.',409)
  insist((await stmt(db,'SELECT '+champion+' AS current',accountId,personId).first<{current:number}>())?.current,'Choose a current champion on this account.',409)
  const recipient:Actor={kind:'person',id:account.csmId,role:account.csmRole,displayName:''}
  const access=await roleAccess(db,recipient),scope=await scopeImage(db)
  insist(readableIds(scope.value,recipient,access).includes(accountId),'Assign a CSM who can read this account before confirming the departure.',409)
  const clock=new Date(),nextRevision=id()
  const plan=await planChampionDeparture(db,actor,playbookId,accountId,personId,nextRevision,clock)
  const departure={personId,playbookId,revision,runId:plan.id}
  await commit(db,actor,accountId,'account.champion-departure-confirmed',[
   roleFence(db,recipient,access),scopeFence(db,scope),
   guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)',accountId,revision),
   guard(db,champion,accountId,personId),...plan.guards,
   stmt(db,"DELETE FROM buoy_stakeholder_roles WHERE account_id=? AND person_id=? AND role='champion'",accountId,personId),
   stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',nextRevision,accountId),
   stmt(db,'INSERT INTO buoy_hierarchy_history(id,account_id,old_value,new_value,actor,source,recorded_at) VALUES(?,?,?,?,?,?,?)',operationKey,accountId,JSON.stringify({personId,role:'champion'}),JSON.stringify({championDeparture:departure}),'person:'+actor.id,evidence,clock.toISOString()),
   stmt(db,'INSERT INTO buoy_hierarchy_history_people(history_id,person_id) VALUES(?,?)',operationKey,personId),
   stmt(db,'INSERT INTO buoy_hierarchy_history_accounts(history_id,account_id) VALUES(?,?)',operationKey,accountId),
   ...championDepartureNotice(db,accountId,account.csmId,operationKey,clock.toISOString()),
   ...plan.statements.slice(0,-1),
  ],true)
  return {id:operationKey,runId:plan.id,replayed:false}
 }catch(error){
  if(error instanceof Problem?error.status===409:error instanceof Error&&/constraint/i.test(error.message)){
   const replay=await priorConfirmation()
   if(replay)return replay
  }
  throw error
 }
}

export const hierarchyApi=new Hono<{Bindings:Bindings;Variables:{actor:Actor}}>()
hierarchyApi.get('/api/buoy/accounts/:id/hierarchy',async c=>c.json(await hierarchyState(c.env.DB,c.get('actor'),c.req.param('id'))))
hierarchyApi.put('/api/buoy/accounts/:id/hierarchy',async c=>c.json(await saveHierarchy(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))))
hierarchyApi.post('/api/buoy/accounts/:id/champion-departures',async c=>{
 const result=await confirmChampionDeparture(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))
 return c.json(result,result.replayed?200:201)
})
