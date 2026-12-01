import {Hono} from 'hono'
import type {Bindings} from '../auth.server'
import {jsonBody} from './access'
import {account,state} from './accounts'
import {accountAudit,auditRecord} from './audit-records'
import {authority,guard,id,insist,now,requirePerson,stmt,text,type Actor} from './core'
import {stripeEvidence} from './billing-evidence'
import {health,type Account} from './health'
import {revenueState} from './revenue'
import {DEFAULT_STALENESS,localTime,pastFreshnessThreshold,staleness,taskTiming} from './settings'
import {previewMapping,approveMapping} from './usage/mappings'
import {digest,only} from './usage/model'

interface Finding {kind:'duplicate'|'arr'|'stale'|'mapping';accountId:string;relatedAccountId:string|null;title:string;fix:string;evidence:Record<string,unknown>}
export interface TrustProposal extends Finding {id:string;fingerprint:string;status:string;preparedAt:string;reviewedAt:string|null;reviewedBy:string|null;reason:string|null}
type SourceKind = 'billing' | 'support'
export interface StaleSource {
 kind:SourceKind
 sourceSystem:'manual'|'stripe-test'
 reference:string
 observedAt:string
 staleAfterDays:number
}
interface StaleFollowUp {enabled:boolean;billingOwnerId:string|null;supportOwnerId:string|null}
interface WatchConsent extends StaleFollowUp {ownerId:string;ownerVersion:number}
export interface TrustPage {
 findings:Finding[];proposals:TrustProposal[];staleFollowUp:StaleFollowUp
 sourceOwners:{id:string;displayName:string}[];followUpNeedsAuthorization:boolean
}
const WATCH_SETTING = 'SELECT value FROM buoy_stale_follow_up WHERE singleton=1'
const CURRENT_OWNER = "SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role='owner' AND version=?"
const SOURCE_OWNERS = `SELECT o.id,o.display_name AS displayName FROM oa_operators o WHERE o.status='active'
 AND NOT EXISTS(SELECT 1 FROM buoy_portal_recipients r WHERE r.operator_id=o.id OR r.email=o.email)
 AND (o.role IN ('owner','admin') OR NOT EXISTS(SELECT 1 FROM buoy_role_assignments a WHERE a.person_id=o.id))`
const ACTIVE_SOURCE_OWNER = SOURCE_OWNERS+' AND o.id=?'
const SCHEDULED_TASK_ACTOR = 'system:data-trust:Hourly stale-source check'

async function watchSetting(db:D1Database){
 const row=await db.prepare(WATCH_SETTING).first<{value:string}>()
 return row ? {value:row.value,consent:JSON.parse(row.value) as WatchConsent} : null
}

async function setStaleFollowUp(db:D1Database,actor:Actor,input:Record<string,unknown>){
 requirePerson(actor,true)
 only(input,['enabled','billingOwnerId','supportOwnerId'])
 insist(typeof input.enabled==='boolean','Choose whether the hourly check is enabled.')
 const enabled=input.enabled
 const billingOwnerId=input.billingOwnerId==null?null:text(input.billingOwnerId,'Billing source owner',200)
 const supportOwnerId=input.supportOwnerId==null?null:text(input.supportOwnerId,'Support source owner',200)
 const {version:ownerVersion}=actor
 insist(ownerVersion!==undefined&&await stmt(db,CURRENT_OWNER,actor.id,ownerVersion).first(),'Current owner required.',403)
 if(enabled){
  for(const [kind,personId] of [['billing',billingOwnerId],['support',supportOwnerId]] as const){
   insist(personId&&await stmt(db,ACTIVE_SOURCE_OWNER,personId).first(),`Choose an active ${kind} source owner with access to account tasks.`)
  }
 }
 const config={enabled,billingOwnerId,supportOwnerId}
 await db.batch([
  guard(db,`EXISTS(${CURRENT_OWNER})`,actor.id,ownerVersion),
  ...(enabled?[guard(db,`EXISTS(${ACTIVE_SOURCE_OWNER}) AND EXISTS(${ACTIVE_SOURCE_OWNER})`,billingOwnerId,supportOwnerId)]:[]),
  stmt(db,`INSERT INTO buoy_stale_follow_up(singleton,value) VALUES(1,?)
   ON CONFLICT(singleton) DO UPDATE SET value=excluded.value`,JSON.stringify({...config,ownerId:actor.id,ownerVersion})),
  auditRecord(db,actor,enabled?'trust.follow-up-enabled':'trust.follow-up-disabled','settings:stale-source-follow-up'),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 return {staleFollowUp:config}
}

function fixTaskWrites(db:D1Database,native:Account&{revision:string},proposalId:string,task:{
 title:string;taskTitle?:string;dueDate:string;ownerId:string;preparedBy:string;preparedAt:string;approvedBy:string;approvedAt:string;staleSource?:StaleSource
}){
 const {title,taskTitle=title,dueDate,ownerId,preparedBy,preparedAt,approvedBy,approvedAt,staleSource}=task
 return [
  stmt(db,`INSERT INTO buoy_proposals(id,account_id,kind,account_revision,snapshot,payload,status,prepared_by,prepared_at,approved_by,approved_at)
   SELECT ?,?,'playbook',?,?,?,'approved',?,?,?,? FROM buoy_trust_proposals WHERE id=?`,
   proposalId,native.id,native.revision,JSON.stringify(native),JSON.stringify({title,dueDate,ownerId,trustFinding:proposalId,...(staleSource?{staleSource}:{})}),
   preparedBy,preparedAt,approvedBy,approvedAt,proposalId),
  stmt(db,`INSERT INTO buoy_tasks(id,account_id,proposal_id,title,due_date,owner_id,priority,type)
   SELECT ?,?,?,?,?,?,'medium','general' FROM buoy_proposals WHERE id=?`,id(),native.id,proposalId,taskTitle,dueDate,ownerId,proposalId),
 ]
}

export async function runStaleSourceFollowUp(db:D1Database,at:Date){
 const setting=await watchSetting(db)
 if(!setting?.consent.enabled)return
 const {value,consent}=setting
 if(!await stmt(db,CURRENT_OWNER,consent.ownerId,consent.ownerVersion).first())return
 const stamp=at.toISOString(),on=stamp.slice(0,10),timing=await taskTiming(db)
 const dueDate=new Date(Date.parse(localTime(timing.timeZone,at).date)+86400000).toISOString().slice(0,10)
 const [accounts,prior,limits,billing]=await Promise.all([
  db.prepare('SELECT document,revision FROM buoy_accounts ORDER BY id').all<{document:string;revision:string}>(),
  stmt(db,'SELECT fingerprint FROM buoy_trust_proposals WHERE prepared_by=?',SCHEDULED_TASK_ACTOR).all<{fingerprint:string}>(),
  staleness(db),
  stripeEvidence(db),
 ])
 const recorded=new Set(prior.results.map(row=>row.fingerprint))
 const stripeByAccount=new Map(billing.map(row=>[row.accountId,row]))
 const writes:D1PreparedStatement[]=[]
 for(const row of accounts.results){
  const native={...JSON.parse(row.document) as Account,revision:row.revision}
  const stripe=stripeByAccount.get(native.id)
  for(const source of health(native,on,null,limits,[],undefined,stripe).evidence){
   if(!source.stale||source.missing)continue
   const {kind,staleAfterDays}=source
   const ownerId=kind==='billing'?consent.billingOwnerId:consent.supportOwnerId
   if(!ownerId)continue
   const connected=source.sourceSystem==='stripe-test'
   const observation=connected?stripe:native[kind]
   if(!observation?.reference||!observation.observedAt)continue
   // Health also lowers confidence on failures. Follow up only on a dated observation past its threshold.
   if(connected&&!pastFreshnessThreshold(observation.observedAt,on,staleAfterDays))continue
   const fingerprint=await digest(JSON.stringify(['hourly-stale-source',native.id,kind,connected?stripe?.snapshotId:observation]))
   if(recorded.has(fingerprint))continue
   const staleSource:StaleSource={kind,sourceSystem:connected?'stripe-test':'manual',staleAfterDays,reference:observation.reference,observedAt:observation.observedAt}
   const label=connected?'Stripe billing':kind==='billing'?'billing':'support'
   const title=`Refresh stale ${label} evidence`,proposalId=id()
   const finding:Finding={kind:'stale',accountId:native.id,relatedAccountId:null,title,fix:'Refresh this source and review health again.',
    evidence:{revision:native.revision,evaluatedOn:on,authorizedBy:consent.ownerId,staleSource,...(connected?{snapshotId:stripe?.snapshotId}:{})}}
   const sourceIsCurrent=connected?`EXISTS(SELECT 1 FROM buoy_billing_bindings b
    JOIN buoy_billing_current p ON p.account_id=b.account_id LEFT JOIN buoy_billing_settings t ON t.connection_id=b.connection_id
    WHERE b.account_id=? AND p.snapshot_id=? AND COALESCE(t.stale_days,30)=?)`:
    `COALESCE((SELECT json_extract(value,?) FROM buoy_settings WHERE key='staleness'),?)=?
     AND NOT EXISTS(SELECT 1 FROM buoy_trust_proposals t JOIN buoy_proposals p ON p.id=t.id
      WHERE t.account_id=? AND t.prepared_by=? AND json_extract(t.evidence,'$.evidence.staleSource.sourceSystem')='manual'
       AND json_extract(t.evidence,'$.evidence.staleSource.kind')=? AND json_extract(p.snapshot,?)=?)`
   // Reviewed privacy redaction can change a reference in both the live
   // observation and its retained snapshot without creating a new observation.
   const sourceParams=connected?[native.id,stripe?.snapshotId,staleAfterDays]:
    [kind==='billing'?'$.billingDays':'$.supportDays',kind==='billing'?DEFAULT_STALENESS.billingDays:DEFAULT_STALENESS.supportDays,staleAfterDays,
     native.id,SCHEDULED_TASK_ACTOR,kind,`$.${kind}`,JSON.stringify(observation)]
   // The unique observation key and write-time conditions fence concurrent ticks,
   // account refreshes, freshness changes and revocation in the same transaction.
   writes.push(stmt(db,`INSERT INTO buoy_trust_proposals(id,account_id,kind,evidence,fingerprint,status,prepared_by,prepared_at,reviewed_by,reviewed_at,reason)
    SELECT ?,?,'stale',?,?,'approved',?,?,?,?,?
    WHERE (${WATCH_SETTING})=? AND EXISTS(${CURRENT_OWNER})
     AND EXISTS(${ACTIVE_SOURCE_OWNER}) AND EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?) AND ${sourceIsCurrent}
    ON CONFLICT(fingerprint) DO NOTHING`,
    proposalId,native.id,JSON.stringify(finding),fingerprint,SCHEDULED_TASK_ACTOR,stamp,SCHEDULED_TASK_ACTOR,stamp,'Created under the owner’s hourly stale-source authorization.',
    value,consent.ownerId,consent.ownerVersion,ownerId,native.id,native.revision,...sourceParams),
    ...fixTaskWrites(db,native,proposalId,{title,dueDate,ownerId,preparedBy:SCHEDULED_TASK_ACTOR,preparedAt:stamp,
     approvedBy:SCHEDULED_TASK_ACTOR,approvedAt:stamp,staleSource}),
    stmt(db,`INSERT OR IGNORE INTO buoy_audit_subjects(account_id,subject)
     SELECT account_id,lower(hex(randomblob(16))) FROM buoy_trust_proposals WHERE id=?`,proposalId),
    stmt(db,`INSERT INTO buoy_audit(id,actor,action,subject,detail,occurred_at)
     SELECT ?,'system:data-trust','trust.stale-task-opened',a.subject,'',?
     FROM buoy_trust_proposals p JOIN buoy_audit_subjects a ON a.account_id=p.account_id WHERE p.id=?`,id(),stamp,proposalId))
   if(writes.length>=50)await db.batch(writes.splice(0))
  }
 }
 if(writes.length)await db.batch(writes)
}
const normalized=(name:string)=>name.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('en-US')
async function findings(db:D1Database,actor:Actor):Promise<Finding[]>{
 const native=await state(db,actor),revenue=await revenueState(db,actor),result:Finding[]=[],names=new Map<string,typeof native.accounts[number]>()
 for(const row of native.accounts){
  const other=names.get(normalized(row.name))
  if(other)result.push({kind:'duplicate',accountId:row.id,relatedAccountId:other.id,title:'Possible duplicate company',fix:'Review identity evidence and an undoable merge; keep both records until then.',evidence:{accounts:[{id:other.id,name:other.name,revision:other.revision},{id:row.id,name:row.name,revision:row.revision}],match:'Exact normalized name only; identity is unconfirmed.'}})
  else names.set(normalized(row.name),row)
  const stale=row.health.evidence.filter(source=>source.stale&&!source.missing&&
   (source.sourceSystem!=='stripe-test'||(row.stripeBilling?.observedAt&&pastFreshnessThreshold(row.stripeBilling.observedAt,row.health.evaluatedOn,source.staleAfterDays))))
  if(stale.length)result.push({kind:'stale',accountId:row.id,relatedAccountId:null,title:'Stale health sources',fix:'Refresh the named sources and review health again.',evidence:{accountId:row.id,revision:row.revision,sources:stale,observations:{billing:row.billing,support:row.support},evaluatedOn:row.health.evaluatedOn}})
 }
 for(const row of revenue.reconciliation.filter(row=>row.status==='pending'))result.push({kind:'arr',accountId:row.accountId,relatedAccountId:null,title:'Contract and Stripe ARR disagree',fix:'Review both source references; correct the authoritative source outside this task. Neither amount is overwritten.',evidence:{...row}})
 result.push(...await segmentFindings(db,actor))
 return result
}
const fingerprint=(finding:Finding)=>digest(JSON.stringify(finding))
async function segmentFindings(db:D1Database,actor:Actor):Promise<Finding[]>{
 // A source claim is a review hint, never identity authority. Only the newest
 // stored group observation can propose a correction to an existing mapping.
 const rows=(await db.prepare(`WITH claims AS (
  SELECT e.*,row_number() OVER(PARTITION BY source_id,user_id,group_id ORDER BY observed_at DESC,received_at DESC,id DESC) AS ordinal
  FROM buoy_usage_events e WHERE type='group'
 ) SELECT e.id,e.message_id,e.source_id,e.user_id,e.group_id,e.source_reference,e.observed_at,e.payload,
  json_extract(e.payload,'$.traits.buoyAccountId') AS target_id,m.person_id
 FROM claims e JOIN buoy_usage_sources s ON s.id=e.source_id AND s.kind='segment'
 JOIN buoy_usage_mappings m ON m.source_id=e.source_id AND m.user_id IS e.user_id AND m.group_id IS e.group_id
 JOIN buoy_accounts a ON a.id=json_extract(e.payload,'$.traits.buoyAccountId')
 WHERE e.ordinal=1 AND e.group_id IS NOT NULL AND json_type(e.payload,'$.traits.buoyAccountId')='text'
 AND NOT EXISTS(SELECT 1 FROM buoy_usage_mappings other WHERE other.source_id=e.source_id AND other.claim_key<>m.claim_key AND ((e.user_id IS NOT NULL AND other.user_id=e.user_id AND other.person_id IS NOT m.person_id) OR (other.group_id=e.group_id AND other.account_id<>a.id)))
 AND m.account_id<>a.id AND (e.user_id IS NULL OR EXISTS(SELECT 1 FROM buoy_customer_memberships WHERE account_id=a.id AND person_id=m.person_id))
 ORDER BY e.source_id,e.user_id,e.group_id`).all<Record<string,string|null>>()).results
 const result:Finding[]=[]
 for(const row of rows){
  const claim={sourceId:row.source_id,userId:row.user_id,groupId:row.group_id,accountId:row.target_id,personId:row.person_id}
  const preview=await previewMapping(db,actor,claim)
  result.push({kind:'mapping',accountId:String(row.target_id),relatedAccountId:String(preview.previous!.account_id),title:'Segment group correction',fix:'Verify the source claim before approving this exact correction. No identity is inferred.',evidence:{claim,preview,reference:`Unverified Segment claim ${row.message_id}: ${row.source_reference}`,sourceClaim:{id:row.id,messageId:row.message_id,observedAt:row.observed_at,payload:JSON.parse(String(row.payload))}}})
 }
 return result
}
export async function trustState(db:D1Database,actor:Actor):Promise<TrustPage>{
 requirePerson(actor)
 const rows=await db.batch<Record<string,unknown>>([authority(db,actor,true),db.prepare('SELECT * FROM buoy_trust_proposals ORDER BY prepared_at DESC,id'),stmt(db,'DELETE FROM buoy_assertions')])
 const consent=(await watchSetting(db))?.consent
 const staleFollowUp={enabled:consent?.enabled??false,billingOwnerId:consent?.billingOwnerId??null,supportOwnerId:consent?.supportOwnerId??null}
 const sourceOwners=actor.role==='owner'?(await db.prepare(SOURCE_OWNERS+' ORDER BY o.display_name,o.id').all<{id:string;displayName:string}>()).results:[]
 const followUpNeedsAuthorization=!!consent?.enabled&&!await stmt(db,CURRENT_OWNER,consent.ownerId,consent.ownerVersion).first()
 return {findings:await findings(db,actor),staleFollowUp,sourceOwners,followUpNeedsAuthorization,proposals:rows[1].results.map(row=>({...JSON.parse(String(row.evidence)),id:row.id,fingerprint:row.fingerprint,status:row.status,preparedAt:row.prepared_at,reviewedAt:row.reviewed_at,reviewedBy:row.reviewed_by,reason:row.reason})) as TrustProposal[]}
}
async function prepareFinding(db:D1Database,actor:Actor,finding:Finding){
 const key=await fingerprint(finding),proposalId=id(),stamp=now()
 const prior=await stmt(db,'SELECT id FROM buoy_trust_proposals WHERE fingerprint=?',key).first<{id:string}>()
 if(prior)return prior
 const current=await account(db,finding.accountId)
 const writes=[authority(db,actor,true),guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)',current.id,current.revision)]
 if(finding.relatedAccountId){const related=await account(db,finding.relatedAccountId);writes.push(guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)',related.id,related.revision))}
 await db.batch([...writes,stmt(db,`INSERT INTO buoy_trust_proposals(id,account_id,related_account_id,kind,evidence,fingerprint,status,prepared_by,prepared_at) VALUES(?,?,?,?,?,?,'prepared',?,?)`,proposalId,finding.accountId,finding.relatedAccountId,finding.kind,JSON.stringify(finding),key,actor.id,stamp),...accountAudit(db,actor,finding.accountId,'trust.prepared'),stmt(db,'DELETE FROM buoy_assertions')])
 return {id:proposalId}
}
export async function scanTrust(db:D1Database,actor:Actor,input:Record<string,unknown>){
 requirePerson(actor);only(input,[])
 const candidates=await findings(db,actor),prepared=[]
 for(const finding of candidates)prepared.push(await prepareFinding(db,actor,finding))
 return {proposals:prepared}
}
export async function proposeMappingFix(db:D1Database,actor:Actor,input:Record<string,unknown>){
 requirePerson(actor);only(input,['sourceId','userId','groupId','accountId','personId','reason'])
 const {reason,...claim}=input,reference=text(reason,'Source evidence and reason',2000)
 const preview=await previewMapping(db,actor,claim)
 insist(preview.source!.kind==='segment'&&preview.groupId!==null,'Choose an exact Segment group.')
 insist(preview.previous&&preview.previous.account_id!==preview.accountId,'Choose an existing mapping and a different reviewed account.',409)
 const finding:Finding={kind:'mapping',accountId:preview.accountId,relatedAccountId:String(preview.previous.account_id),title:'Segment group correction',fix:'Apply only the exact reviewed claim; retain original observations and refresh both accounts.',evidence:{claim,reference,preview}}
 return prepareFinding(db,actor,finding)
}
export async function reviewTrust(db:D1Database,actor:Actor,proposalId:string,input:Record<string,unknown>){
 requirePerson(actor);only(input,['decision','reason','ownerId','dueDate'])
 insist(input.decision==='approve'||input.decision==='reject','Choose approve or reject.')
 const reason=text(input.reason,'Review reason',2000),row=await stmt(db,'SELECT * FROM buoy_trust_proposals WHERE id=?',proposalId).first<Record<string,string>>()
 insist(row,'Data-trust proposal not found.',404)
 if(row.status!=='prepared'){
  insist(row.status===(input.decision==='approve'?'approved':'rejected'),'This proposal already has a different decision.',409)
  await db.batch([authority(db,actor,true),stmt(db,'DELETE FROM buoy_assertions')]);return {id:proposalId,status:row.status}
 }
 const finding=JSON.parse(row.evidence) as Finding,stamp=now(),status=input.decision==='approve'?'approved':'rejected'
 const writes=[authority(db,actor,true),guard(db,"EXISTS(SELECT 1 FROM buoy_trust_proposals WHERE id=? AND status='prepared' AND fingerprint=?)",proposalId,row.fingerprint),stmt(db,'UPDATE buoy_trust_proposals SET status=?,reviewed_by=?,reviewed_at=?,reason=? WHERE id=?',status,actor.id,stamp,reason,proposalId),...accountAudit(db,actor,row.account_id,`trust.${status}`)]
 if(input.decision==='reject'){await db.batch([...writes,stmt(db,'DELETE FROM buoy_assertions')]);return {id:proposalId,status}}
 if(finding.kind==='mapping'){
  const {claim,preview}=finding.evidence as {claim:Record<string,unknown>;preview:{fingerprint:string}}
  if(finding.evidence.sourceClaim)insist((await segmentFindings(db,actor)).some(current=>JSON.stringify(current)===JSON.stringify(finding)),'Segment source claim changed. Scan and review again.',409)
  const fresh=await previewMapping(db,actor,claim)
  insist(fresh.fingerprint===preview.fingerprint,'Mapping evidence changed. Prepare a new correction.',409)
  await approveMapping(db,actor,{...claim,fingerprint:preview.fingerprint},writes)
 }else{
  const native=await account(db,row.account_id),related=finding.relatedAccountId?await account(db,finding.relatedAccountId):null
  const current=(await findings(db,actor)).find(value=>JSON.stringify(value)===JSON.stringify(finding))
  insist(current,'Source evidence changed. Scan and review again.',409)
  const ownerId=text(input.ownerId,'Fix task owner',200)
  const {date}=await import('./core'),dueDate=date(input.dueDate,'Fix task due date')
  writes.push(guard(db,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active')",ownerId),guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)',native.id,native.revision))
  if(related)writes.push(guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)',related.id,related.revision))
  writes.push(...fixTaskWrites(db,native,proposalId,{title:finding.title,taskTitle:`${finding.title}: ${finding.fix}`,dueDate,ownerId,
   preparedBy:'native-data-trust',preparedAt:row.prepared_at,approvedBy:`person:${actor.id}:${actor.displayName}`,approvedAt:stamp}))
  await db.batch([...writes,stmt(db,'DELETE FROM buoy_assertions')])
 }
 return {id:proposalId,status}
}
export const trustApi=new Hono<{Bindings:Bindings;Variables:{actor:Actor}}>()
trustApi.get('/api/buoy/trust',async c=>c.json(await trustState(c.env.DB,c.get('actor'))))
trustApi.put('/api/buoy/trust/stale-follow-up',async c=>c.json(await setStaleFollowUp(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
trustApi.post('/api/buoy/trust/scan',async c=>c.json(await scanTrust(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
trustApi.post('/api/buoy/trust/mappings',async c=>c.json(await proposeMappingFix(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
trustApi.post('/api/buoy/trust/:id/review',async c=>c.json(await reviewTrust(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))))
