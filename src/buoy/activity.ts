import {insist,stmt,type Actor} from './core'
import {meetingReadScope} from './meetings'
import {roleAccess,roleFence} from './roles/access'
import {decisionBook,decisionSql,type DecisionConflict} from './renewals/decisions'
import type {Account} from './health'
import {ATTRIBUTED,MAPPED_JOIN} from './usage/mappings'

const supportActivity = `SELECT 'support-observation:'||id,'support-observation',observed_on,NULL,'Support observation',
 json_extract(document,'$.reference'),'?activityEntry=support-observation%3A'||id||'#retained-support-observation','recorded-support',account_id
 FROM buoy_support_history WHERE account_id=?`

function stripeActivity(kind:'invoice'|'payment',collection:'invoices'|'payments',label:string){
 // Each sync retains a full customer snapshot. Use the newest copy of each
 // provider record while keeping its original date and stable timeline identity.
 return `SELECT 'stripe-${kind}:'||recordId,'${kind}',createdAt,NULL,'${label} '||recordId,recordId,
  '/app/billing?observation='||snapshotId||'&${kind}='||recordId||'#stripe-source-record',source_system,account_id
  FROM (SELECT s.id AS snapshotId,s.source_system,s.account_id,
   json_extract(r.value,'$.id') AS recordId,json_extract(r.value,'$.createdAt') AS createdAt,
   row_number() OVER (PARTITION BY json_extract(r.value,'$.id')
    ORDER BY (s.id=c.snapshot_id) DESC,s.received_at DESC,s.observed_at DESC,s.id DESC) AS newest
   FROM buoy_billing_snapshots s
   LEFT JOIN buoy_billing_current c ON c.account_id=s.account_id
   JOIN json_each(s.document,'$.${collection}') r WHERE s.account_id=?)
  WHERE newest=1`
}

// Stripe source IDs can be up to 255 characters, plus the activity kind prefix.
const ENTRY_ID_LIMIT=300

export function activityParts(mode:'account'|'search'){
 const filter=(account:string)=>mode==='account'?' AND '+account+'=?':''
 return [
  `SELECT 'portal:'||id,'customer-'||kind,recorded_at,person_id,CASE WHEN kind='risk-confirmation' THEN 'Customer confirmed feature recovery' ELSE 'Customer '||kind END,body,CASE WHEN kind='risk-confirmation' THEN '#risk-checklist' ELSE '#success-plans' END,'customer-portal',account_id FROM buoy_portal_events WHERE 1=1 ${filter('account_id')}`,
  `SELECT 'business-review:'||id,'business-review',created_at,NULL,json_extract(document,'$.name'),'Generated review with retained sources','/app/reviews?review='||id,'native',account_id FROM buoy_reviews WHERE 1=1 ${filter('account_id')}`,
  `SELECT 'review-meeting:'||id,'review-meeting',recorded_at,NULL,'Business review meeting logged',json_extract(receipt,'$.evidence'),'/app/reviews?review='||review_id,'native',account_id FROM buoy_review_meetings WHERE 1=1 ${filter('account_id')}`,
  `SELECT 'plan:'||id,'success-plan',recorded_at,NULL,'Success plan objectives updated','Versioned internal draft','#success-plans','native',account_id FROM buoy_success_plan_history WHERE 1=1 ${filter('account_id')}`,
  `SELECT 'playbook-event:'||e.id,'playbook-step',e.recorded_at,NULL,'Playbook step '||(e.step_index+1)||' '||e.status,'Attempt '||e.attempt,'#playbooks','native',r.account_id FROM buoy_playbook_events e JOIN buoy_playbook_runs r ON r.id=e.run_id WHERE 1=1 ${filter('r.account_id')}`,
  `SELECT 'proposal:'||id AS id,kind||'-prepared' AS kind,prepared_at AS occurredAt,NULL AS personId,COALESCE(json_extract(payload,'$.title'),json_extract(payload,'$.outcome')) AS title,COALESCE(json_extract(payload,'$.evidence'),'Native preparation')||CASE WHEN prepared_by LIKE 'agent:%' THEN ' · Prepared by '||prepared_by ELSE '' END AS reference,CASE WHEN json_extract(payload,'$.riskId') IS NOT NULL THEN '#risk-checklist' ELSE '#proposals' END AS fragment,'native' AS source,account_id FROM buoy_proposals WHERE json_type(payload,'$.issueId') IS NULL AND json_type(payload,'$.delegatedTask') IS NULL ${filter('account_id')}`,
  `SELECT 'approval:'||id,kind||'-approved',approved_at,NULL,'Proposal approved',CASE WHEN json_extract(payload,'$.riskId') IS NOT NULL THEN 'Account risk remedy approval' WHEN approved_by LIKE 'agent:%' THEN 'Recorded under company policy by '||approved_by WHEN approved_by LIKE 'automation:%' THEN 'Approved by '||approved_by ELSE 'Revision-bound human approval' END,CASE WHEN json_extract(payload,'$.riskId') IS NOT NULL THEN '#risk-checklist' ELSE '#proposals' END,'native' AS source,account_id FROM buoy_proposals WHERE status='approved' AND json_type(payload,'$.issueId') IS NULL AND json_type(payload,'$.delegatedTask') IS NULL ${filter('account_id')}`,
  `SELECT 'task:'||t.id,'task-created',p.approved_at,NULL,t.title,CASE WHEN json_extract(p.payload,'$.delegatedTask')=1 THEN 'Created by '||p.prepared_by WHEN p.prepared_by='automation:inapp-journey' THEN 'Lifecycle journey task' ELSE 'Approved playbook task' END,'#tasks','native' AS source,t.account_id FROM buoy_tasks t JOIN buoy_proposals p ON p.id=t.proposal_id WHERE json_type(p.payload,'$.issueId') IS NULL ${filter('t.account_id')}`,
  `SELECT 'issue-release:'||l.id,'issue-released',COALESCE(p.prepared_at,i.recorded_at),NULL,'Product fix shipped',i.url,'#issue-'||i.id,'manual',l.account_id
   FROM buoy_issue_links l JOIN buoy_issues i ON i.id=l.issue_id LEFT JOIN buoy_proposals p ON p.id=l.id
   WHERE i.shipped_on IS NOT NULL ${filter('l.account_id')}`,
  `SELECT 'completion:'||t.id,'task-completed',t.completed_at,NULL,t.title,
   t.evidence||COALESCE(' · Completed by '||json_extract(p.payload,'$.completedBy'),''),'#tasks','native' AS source,t.account_id
   FROM buoy_tasks t JOIN buoy_proposals p ON p.id=t.proposal_id AND p.account_id=t.account_id WHERE t.completed_at IS NOT NULL ${filter('t.account_id')}`,
  `SELECT 'decision:'||d.id,'renewal-outcome',d.recorded_at,NULL,COALESCE(o.outcome,d.outcome),d.evidence,'#decisions','native' AS source,d.account_id FROM buoy_decisions d LEFT JOIN buoy_decision_outcomes o ON o.decision_id=d.id WHERE 1=1 ${filter('d.account_id')}`,
  `SELECT 'sentiment:'||id,'sentiment',recorded_at,NULL,rating,reason,'#record-sentiment','manual' AS source,account_id FROM buoy_sentiments WHERE 1=1 ${filter('account_id')}`,
  `SELECT 'survey:'||id,'survey-response',observed_at,person_id,survey_name||' '||kind||' '||value,reference,'#surveys','received-survey' AS source,account_id FROM buoy_survey_responses WHERE 1=1 ${filter('account_id')}`,
  `SELECT 'contract:'||id,'recurring-contract',recorded_at,NULL,CASE WHEN recorded_by LIKE 'agent:%' THEN 'Recurring contract recorded by an agent' ELSE 'Recurring contract confirmed' END,json_extract(document,'$.source.reference'),'#revenue',CASE WHEN recorded_by LIKE 'agent:%' THEN 'agent-recorded-contract' ELSE 'person-confirmed-contract' END AS source,account_id FROM buoy_recurring_contract_versions WHERE 1=1 ${filter('account_id')}`,
  `SELECT 'fields:'||id,'field-change',recorded_at,NULL,field_key,source,'#account-hierarchy','manual' AS source,account_id FROM buoy_field_history WHERE 1=1 ${filter('account_id')}`,
  ...(mode==='account'?[`SELECT 'custom-object:'||r.id||':'||h.revision,
   CASE WHEN h.revision=1 THEN 'custom-object-created' ELSE 'custom-object-updated' END,
   h.recorded_at,NULL,o.name||CASE WHEN h.revision=1 THEN ' created' ELSE ' updated' END,h.source,
   '#custom-object-record-'||r.id,'manual',r.account_id
   FROM buoy_custom_object_history h JOIN buoy_custom_object_records r ON r.id=h.record_id
   JOIN buoy_custom_objects o ON o.id=r.object_id WHERE r.account_id=?`]:[]),
  `SELECT 'hierarchy:'||id,'organization-change',recorded_at,NULL,'Organization and stakeholder roles changed',source,'#hierarchy-history','manual' AS source,account_id FROM buoy_hierarchy_history WHERE 1=1 ${filter('account_id')}`,
  `SELECT 'license:'||id,'person-license',recorded_at,person_id,'Person license evidence',COALESCE(json_extract(document,'$.newValue.reference'),json_extract(document,'$.oldValue.reference'),'License evidence cleared'),'#product-usage','manual' AS source,account_id FROM buoy_adoption_person_license_history WHERE 1=1 ${filter('account_id')}`,
  `SELECT 'usage:'||e.id,'usage-event',e.observed_at,m.person_id,COALESCE(e.event,e.type),e.source_reference,'#product-usage','usage:'||e.source_id AS source,m.account_id FROM buoy_usage_events e ${MAPPED_JOIN} WHERE ${ATTRIBUTED} ${filter('m.account_id')}`,
  `SELECT 'account:'||a.id,a.action,a.occurred_at,NULL,a.action,'Native account audit','#account-hierarchy','native' AS source,s.account_id FROM buoy_audit a JOIN buoy_audit_subjects s ON s.subject=a.subject WHERE a.action IN ('account.created','account.updated','account.reassigned','health.scorecard-assigned') ${filter('s.account_id')}`,
  `SELECT 'renewal-history:'||h.id,CASE h.field_key WHEN 'source' THEN 'renewal-source' WHEN 'pipeline' THEN 'renewal-pipeline' ELSE 'renewal-field' END,h.recorded_at,NULL,h.field_key,h.source,'renewal:'||r.id,'native',r.account_id FROM buoy_renewal_history h JOIN buoy_renewals r ON r.id=h.record_id WHERE 1=1 ${filter('r.account_id')}`
 ]
}
// A filtered timeline or search can show only one side of a disagreement.
// Keep the receipt searchable by its original words and mark either hit.
export async function markDecisionActivity(db:D1Database,rows:{kind:string;id:string;title:string;accountIds?:string[]}[],accountId?:string){
 const hits=rows.filter(r=>r.kind==='renewal-outcome'||r.kind==='activity'&&r.id.startsWith('decision:'))
 if(!hits.length)return
 const accounts=accountId?[accountId]:hits.flatMap(r=>r.accountIds??[])
 const [source,receipts]=await db.batch<DecisionConflict&{image:string;id:string;outcome:string}>([
  stmt(db,decisionSql(true)+' AS image',JSON.stringify(accounts)),
  stmt(db,`SELECT 'decision:'||d.id AS id,d.account_id AS accountId,d.renewal_date AS renewalDate,
   json_extract(p.payload,'$.renewalId') AS renewalId,d.outcome
   FROM buoy_decisions d JOIN buoy_proposals p ON p.id=d.proposal_id
   WHERE d.id IN (SELECT value FROM json_each(?))`,JSON.stringify(hits.map(r=>r.id.slice('decision:'.length)))),
 ])
 const {contested}=decisionBook(JSON.parse(source.results[0].image))
 const disputed=new Set(receipts.results.filter(contested).map(r=>r.id))
 for(const hit of hits)if(disputed.has(hit.id))hit.title='Conflicting decisions · recorded '+hit.title
}

export async function accountActivity(db:D1Database,actor:Actor,accountId:string,query:URLSearchParams){
 insist(actor.kind==='person','Record activity requires a staff session.',403)
 insist([...query.keys()].every(key=>['cursor','limit','kind','personId','source','entry'].includes(key)),'Unsupported activity filter.')
 const limit=Number(query.get('limit')??50);insist(Number.isInteger(limit)&&limit>=1&&limit<=200,'Activity page size must be 1–200.')
 const role=await roleAccess(db,actor),meeting=await meetingReadScope(db,actor,accountId,role)
 insist(!role.restricted||(meeting&&query.get('kind')==='meeting'),'Meeting activity is outside your current scope.',403)
 const canReadStripe=!role.restricted&&['owner','admin'].includes(actor.role)
 const parts=role.restricted?[]:[...activityParts('account'),supportActivity,...(canReadStripe?[stripeActivity('invoice','invoices','Stripe invoice'),stripeActivity('payment','payments','Stripe payment')]:[])]
 if(meeting)parts.push(`SELECT 'meeting:'||id,'meeting',starts_at,contact_id,title,'Logged customer meeting',
  '?meeting='||id||'#meeting-brief','native',account_id FROM buoy_meetings WHERE status='logged' AND account_id=?`)
 const onboarding=!role.restricted&&['owner','admin'].includes(actor.role)
 if(onboarding)parts.push(`SELECT 'onboarding:'||p.id||':'||json_extract(t.value,'$.id'),'onboarding-task-completed',
  json_extract(t.value,'$.completedAt'),NULL,json_extract(t.value,'$.title'),json_extract(p.document,'$.name'),
  '#onboarding',CASE WHEN json_extract(t.value,'$.side')='customer' THEN 'customer-portal' ELSE 'native' END,p.account_id
  FROM buoy_onboarding_projects p JOIN json_each(p.document,'$.tasks') t
  WHERE p.account_id=? AND json_extract(t.value,'$.completedAt') IS NOT NULL`)
 const clauses:string[]=[],params:unknown[]=[]
 const entry=query.get('entry'),supportId=entry?.match(/^support-observation:([0-9]+)$/)?.[1]
 if(entry!==null){insist(entry.length>0&&entry.length<=ENTRY_ID_LIMIT,'Choose a valid activity entry.');clauses.push('id=?');params.push(entry)}
 if(query.has('kind')){clauses.push('kind=?');params.push(query.get('kind'))}
 if(query.has('source')){insist(query.get('source')!.length<=200,'Source filter is limited to 200 characters.');clauses.push('source=?');params.push(query.get('source'))}
 if(query.has('personId')){clauses.push('personId=?');params.push(query.get('personId'))}
 if(query.has('cursor')){let cursor:unknown;try{cursor=JSON.parse(atob(query.get('cursor')!))}catch{insist(false,'Invalid activity cursor.')};insist(Array.isArray(cursor)&&cursor.length===2&&typeof cursor[0]==='string'&&cursor[0].length<=200&&typeof cursor[1]==='string'&&cursor[1].length<=ENTRY_ID_LIMIT,'Invalid activity cursor.');clauses.push('(occurredAt<? OR (occurredAt=? AND id<?))');params.push(cursor[0],cursor[0],cursor[1])}
 // D1 bounds compound SELECTs more tightly than desktop SQLite. Each shard
 // reads in the same batch transaction; limit+1 from every shard is sufficient
 // to merge an exact global page, including its next-page indicator.
 const groups:string[][]=[];for(let i=0;i<parts.length;i+=3)groups.push(parts.slice(i,i+3))
 const sourceQuery=role.restricted?[]:[stmt(db,"SELECT DISTINCT 'usage:'||s.id AS id,s.name FROM buoy_usage_sources s JOIN buoy_usage_mappings m ON m.source_id=s.id JOIN buoy_customer_memberships c ON c.person_id=m.person_id AND c.account_id=m.account_id WHERE m.account_id=? ORDER BY s.name,s.id",accountId)]
 const fences=meeting?.fences??[roleFence(db,actor,role)]
 const evidenceQuery=!role.restricted&&supportId?[stmt(db,'SELECT document FROM buoy_support_history WHERE account_id=? AND id=?',accountId,supportId)]:[]
 const results=await db.batch<Record<string,unknown>>([...fences,...groups.map(group=>stmt(db,`WITH activity(id,kind,occurredAt,personId,title,reference,fragment,source,accountId) AS(${group.join(' UNION ALL ')}) SELECT * FROM activity ${clauses.length?'WHERE '+clauses.join(' AND '):''} ORDER BY occurredAt DESC,id DESC LIMIT ?`,...group.map(()=>accountId),...params,limit+1)),...sourceQuery,...evidenceQuery,stmt(db,'DELETE FROM buoy_assertions')])
 const [usageSources,supportEvidence]=results.slice(fences.length+groups.length,-1)
 const rows=results.slice(fences.length,fences.length+groups.length).flatMap(result=>result.results) as {accountId:string;id:string;kind:string;occurredAt:string;personId:string|null;title:string;reference:string;fragment:string;source:string}[]
 const compare=(a:string,b:string)=>a===b?0:a>b?1:-1;rows.sort((a,b)=>compare(b.occurredAt,a.occurredAt)||compare(b.id,a.id))
 const records=rows.slice(0,limit).map(({fragment,accountId:_accountId,...r})=>({...r,href:fragment.startsWith('/app/')?fragment:r.kind==='field-change'?'/app/fields?account='+encodeURIComponent(accountId)+'#field-history':fragment.startsWith('renewal:')?'/app/renewals?renewal='+encodeURIComponent(fragment.slice(8))+'#renewal-history':'/app/accounts/'+encodeURIComponent(accountId)+fragment})),last=records.at(-1)
 await markDecisionActivity(db,records,accountId)
 const native={id:'native',name:'Native actions'},meetingKind={id:'meeting',name:'Customer meeting'}
 const sources=role.restricted?[native]:[native,{id:'customer-portal',name:'Customer portal'},{id:'manual',name:'Manual observations and fields'},{id:'received-survey',name:'Received customer surveys'},{id:'person-confirmed-contract',name:'Confirmed recurring contracts'},{id:'agent-recorded-contract',name:'Recurring contracts recorded by an agent'},{id:'recorded-support',name:'Recorded support observations'},...(canReadStripe?[{id:'stripe-test',name:'Stripe test mode'}]:[]),...usageSources!.results as {id:string;name:string}[]],kinds=role.restricted?[meetingKind]:Object.entries({'custom-object-created':'Custom object created','custom-object-updated':'Custom object updated','customer-risk-confirmation':'Customer confirmed feature recovery','success-plan':'Success plan updated','business-review':'Business review prepared','review-meeting':'Business review meeting','playbook-step':'Playbook run step','playbook-prepared':'Playbook prepared','renewal-prepared':'Renewal prepared','playbook-approved':'Playbook approved','renewal-approved':'Renewal approved','task-created':'Task created','task-completed':'Task completed','issue-released':'Product fix shipped','renewal-outcome':'Renewal outcome',sentiment:'CSM sentiment','survey-response':'Survey response','recurring-contract':'Recurring contract','field-change':'Custom field change','organization-change':'Organization and stakeholders','person-license':'Customer license','usage-event':'Product usage','account.created':'Account created','account.updated':'Account sources refreshed','account.reassigned':'CSM reassigned','health.scorecard-assigned':'Scorecard assigned','renewal-source':'Renewal sources refreshed','renewal-pipeline':'Renewal pipeline change','renewal-field':'Renewal field change'}).map(([id,name])=>({id,name}))
 if(meeting&&!role.restricted)kinds.unshift(meetingKind)
 if(!role.restricted)kinds.push({id:'support-observation',name:'Support observation'})
 if(canReadStripe)kinds.push({id:'invoice',name:'Stripe invoice'},{id:'payment',name:'Stripe payment'})
 if(onboarding)kinds.push({id:'onboarding-task-completed',name:'Onboarding task completed'})
 const supportDocument=records.length?supportEvidence?.results[0]?.document:null
 const supportObservation=supportDocument?JSON.parse(String(supportDocument)) as NonNullable<Account['support']>:null
 return {accountId,records,filters:{sources,kinds},supportObservation,nextCursor:rows.length>limit&&last?btoa(JSON.stringify([last.occurredAt,last.id])):null,interpretation:'Account activity and source records, newest first by date. Open an entry to review its evidence.'}
}
