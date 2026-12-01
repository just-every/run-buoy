import {activityParts} from './activity'
import {guard,insist,stmt,text,type Actor} from './core'
import {readablePlanAccounts} from './plans/access'
import {roleFence,scopeFence,scopeImage,type RoleAccess} from './roles/access'

// Search the same live records and native timeline projections staff can read.
// Auth, connector custody, private inboxes and intake review queues stay excluded;
// no independent index can outlive erasure.
const fieldText = (document:string) => `COALESCE((SELECT group_concat(CAST(atom AS TEXT),char(10)) FROM json_tree(COALESCE(${document},'{}')) WHERE type IN ('text','integer','real')),'')`
const RECORDS = `
 SELECT 'account' AS kind,a.id,json_extract(a.document,'$.name') AS title,json_array(a.id) AS account_ids,
 a.id||char(10)||json_extract(a.document,'$.name')||char(10)||json_extract(a.document,'$.renewalEvidence')||char(10)||
 COALESCE(json_extract(a.document,'$.billing.reference'),'')||char(10)||COALESCE(json_extract(a.document,'$.support.reference'),'')||char(10)||${fieldText('f.document')} AS search_text
 FROM buoy_accounts a LEFT JOIN buoy_field_results f ON f.account_id=a.id
 UNION ALL
 SELECT p.kind,p.id,p.name,
 (SELECT json_group_array(account_id) FROM (SELECT account_id FROM buoy_customer_memberships WHERE person_id=p.id ORDER BY account_id)),
 p.id||char(10)||p.name||char(10)||${fieldText('f.document')}
 FROM buoy_customer_people p LEFT JOIN buoy_customer_results f ON f.person_id=p.id
 WHERE EXISTS(SELECT 1 FROM buoy_customer_memberships m JOIN buoy_accounts a ON a.id=m.account_id WHERE m.person_id=p.id)
 UNION ALL
 SELECT 'task',t.id,t.title,json_array(t.account_id),
 t.id||char(10)||t.title||char(10)||COALESCE(t.outcome,'')||char(10)||COALESCE(t.evidence,'')
 FROM buoy_tasks t JOIN buoy_accounts a ON a.id=t.account_id
 UNION ALL
 SELECT 'renewal',r.id,json_extract(r.document,'$.name'),json_array(r.account_id),
 r.id||char(10)||r.account_id||char(10)||json_extract(r.document,'$.name')||char(10)||
 COALESCE(json_extract(r.document,'$.sourceReference'),'')||char(10)||COALESCE(json_extract(r.document,'$.evidence'),'')||char(10)||
 COALESCE(json_extract(r.document,'$.reason'),'')||char(10)||${fieldText('f.document')}
 FROM buoy_renewals r JOIN buoy_accounts a ON a.id=r.account_id LEFT JOIN buoy_renewal_results f ON f.record_id=r.id`

const kinds=['account','contact','user','task','renewal','activity','plan'] as const
type Kind=typeof kinds[number]
export interface SearchResult {kind:Kind;id:string;title:string;accountIds:string[];excerpt:string;href:string}
export function searchParams(query:URLSearchParams,allowedKinds:readonly Kind[]=kinds){
 insist([...query.keys()].every(key=>['q','limit','cursor'].includes(key))&&[...query.keys()].every(key=>query.getAll(key).length===1),'Unsupported or repeated search parameter.')
 const q=text(query.get('q'),'Search text',200)
 insist(!/[\u0000-\u001f]/.test(q),'Search text cannot contain control characters.')
 const limit=Number(query.get('limit')??50)
 insist(Number.isInteger(limit)&&limit>=1&&limit<=100,'Search page size must be 1–100.')
 let after=['','']
 if(query.has('cursor')){
  let cursor:unknown
  try{cursor=JSON.parse(atob(query.get('cursor')!))}catch{insist(false,'Invalid search cursor.')}
  insist(Array.isArray(cursor)&&cursor.length===3&&cursor[0]===encodeURIComponent(q)&&allowedKinds.includes(cursor[1])&&typeof cursor[2]==='string'&&cursor[2].length>0&&cursor[2].length<=200,'Invalid search cursor for this query.')
  after=cursor.slice(1)
 }
 return {q,limit,after}
}

interface SearchSource {sql:string;bindings?:string[]}
type ScopeImage=Awaited<ReturnType<typeof scopeImage>>

// Indexable plan text comes from the name and displayed titles in the live document.
function planSource(accountIds:string[]):SearchSource{
 const titles=(path:string)=>`COALESCE((SELECT group_concat(json_extract(value,'$.title'),char(10)) FROM json_each(p.document,'${path}')),'')`
 return {sql:`SELECT 'plan',p.id,json_extract(p.document,'$.name'),json_array(p.account_id),
 p.id||char(10)||json_extract(p.document,'$.name')||char(10)||${titles('$.objectives')}||char(10)||${titles('$.milestones')}
 FROM buoy_success_plans p WHERE p.account_id IN (SELECT value FROM json_each(?))`,bindings:[JSON.stringify(accountIds)]}
}

export async function searchRecords(db:D1Database,actor:Actor,role:RoleAccess,image:ScopeImage,
 {q,limit,after}:ReturnType<typeof searchParams>,sources:SearchSource[]){
 const planAccounts=readablePlanAccounts(image.value,actor,role)
 if(planAccounts.length)sources.push(planSource(planAccounts))
 // Recheck the account scope and staff profile in the transaction that reads the plan text.
 const checks=[roleFence(db,actor,role),scopeFence(db,image),
  guard(db,'NOT EXISTS(SELECT 1 FROM buoy_portal_recipients p JOIN oa_operators o ON p.operator_id=o.id OR p.email=o.email WHERE o.id=?)',actor.id)]
 const result=await db.batch([...checks,...sources.map(({sql,bindings=[]})=>stmt(db,`WITH records(kind,id,title,account_ids,search_text) AS (${sql}),matches AS (
 SELECT *,instr(lower(search_text),lower(?)) AS position FROM records
 ) SELECT kind,id,title,account_ids AS accountIds,
 CASE WHEN position>51 THEN '…' ELSE '' END||substr(search_text,max(1,position-50),250)||CASE WHEN length(search_text)>max(1,position-50)+249 THEN '…' ELSE '' END AS excerpt
 FROM matches WHERE position>0 AND (kind,id)>(?,?) ORDER BY kind,id LIMIT ?`,...bindings,q,...after,limit+1)),stmt(db,'DELETE FROM buoy_assertions')])
 const rows=result.slice(checks.length,-1).flatMap(r=>r.results) as unknown as {kind:SearchResult['kind'];id:string;title:string;accountIds:string;excerpt:string}[]
 rows.sort((a,b)=>a.kind===b.kind?(a.id===b.id?0:a.id>b.id?1:-1):a.kind>b.kind?1:-1)
 const results:SearchResult[]=rows.slice(0,limit).map(row=>{
  const accountIds=JSON.parse(row.accountIds) as string[]
  const href=row.kind==='contact'||row.kind==='user'?'/app/customer-people?person='+encodeURIComponent(row.id)
   :row.kind==='activity'?'/app/accounts/'+encodeURIComponent(accountIds[0])+'?activityEntry='+encodeURIComponent(row.id)+'#record-activity'
   :row.kind==='plan'?'/app/accounts/'+encodeURIComponent(accountIds[0])+'#success-plan-'+encodeURIComponent(row.id)
   :row.kind==='renewal'?'/app/renewals?renewal='+encodeURIComponent(row.id)
   :'/app/accounts/'+encodeURIComponent(accountIds[0])+(row.kind==='task'?'#tasks':'')
  return {...row,accountIds,href}
 })
 const last=results.at(-1)
 return {query:q,results,nextCursor:rows.length>limit&&last?btoa(JSON.stringify([encodeURIComponent(q),last.kind,last.id])):null}
}

export async function search(db:D1Database,actor:Actor,query:URLSearchParams,role:RoleAccess){
 insist(actor.kind==='person'&&!role.restricted,'Search requires an unrestricted staff session.',403)
 const params=searchParams(query),sources:SearchSource[]=[{sql:RECORDS}]
 const activity=activityParts('search')
 for(let i=0;i<activity.length;i+=3)sources.push({sql:`WITH activity(id,kind,occurredAt,personId,title,reference,fragment,source,accountId) AS (${activity.slice(i,i+3).join(' UNION ALL ')}) SELECT 'activity',id,COALESCE(title,kind),json_array(accountId),id||char(10)||kind||char(10)||COALESCE(title,'')||char(10)||COALESCE(reference,'') FROM activity`})
 return searchRecords(db,actor,role,await scopeImage(db),params,sources)
}
