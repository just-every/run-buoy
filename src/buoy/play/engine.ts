import {doorAuthority} from '../door/authority'
import {stopRun} from './stop'
import {publicationWrites} from './publication'
import {event,runWrites,taskStepWrites} from './records'
import {localTime,taskTiming,DEFAULT_TASK_TIMING} from '../settings'
import {checkedValues,fieldWrites,fieldDiff} from './fields'
import {segmentFields} from '../segments'
import {hierarchyApprovalImage,hierarchyApprovalFence} from '../hierarchy-approval'
import {hasAggregateHealth} from '../adoption/consumers'
import {aggregateProof} from '../adoption/proof'
import {authority,guard,id,insist,now,Problem,stmt,requirePerson,text,type Actor} from '../core'
import {accountAudit} from '../audit-records'
import {snapshot,evaluated,fence} from '../segments/snapshot'
import {matches} from '../segments/rules'
import {definition,type Definition,type Step} from './model'
import type {SurveyResponse} from '../surveys/types'
import {branchDestination,waitReady,waitUntil} from './flow'
import {outcomeName,stopHold} from '../outreach/mail'
import {draftContacts,fillEmailDraft} from './email-drafts'
import {readableIds,roleAccess,roleFence,scopeFence,scopeImage} from '../roles/access'
import type {Bindings} from '../../auth.server'
import type {Commit} from './access'
import {deliverWebhook,unconfirmedWebhook,webhookEndpoint,type WebhookBindings,type WebhookResult} from './webhook'
export type Run={id:string;playbook_id:string;version_id:string;account_id:string;entry_key:string;owner_id:string;cursor:number;status:string;revision:string;account_revision:string;started_at:string;updated_at:string;due_at:string|null;error:string|null}
export type Book={id:string;revision:string;document:string;enabled:number;published_at:string}
const active="status NOT IN('completed','exited')"
export const enrollmentBlocked=`SELECT 1 FROM buoy_playbook_runs WHERE playbook_id=? AND account_id=? AND (${active} OR started_at>?) LIMIT 1`
export const reentryCutoff=(at:Date,d:Definition)=>new Date(at.getTime()-d.reentryDays*86400000).toISOString()
const getRun=async(db:D1Database,runId:string)=>{const r=await stmt(db,'SELECT * FROM buoy_playbook_runs WHERE id=?',runId).first<Run>();insist(r,'Playbook run not found.',404);return r}
const enabled=(db:D1Database,r:Run)=>guard(db,`EXISTS(SELECT 1 FROM buoy_playbook_runs r JOIN buoy_playbooks p ON p.id=r.playbook_id WHERE r.id=? AND r.revision=? AND p.enabled=1)`,r.id,r.revision)
const automation=(run:Run)=>({kind:'agent' as const,id:'playbook:'+run.id})
type DraftSource={accountRevision:string;draftContactRevision:string|null}
const inputs=(s:Step|undefined,values:Record<string,unknown>)=>Object.fromEntries((s?.rules?.conditions??[]).map(c=>[c.field,values[c.field]??null]))
async function writeTransition(commit:Commit|undefined,db:D1Database,r:Run,status:string,at:string,values:Record<string,unknown>,result:Record<string,unknown>,attempt:number,extra:D1PreparedStatement[]=[],cursor=r.cursor,due:string|null=null,error:string|null=null,eventStatus=status){
 const revision=id()
 const runFence=eventStatus==='webhook-result' ? guard(db,'EXISTS(SELECT 1 FROM buoy_playbook_runs WHERE id=? AND revision=?)',r.id,r.revision) : enabled(db,r)
 const write=commit??(statements=>db.batch(statements))
 await write([runFence,...extra,event(db,r,eventStatus,at,values,result,attempt),stmt(db,'UPDATE buoy_playbook_runs SET status=?,cursor=?,revision=?,updated_at=?,due_at=?,error=? WHERE id=?',status,cursor,revision,at,due,error,r.id),stmt(db,'DELETE FROM buoy_assertions')])
 return revision
}
const transition=writeTransition.bind(null,undefined)
export async function publish(db:D1Database,actor:Actor,input:Record<string,unknown>,effects?:(key:string)=>D1PreparedStatement[],webhook?:WebhookBindings){
 requirePerson(actor)
 insist(Object.keys(input).every(k=>['id','revision','config'].includes(k)),'Unsupported publish field.')
 const validationImage=await snapshot(db),d=definition(input.config,segmentFields(validationImage.value)),bookId=input.id===undefined?id():text(input.id,'Playbook id',100),version=id(),at=now()
 const old=await stmt(db,'SELECT * FROM buoy_playbooks WHERE id=?',bookId).first<Book>()
 insist(old?input.revision===old.revision:input.revision==null,'Playbook changed. Reload before publishing.',409)
 const webhooks=d.steps.filter(step=>step.kind==='webhook')
 const disabling=old&&!d.enabled&&webhooks.every(step=>(JSON.parse(old.document) as Definition).steps.some(prior=>prior.kind==='webhook'&&prior.id===step.id&&prior.url===step.url))
 if(d.agentAudience&&d.enabled){
  const {segmentId,segmentRevision}=d.agentAudience
  insist(validationImage.value.segments.some(row=>row.id===segmentId&&row.revision===segmentRevision),'Review the current audience segment.',409)
 }
 const ownerApproval=!!(d.agentAudience&&d.enabled)||(!disabling&&webhooks.length>0)||(old&&d.enabled&&await stmt(db,`SELECT 1 FROM buoy_playbook_versions v, json_each(v.document,'$.steps') s
  WHERE v.playbook_id=? AND json_extract(s.value,'$.kind')='webhook' LIMIT 1`,bookId).first())
 if(ownerApproval)requirePerson(actor,true)
 const ownerFence=ownerApproval?[guard(db,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role='owner')",actor.id)]:[]
 for(const step of disabling?[]:webhooks){
  const url=webhookEndpoint(step.url,webhook)
  insist(url,'Use the exact configured playbook webhook endpoint (HTTPS, without credentials, query or fragment).')
  step.url=url
 }
 for(const step of d.steps){
  if(step.kind==='fields')step.values=checkedValues(validationImage.value.custom.definitions,step.values!)
  if(step.kind==='playbook'){
   insist(step.playbookId!==bookId,'A playbook cannot directly start itself.')
   const child=await stmt(db,'SELECT revision FROM buoy_playbooks WHERE id=?',step.playbookId).first<{revision:string}>();insist(child,'Choose an existing child playbook.')
   step.playbookVersion??=child.revision
   insist(await stmt(db,'SELECT id FROM buoy_playbook_versions WHERE id=? AND playbook_id=?',step.playbookVersion,step.playbookId).first(),'Choose a version belonging to the child playbook.')
  }
 }
 if(d.trigger.kind==='segment')insist(await stmt(db,'SELECT id FROM buoy_segments WHERE id=?',d.trigger.segmentId).first(),'Entry segment not found.')
 await db.batch([authority(db,actor,true),...ownerFence,fence(db,validationImage),
  ...publicationWrites(db,actor,bookId,old?.revision,version,d,at),
  ...(effects?effects(bookId):[]),stmt(db,'DELETE FROM buoy_assertions')])
 return {id:bookId,revision:version,config:d}
}
export async function enrollmentPlan(db:D1Database,actor:Actor|undefined,bookId:string,input:Record<string,unknown>,at=new Date(),versionId?:string,reviewImage?:Awaited<ReturnType<typeof snapshot>>,plannedBook?:Book,recordedTrigger?:'survey-detractor'|'signed'){
 if(actor&&!actor.door)requirePerson(actor)
 if(actor?.door)insist(actor.door.consent&&plannedBook&&reviewImage&&recordedTrigger==='signed','A signed enrollment plan is required.',403)
 const key=text(input.operationKey,'Enrollment operation key',100),accountId=text(input.accountId,'Account',100),book=plannedBook??await stmt(db,'SELECT * FROM buoy_playbooks WHERE id=?',bookId).first<Book>()
 insist(book?.enabled,'Enable the playbook before enrollment.',409)
 const prior=await stmt(db,'SELECT id FROM buoy_playbook_runs WHERE playbook_id=? AND account_id=? AND entry_key=?',bookId,accountId,key).first<{id:string}>();if(prior)return {id:prior.id,replayed:true,versionId:null,guards:[] as D1PreparedStatement[],statements:[] as D1PreparedStatement[]}
 const selected=versionId?await stmt(db,'SELECT id,document FROM buoy_playbook_versions WHERE id=? AND playbook_id=?',versionId,bookId).first<{id:string;document:string}>():{id:book.revision,document:book.document};insist(selected,'Playbook version not found.',409)
 // A private publication cannot be enrolled by a staff retry, a child,
 // an automatic trigger or the ordinary delegated-task path.
 if(recordedTrigger!=='signed')insist(!await stmt(db,'SELECT 1 FROM buoy_private_publications WHERE version_id=?',selected.id).first(),
  'Private versions require signed enrollment.',409)
 const d=JSON.parse(selected.document) as Definition,image=reviewImage??await snapshot(db),a=evaluated(image.value,at.toISOString().slice(0,10)).find(a=>a.account.id===accountId)
 insist(a,'Account not found.',404)
 insist(!d.entry||matches(d.entry,a.values,a.people),'Account does not meet entry criteria.',409)
 insist(!d.exit||!matches(d.exit,a.values,a.people),'Account already meets exit criteria.',409)
 const cutoff=reentryCutoff(at,d)
 const runId=id()
 const guards=[...(actor?.door?[doorAuthority(db,actor,false,'playbook.enroll')]:actor?[authority(db,actor,true)]:[]),fence(db,image),guard(db,"EXISTS(SELECT 1 FROM buoy_playbooks WHERE id=? AND revision=? AND enabled=1)",bookId,book.revision),guard(db,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active')",d.ownerId),guard(db,`NOT EXISTS(${enrollmentBlocked})`,bookId,accountId,cutoff)]
 const statements=[...runWrites(db,actor,{runId,bookId,version:selected.id,accountId,key,ownerId:d.ownerId,
  accountRevision:a.account.revision,at:at.toISOString(),trigger:recordedTrigger??d.trigger.kind}),stmt(db,'DELETE FROM buoy_assertions')]
 return {id:runId,replayed:false,versionId:selected.id,guards,statements}
}
export async function surveyFollowupPlan(db:D1Database,bookId:string,versionId:string,response:SurveyResponse,at:Date){
 if(response.sourceKind!=='local-invitation'||response.kind!=='nps'||response.value>6)return null
 const book=await stmt(db,'SELECT * FROM buoy_playbooks WHERE id=?',bookId).first<Book>()
 if(!book?.enabled||book.revision!==versionId)return null
 const d=JSON.parse(book.document) as Definition
 const {accountId}=response
 if(!await stmt(db,"SELECT 1 FROM oa_operators WHERE id=? AND status='active'",d.ownerId).first())return null
 if(await stmt(db,enrollmentBlocked,bookId,accountId,reentryCutoff(at,d)).first())return null

 // Evaluate entry/exit rules with the new response and keep the database
 // fence on the original image. The caller writes both in the same batch.
 const image=await snapshot(db)
 const account=image.value.accounts.find(a=>a.id===accountId)
 insist(account?.revision===response.accountRevision,'Account changed before recording the reply. Please try again.',409)
 account.revision=response.resultRevision
 image.value.surveys.responses.push(response)
 try{
  return await enrollmentPlan(db,undefined,bookId,{accountId,operationKey:'survey-response:'+response.id},at,undefined,image,book,'survey-detractor')
 }catch(error){
  if(error instanceof Problem&&error.status===409)return null
  throw error
 }
}
export async function enroll(db:D1Database,actor:Actor|undefined,bookId:string,input:Record<string,unknown>,at=new Date(),intakeFence:D1PreparedStatement[]=[],versionId?:string,effects?:(childId:string)=>D1PreparedStatement[]){
 const plan=await enrollmentPlan(db,actor,bookId,input,at,versionId)
 if(plan.replayed){insist(!effects,'The child launch operation already exists. Reload the parent run.',409);return {id:plan.id,replayed:true}}
 await db.batch([...intakeFence,...plan.guards,...plan.statements.slice(0,-1),...(effects?effects(plan.id):[]),stmt(db,'DELETE FROM buoy_assertions')])
 return {id:plan.id,replayed:false}
}
export async function planChampionDeparture(db:D1Database,actor:Actor,bookId:string,accountId:string,personId:string,revision:string,clock:Date){
 const image=await snapshot(db)
 // Evaluate the account as it will be after confirmation. The original
 // snapshot still fences the batch that removes the role and starts the run.
 image.value.stakeholders=image.value.stakeholders.filter(role=>role.accountId!==accountId||role.personId!==personId||role.role!=='champion')
 image.value.accounts=image.value.accounts.map(account=>account.id===accountId?{...account,revision}:account)
 return enrollmentPlan(db,actor,bookId,{accountId,operationKey:'champion-departure:'+id()},clock,undefined,image)
}
async function advanceWebhook(env:Bindings,r:Run,step:Step,attempt:number,image:Awaited<ReturnType<typeof snapshot>>,accountRevision:string){
 const {DB:db}=env,at=now(),deliveryId=r.id+'.'+step.id
 const delivery={deliveryId,playbookId:r.playbook_id,versionId:r.version_id,runId:r.id,stepId:step.id,accountId:r.account_id}
 const result=(run:Run,outcome:WebhookResult,afterDispatch:boolean)=>{
  const accepted=outcome.webhookOutcome==='accepted'
  return transition(db,run,accepted?'running':'failed',now(),{}, {step:step.id,deliveryId,...outcome},attempt,[],accepted?step.next:r.cursor,null,outcome.error??null,afterDispatch?'webhook-result':'failed')
 }
 try {
  // A persisted claim is the only path to fetch. If the Worker stopped
  // before recording the result, a later advance marks it unconfirmed.
  if(r.due_at){
   if(at>=r.due_at)await result(r,unconfirmedWebhook,true)
   return false
  }
  const running=`NOT EXISTS(SELECT 1 FROM buoy_agent_settings WHERE singleton=1 AND disabled=1)
   AND NOT EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused=1)`
  const url=webhookEndpoint(step.url,env)
  const permission=`EXISTS(SELECT 1 FROM buoy_playbook_versions v JOIN oa_operators o ON v.published_by='person:'||o.id
   JOIN oa_operators holder ON holder.id=? AND holder.status='active'
   WHERE v.id=? AND o.status='active' AND o.role='owner')`
  const {allowed,unpaused}=(await stmt(db,`SELECT ${permission} AS allowed, (${running}) AS unpaused`,r.owner_id,r.version_id).first<{allowed:number;unpaused:number}>())!
  if(!unpaused)return false
  if(!url||!allowed){
   const error=url?'Webhook requires an active run owner and approving installation owner.':'The approved webhook endpoint is unavailable in this installation.'
   await result(r,{webhookOutcome:'blocked',error},false)
   return false
  }
  const deadline=new Date(Date.now()+30000).toISOString()
  const revision=await transition(db,r,'running',at,{accountRevision}, {step:step.id,deliveryId,webhookOutcome:'dispatching'},attempt,[fence(db,image),guard(db,`(${permission}) AND (${running})`,r.owner_id,r.version_id)],r.cursor,deadline,null,'webhook-dispatching')
  const outcome=await deliverWebhook(url,delivery)
  await result({...r,revision},outcome,true)
  return outcome.webhookOutcome==='accepted'
 } catch(error) {
  // A concurrent advance, evidence update, disable or erasure can win the
  // guard. Its revision is authoritative. A subsequent advance can recheck.
  if(error instanceof Error&&/CHECK constraint failed: ok=1/i.test(error.message))return false
  throw error
 }
}
// A signed call can commit exactly one internal transition. Cron, intake,
// native enrollment retries and follow-up after a person approval have no
// delegated authority. They must leave the cursor for a fresh policy call.
type SignedTick={revision:string;image:Awaited<ReturnType<typeof snapshot>>;guards:D1PreparedStatement[];commit:Commit}
export async function advance(env:Bindings,runId:string,clock=new Date(),signed?:SignedTick){
 // A signed tick commits its single transition through the caller's writer.
 const db=env.DB,move=writeTransition.bind(null,signed?.commit,db)
 const at=clock.toISOString()
 const delegated=await stmt(db,'SELECT 1 FROM buoy_delegated_plays WHERE run_id=?',runId).first()
 if(delegated&&!signed)return
 for(let tick=0;tick<(signed?1:33);tick++){
  const r=await getRun(db,runId)
  if(signed)insist(delegated&&r.revision===signed.revision,'Delegated run changed.',409)
  if(['completed','exited'].includes(r.status))return
  const book=await stmt(db,'SELECT enabled FROM buoy_playbooks WHERE id=?',r.playbook_id).first<{enabled:number}>()
  if(signed)insist(book?.enabled,'The playbook was disabled.',409)
  if(!book?.enabled)return
  const version=await stmt(db,'SELECT document FROM buoy_playbook_versions WHERE id=?',r.version_id).first<{document:string}>(),d=JSON.parse(version!.document) as Definition
  const image=signed?.image??await snapshot(db),a=evaluated(image.value,at.slice(0,10)).find(a=>a.account.id===r.account_id)
  if(signed)insist(a,'The account has been erased.',404)
  if(!a)return
  const attempt=(await stmt(db,'SELECT COALESCE(max(attempt),1) AS n FROM buoy_playbook_events WHERE run_id=? AND step_index=?',r.id,r.cursor).first<{n:number}>())!.n
  const s=d.steps[r.cursor]
  if(signed)insist(d.agentAudience&&(!s||['wait','branch','approval'].includes(s.kind)),'This step requires a separate decision.',409)
  // Reuse the exact image fenced by the signed step decision.
  const checks=()=>signed?.guards??[fence(db,image)]
  if(s?.kind==='webhook'&&r.due_at){await advanceWebhook(env,r,s,attempt,image,a.account.revision);return}
  if(d.exit&&matches(d.exit,a.values,a.people)){await move(r,'exited',at,inputs({rules:d.exit} as Step,a.values),{reason:'Exit criteria satisfied'},attempt,checks());return}
  if(r.status==='failed')return
  if(!s){await move(r,'completed',at,{}, {reason:'All selected steps completed'},attempt,checks());return}
  if(s.kind==='webhook'){if(await advanceWebhook(env,r,s,attempt,image,a.account.revision))continue;return}
  const values=inputs(s,a.values)
  const finish=async(result:Record<string,unknown>,next=s.next)=>move(r,'running',at,values,{step:s.id,...result},attempt,checks(),next)
  if(s.kind==='branch'){const matched=matches(s.rules!,a.values,a.people),next=branchDestination(matched,s.next,s.otherwise!);await finish({matched,next},next);continue}
  if(s.kind==='wait'){
   if(r.status!=='waiting'){
    const due=waitUntil(clock,s.seconds!)
    await move(r,'waiting',at,values,{step:s.id,dueAt:due,timeoutAt:s.timeoutSeconds?waitUntil(clock,s.timeoutSeconds):null},attempt,checks(),r.cursor,due)
    continue
   }
   const started=await stmt(db,"SELECT result FROM buoy_playbook_events WHERE run_id=? AND step_index=? AND status='waiting' AND attempt=? ORDER BY event_seq DESC LIMIT 1",r.id,r.cursor,attempt).first<{result:string}>(),timeout=JSON.parse(started!.result).timeoutAt as string|null
   const ready=waitReady(at,r.due_at!)&&(!s.rules||matches(s.rules,a.values,a.people))
   if(ready){await finish({waitSatisfied:true});continue}
   if(timeout&&at>=timeout)await move(r,'failed',at,values,{step:s.id,error:'Wait condition was not satisfied before its timeout.'},attempt,checks(),r.cursor,r.due_at,'Wait condition was not satisfied before its timeout.')
   return
  }
  if(s.kind==='task'){
   // Only the signed task action can consume a delegated step. Polling,
   // republishing and reviewing an old proposal never confer that authority.
   if(s.delegated)return
   const link=await stmt(db,'SELECT p.id,p.status,p.account_revision FROM buoy_playbook_proposals x JOIN buoy_proposals p ON p.id=x.proposal_id WHERE x.run_id=? AND x.step_index=?',r.id,r.cursor).first<{id:string;status:string;account_revision:string}>()
   if(link?.status==='approved'){await finish({proposalId:link.id,taskCreated:true});continue}
   if(r.status==='approval')return
   if(!await stmt(db,"SELECT id FROM oa_operators WHERE id=? AND status='active'",r.owner_id).first()){await move(r,'failed',at,{}, {step:s.id,error:'Run owner is inactive. Choose an active owner when retrying.'},attempt,[],r.cursor,null,'Run owner is inactive. Choose an active owner when retrying.');return}
   const timingRow=await stmt(db,"SELECT value FROM buoy_settings WHERE key='tasks'").first<{value:string}>(),timing=timingRow?JSON.parse(timingRow.value):DEFAULT_TASK_TIMING,on=localTime(timing.timeZone??null,clock).date
   const hierarchy=await hierarchyApprovalImage(db,r.account_id),adoptionProof=await hasAggregateHealth(db)?await aggregateProof(image.value,r.account_id):undefined
   const proposalId=id(),payload={title:s.title,dueDate:new Date(Date.parse(on)+s.dueDays!*86400000).toISOString().slice(0,10),ownerId:r.owner_id,priority:'medium',type:'general',playRun:r.id,playStep:r.cursor,playTimeZone:timing.timeZone??'UTC',...(hierarchy.proof?{hierarchyProof:hierarchy.proof}:{}),...(adoptionProof?{adoptionProof}:{})}
   await move(r,'approval',at,{}, {step:s.id,proposalId,accountRevision:a.account.revision},attempt,[fence(db,image),guard(db,"COALESCE((SELECT value FROM buoy_settings WHERE key='tasks'),'')=?",timingRow?.value??''),hierarchyApprovalFence(db,hierarchy),stmt(db,"INSERT INTO buoy_proposals(id,account_id,kind,account_revision,snapshot,payload,status,prepared_by,prepared_at) VALUES(?,?,'playbook',?,?,?,'prepared',?,?)",proposalId,r.account_id,a.account.revision,JSON.stringify(a.account),JSON.stringify(payload),'playbook:'+r.playbook_id,at),stmt(db,'INSERT INTO buoy_playbook_proposals(run_id,step_index,proposal_id) VALUES(?,?,?) ON CONFLICT(run_id,step_index) DO UPDATE SET proposal_id=excluded.proposal_id',r.id,r.cursor,proposalId),stmt(db,'UPDATE buoy_playbook_runs SET account_revision=? WHERE id=?',a.account.revision,r.id),...accountAudit(db,automation(r),r.account_id,'playbook.step-prepared')]);return
  }
  if(s.kind==='email-draft'){
   if(r.status==='approval')return
   const contacts=draftContacts(image.value,r.account_id)
   // Retain source revisions in the run journal. Render customer text only while the draft is current.
   await move(r,'approval',at,{}, {step:s.id,draftContactRevision:contacts.length===1?contacts[0].revision:null,accountRevision:a.account.revision},attempt,checks())
   return
  }
  if(s.kind==='approval'||s.kind==='external'||s.kind==='fields'||s.kind==='playbook'){
   const status=s.kind==='external'?'receipt':'approval';if(r.status===status)return
   await move(r,status,at,{}, {step:s.id,title:s.title,channel:s.channel??null,externalWork:s.kind==='external',...(s.kind==='fields'?{changes:fieldDiff(image.value,r.account_id,s.values!)}:{}),...(s.kind==='playbook'?{childPlaybookId:s.playbookId,childVersion:s.playbookVersion}:{}),accountRevision:a.account.revision},attempt,[...checks(),stmt(db,'UPDATE buoy_playbook_runs SET account_revision=? WHERE id=?',a.account.revision,r.id)]);return
  }
 }
}
export async function act(env:Bindings,actor:Actor,runId:string,input:Record<string,unknown>){
 const db=env.DB
 requirePerson(actor)
 insist(Object.keys(input).every(k=>['revision','action','reference','outcome','ownerId'].includes(k)),'Unsupported run action field.')
 const r=await getRun(db,runId);insist(input.revision===r.revision,'Run changed. Reload before acting.',409)
 if(input.action==='stop'){
  await stopRun(db,actor,r,[authority(db,actor,true)])
  return getRun(db,runId)
 }
 const version=await stmt(db,'SELECT document FROM buoy_playbook_versions WHERE id=?',r.version_id).first<{document:string}>(),d=JSON.parse(version!.document) as Definition,s=d.steps[r.cursor],at=now()
 insist(s?.kind!=='email-draft','Use the email draft review for this step.',409)
 const attempt=(await stmt(db,'SELECT COALESCE(max(attempt),1) AS n FROM buoy_playbook_events WHERE run_id=? AND step_index=?',r.id,r.cursor).first<{n:number}>())!.n
 const image=await snapshot(db),a=evaluated(image.value,at.slice(0,10)).find(a=>a.account.id===r.account_id);insist(a,'Account no longer exists.',404)
 const extra=[authority(db,actor,true),fence(db,image)]
 if(input.action==='review'){
  insist(['approval','receipt'].includes(r.status),'Only pending work can be reviewed.',409)
  await transition(db,r,s.kind==='task'?'running':r.status,at,inputs(s,a.values),{reviewedBy:'person:'+actor.id,accountRevision:a.account.revision,...(s.kind==='fields'?{changes:fieldDiff(image.value,r.account_id,s.values!)}:{})},attempt,[...extra,stmt(db,'UPDATE buoy_playbook_runs SET account_revision=? WHERE id=?',a.account.revision,r.id)])
 }else if(input.action==='retry'||input.action==='confirm-delivery'){
  insist(r.status==='failed','This action requires a failed step.',409)
  const last=s.kind==='webhook'?await stmt(db,'SELECT status FROM buoy_playbook_events WHERE run_id=? AND step_index=? ORDER BY event_seq DESC LIMIT 1',r.id,r.cursor).first<{status:string}>():null
  if(input.action==='confirm-delivery'){
   insist(last?.status==='webhook-result','Only a dispatched webhook with a failed or unconfirmed result can be resolved as delivered.',409)
   const reference=text(input.reference,'Receiver evidence confirming delivery',1000)
   await transition(db,r,'running',at,{}, {step:s.id,deliveryId:r.id+'.'+s.id,webhookOutcome:'reported-delivered',recordedBy:'person:'+actor.id,reference,providerVerified:false},attempt,extra,s.next,null,null,'webhook-resolution')
  }else{
   const ownerId=input.ownerId===undefined?r.owner_id:text(input.ownerId,'Run owner',100)
   const reference=last?.status==='webhook-result'?text(input.reference,'Receiver evidence confirming it is safe to retry',1000):undefined
   await transition(db,r,'running',at,{}, {retriedBy:'person:'+actor.id,previousAttempt:attempt,reference},attempt+1,[...extra,guard(db,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active')",ownerId),stmt(db,'UPDATE buoy_playbook_runs SET owner_id=? WHERE id=?',ownerId,r.id)])
  }
 }else{
  insist(s&&((input.action==='approve'&&(s.kind==='approval'||s.kind==='fields'||s.kind==='playbook')&&r.status==='approval')||(input.action==='receipt'&&s.kind==='external'&&r.status==='receipt')),'This step does not accept that action.',409)
  insist(a.account.revision===r.account_revision,'Account evidence changed. Review current inputs before acting.',409)
  insist(!d.exit||!matches(d.exit,a.values,a.people),'Exit criteria are met. Advance the run before acting.',409)
  const reference=text(input.reference,'Approval or external-work evidence',1000)
  if(s.kind==='fields')extra.push(...fieldWrites(db,actor,image.value,r.account_id,s.values!,reference))
  const failed=input.action==='receipt'&&input.outcome==='failed'
  if(input.action==='receipt')insist(input.outcome==='succeeded'||input.outcome==='failed','Choose succeeded or failed external work.')
  if(s.kind==='playbook'){
   await enroll(db,actor,s.playbookId!,{accountId:r.account_id,operationKey:'child:'+r.id+':'+r.cursor},new Date(),[enabled(db,r),...extra],s.playbookVersion,childId=>[
    event(db,r,'running',at,{}, {step:s.id,recordedBy:'person:'+actor.id,reference,childRunId:childId,childVersion:s.playbookVersion},attempt),
    stmt(db,'UPDATE buoy_playbook_runs SET parent_run_id=?,parent_step=? WHERE id=?',r.id,r.cursor,childId),
    stmt(db,"UPDATE buoy_playbook_runs SET status='running',cursor=?,revision=?,updated_at=?,due_at=NULL,error=NULL WHERE id=?",s.next,id(),at,r.id)
   ])
  }else await transition(db,r,failed?'failed':'running',at,inputs(s,a.values),{step:s.id,recordedBy:'person:'+actor.id,reference,outcome:input.outcome??'approved',providerVerified:false,...(s.kind==='fields'?{changedFields:Object.keys(s.values!)}:{})},attempt,extra,failed?r.cursor:s.next,null,failed?'External work was reported failed. Review the recorded evidence before retrying.':null)
 }
 if(s?.kind==='fields'&&input.action==='approve'){const {recalculateScorecards}=await import('../scorecards');const {reconcile}=await import('../segments');await recalculateScorecards(db);await reconcile(db,actor)}
 await advance(env,runId)
 return getRun(db,runId)
}
async function draftAuthority(db:D1Database,actor:Actor,accountId:string){
 if(actor.kind==='person'&&['owner','admin'].includes(actor.role))return [authority(db,actor,true)]
 const access=await roleAccess(db,actor),scope=await scopeImage(db)
 const account=scope.value.accounts.find(a=>a.id===accountId)
 insist(access.permissions.playbooks==='draft'&&account?.ownerId===actor.id&&readableIds(scope.value,actor,access).includes(accountId),'Email draft review requires access to your own account.',403)
 return [roleFence(db,actor,access),scopeFence(db,scope)]
}

/** Staff send a reviewed draft from their own mailbox. It is not given out for somebody who said stop. */
const writable=async(db:D1Database,accountId:string,contactId:string)=>{const held=await stopHold(db,accountId,contactId);insist(!held,held??'',409)}
export async function actOnEmailDraft(env:Bindings,actor:Actor,accountId:string,runId:string,input:Record<string,unknown>){
 const db=env.DB
 insist(Object.keys(input).every(key=>['revision','action','contactId'].includes(key)),'Unsupported email draft action field.')
 insist(typeof input.action==='string'&&['review','check-draft','finish-draft'].includes(input.action),'Choose an email draft review action.')
 const access=await draftAuthority(db,actor,accountId)
 const r=await getRun(db,runId)
 insist(r.account_id===accountId,'Playbook run not found for this account.',404)
 insist(input.revision===r.revision,'Run changed. Prepare the draft for review again.',409)
 const version=await stmt(db,'SELECT document FROM buoy_playbook_versions WHERE id=?',r.version_id).first<{document:string}>()
 const config=JSON.parse(version!.document) as Definition,step=config.steps[r.cursor]
 insist(r.status==='approval'&&step?.kind==='email-draft','This email draft is no longer awaiting review.',409)
 const at=now(),image=await snapshot(db)
 const evaluatedAccount=evaluated(image.value,at.slice(0,10)).find(item=>item.account.id===accountId)
 insist(evaluatedAccount&&(!config.exit||!matches(config.exit,evaluatedAccount.values,evaluatedAccount.people)),'This email draft is no longer awaiting review.',409)
 const {account}=evaluatedAccount
 const extra=[...access,fence(db,image)],contacts=draftContacts(image.value,accountId)
 if(input.action==='review'){
  const contact=contacts.find(p=>p.id===input.contactId)
  insist(contact,'Choose a contact linked to this account.')
  await writable(db,accountId,contact.id)
  await transition(db,r,'approval',at,{}, {step:step.id,draftContactRevision:contact.revision,accountRevision:account.revision,reviewedBy:'person:'+actor.id},1,extra)
  return
 }
 const prepared=await stmt(db,'SELECT result FROM buoy_playbook_events WHERE run_id=? AND step_index=? ORDER BY event_seq DESC LIMIT 1',r.id,r.cursor).first<{result:string}>()
 const source=prepared?JSON.parse(prepared.result) as DraftSource:null
 insist(source&&account.revision===source.accountRevision&&contacts.some(p=>p.revision===source.draftContactRevision),'Contact or account evidence changed. Prepare the draft for review again.',409)
 if(input.action==='check-draft'){
  await writable(db,accountId,contacts.find(p=>p.revision===source.draftContactRevision)!.id)
  await db.batch([enabled(db,r),...extra,stmt(db,'DELETE FROM buoy_assertions')])
  return
 }
 await transition(db,r,'running',at,{}, {step:step.id,draftReviewedBy:'person:'+actor.id},1,extra,step.next)
 await advance(env,runId)
}

export async function emailDraftState(db:D1Database,actor:Actor,accountId:string){
 const access=await draftAuthority(db,actor,accountId)
 const rows=await stmt(db,`SELECT r.id,r.revision,r.cursor,v.document,
  (SELECT e.result FROM buoy_playbook_events e WHERE e.run_id=r.id AND e.step_index=r.cursor ORDER BY e.event_seq DESC LIMIT 1) AS result
  FROM buoy_playbook_runs r JOIN buoy_playbooks p ON p.id=r.playbook_id JOIN buoy_playbook_versions v ON v.id=r.version_id
  WHERE r.account_id=? AND r.status='approval' AND p.enabled=1 AND json_extract(v.document,'$.steps['||r.cursor||'].kind')='email-draft'
  ORDER BY r.started_at DESC,r.id LIMIT 100`,accountId).all<Pick<Run,'id'|'revision'|'cursor'> & {document:string;result:string|null}>()
 if(!rows.results.length)return []
 const image=await snapshot(db)
 const a=evaluated(image.value,now().slice(0,10)).find(a=>a.account.id===accountId)
 if(!a)return []
 const contacts=draftContacts(image.value,accountId)
 const held=new Set((await Promise.all(contacts.map(async p=>await stopHold(db,accountId,p.id)?[p.id]:[]))).flat())
 const drafts=rows.results.flatMap(r=>{
  const config=JSON.parse(r.document) as Definition,step=config.steps[r.cursor]
  if(config.exit&&matches(config.exit,a.values,a.people))return []
  const source=r.result?JSON.parse(r.result) as DraftSource:null
  const contact=contacts.find(p=>p.revision===source?.draftContactRevision)
  const content=contact&&!held.has(contact.id)&&a.account.revision===source?.accountRevision?fillEmailDraft(step.template!,a.account,contact):null
  return [{id:r.id,revision:r.revision,title:step.title,contacts:contacts.map(p=>({id:p.id,displayName:p.name})),contactId:contact?.id??null,content,stale:!!source?.draftContactRevision&&!content}]
 })
 await db.batch([...access,fence(db,image),stmt(db,'DELETE FROM buoy_assertions')])
 return drafts
}

export async function alertFailures(db:D1Database){
 // A webhook retry still counts until it successfully moves past the failed step.
 const crossings=`WITH crossings AS (
  SELECT v.id,min(r.account_id) AS account_id,count(*) AS failures,
   json_extract(v.document,'$.failureThreshold') AS threshold,json_extract(v.document,'$.name') AS name
  FROM buoy_playbook_versions v JOIN buoy_playbook_runs r ON r.version_id=v.id
  WHERE NOT EXISTS(SELECT 1 FROM buoy_delegated_plays d WHERE d.run_id=r.id)
   AND (r.status='failed' OR (r.status='running' AND EXISTS (
   SELECT 1 FROM buoy_playbook_events e WHERE e.run_id=r.id AND e.step_index=r.cursor
   AND e.status IN('failed','webhook-result') AND json_extract(e.result,'$.webhookOutcome') IN('blocked','http-error','unconfirmed')
  )))
  GROUP BY v.id HAVING count(*)>=threshold
 )`
 // Reconcile from the live count in one transaction so competing advances
 // cannot close and reopen an episode using outdated counts.
 await db.batch([
  stmt(db,crossings+` INSERT OR IGNORE INTO buoy_playbook_alerts(version_id) SELECT id FROM crossings`),
  stmt(db,crossings+` UPDATE buoy_playbook_alerts SET opened=0 WHERE opened=1 AND version_id NOT IN(SELECT id FROM crossings)`),
  stmt(db,crossings+` UPDATE buoy_playbook_alerts SET opened=1,episode=episode+1 WHERE opened=0 AND version_id IN(SELECT id FROM crossings)`),
  stmt(db,crossings+` INSERT OR IGNORE INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at)
   SELECT lower(hex(randomblob(16))),o.id,c.account_id,'signal','playbook-failure:'||a.version_id||':'||a.episode,
    'Playbook failure threshold crossed',c.name||': '||c.failures||' unresolved failed runs; threshold '||c.threshold||
    '. Review Playbooks on the account. Slack delivery is unavailable.',?
   FROM crossings c JOIN buoy_playbook_alerts a ON a.version_id=c.id CROSS JOIN oa_operators o
   WHERE a.opened=1 AND o.status='active' AND o.role IN('owner','admin')`,now()),
 ])
}
export async function runPlaybooks(env:Bindings,clock=new Date()){
 const db=env.DB
 const books=(await db.prepare('SELECT * FROM buoy_playbooks WHERE enabled=1 ORDER BY id').all<Book>()).results
 if(!books.length)return
 const image=await snapshot(db),accounts=evaluated(image.value,clock.toISOString().slice(0,10)),calendar=localTime((await taskTiming(db)).timeZone,clock).date
 for(const book of books){const d=JSON.parse(book.document) as Definition;if(d.trigger.kind==='manual'||d.trigger.kind==='webhook')continue
  for(const a of accounts){let matching=false
   if(d.trigger.kind==='rule')matching=matches(d.trigger.rules!,a.values,a.people)
   if(d.trigger.kind==='stage')matching=a.stage===d.trigger.stage
   if(d.trigger.kind==='contract-start'){const day=a.values['revenue.contractStart'];matching=typeof day==='string'&&(Date.parse(day)-Date.parse(calendar))/86400000===d.trigger.days}
   if(d.trigger.kind==='renewal')matching=(Date.parse(a.account.renewalDate)-Date.parse(calendar))/86400000===d.trigger.days
   if(d.trigger.kind==='segment')matching=image.value.entries.some(e=>e.accountId===a.account.id&&e.segmentId===d.trigger.segmentId&&!e.exitedAt)
   const previous=await stmt(db,'SELECT matching,interval_id FROM buoy_playbook_triggers WHERE playbook_id=? AND account_id=?',book.id,a.account.id).first<{matching:number;interval_id:string}>()
   const interval=matching&&!previous?.matching?id():previous?.interval_id??id()
   if(matching&&!previous?.matching){
    try{await enroll(db,undefined,book.id,{accountId:a.account.id,operationKey:'trigger:'+interval},clock)}catch(error){if(!(error instanceof Error)||!(/constraint|criteria|Re-enrollment|record or authority/i.test(error.message)))throw error}
   }
   await stmt(db,'INSERT INTO buoy_playbook_triggers(playbook_id,account_id,matching,interval_id) VALUES(?,?,?,?) ON CONFLICT(playbook_id,account_id) DO UPDATE SET matching=excluded.matching,interval_id=excluded.interval_id',book.id,a.account.id,Number(matching),interval).run()
  }
 }
 const runs=(await db.prepare(`SELECT id FROM buoy_playbook_runs WHERE ${active} AND NOT EXISTS(SELECT 1 FROM buoy_delegated_plays d WHERE d.run_id=buoy_playbook_runs.id) ORDER BY COALESCE(checked_at,''),updated_at,id LIMIT 100`).all<{id:string}>()).results
 for(const run of runs){await advance(env,run.id,clock);await stmt(db,'UPDATE buoy_playbook_runs SET checked_at=? WHERE id=?',clock.toISOString(),run.id).run()}
 await alertFailures(db)
}
export async function playState(db:D1Database,actor:Actor,accountId?:string){
 requirePerson(actor)
 const books=(await db.prepare(`SELECT p.*,d.version_id AS private_version FROM buoy_playbooks p
  LEFT JOIN buoy_private_publications d ON d.version_id=p.revision ORDER BY p.published_at,p.id`).all<Book&{private_version:string|null}>()).results
 const runs=(await stmt(db,`SELECT id,playbook_id,version_id,account_id,entry_key,owner_id,cursor,status,revision,account_revision,started_at,updated_at,due_at,error,parent_run_id,parent_step FROM buoy_playbook_runs ${accountId?'WHERE account_id=?':''} ORDER BY started_at DESC,id LIMIT 100`,...(accountId?[accountId]:[])).all<Run>()).results
 const events=await Promise.all(runs.map(async r=>({runId:r.id,events:(await stmt(db,'SELECT step_index AS stepIndex,attempt,status,inputs,result,recorded_at AS recordedAt FROM buoy_playbook_events WHERE run_id=? ORDER BY event_seq',r.id).all<{stepIndex:number;attempt:number;status:string;inputs:string;result:string;recordedAt:string}>()).results.map(e=>({...e,inputs:JSON.parse(e.inputs),result:JSON.parse(e.result)}))})))
 const versions=(await stmt(db,'SELECT id,document FROM buoy_playbook_versions WHERE id IN(SELECT value FROM json_each(?))',JSON.stringify(runs.map(r=>r.version_id))).all<{id:string;document:string}>()).results
 const delegated=(await stmt(db,`SELECT run_id,delivery_id,route,status,reason,requested_at,delivered_at,response,responded_at
  FROM buoy_delegated_plays WHERE run_id IN (SELECT value FROM json_each(?))`,JSON.stringify(runs.map(r=>r.id)))
  .all<{run_id:string;delivery_id:string|null;route:string;status:string|null;reason:string|null;requested_at:string|null;delivered_at:string|null;response:string|null;responded_at:string|null}>()).results.map(d=>({...d,status:d.status&&outcomeName(d.status,d.route)}))
 const links=(await db.prepare('SELECT * FROM buoy_playbook_proposals').all<{run_id:string;step_index:number;proposal_id:string}>()).results
 return {fields:segmentFields((await snapshot(db)).value),definitions:books.map(b=>({id:b.id,revision:b.revision,...(b.private_version?{privatePublication:true}:{}),config:JSON.parse(b.document) as Definition})),runs:runs.map(r=>({...r,delegation:delegated.find(d=>d.run_id===r.id),config:JSON.parse(versions.find(v=>v.id===r.version_id)!.document) as Definition,events:events.find(e=>e.runId===r.id)!.events,proposalId:links.find(x=>x.run_id===r.id&&x.step_index===r.cursor)?.proposal_id??null})),interpretation:'Delivery attempts show the webhook receiver’s HTTP response. External-work receipts are unverified human reports. Disabled playbooks freeze existing runs; earlier versions remain pinned.'}
}

// A published task supplies the owner, wording and calendar offset. Expose
// only the current step, never the rest of a playbook or another account.
async function delegatedSteps(db:D1Database,accountId:string,clock:Date){
 const timing=await stmt(db,"SELECT value FROM buoy_settings WHERE key='tasks'").first<{value:string}>()
 const {timeZone}=timing?JSON.parse(timing.value):DEFAULT_TASK_TIMING
 const on=localTime(timeZone??null,clock).date
 const rows=await stmt(db,`SELECT r.*,v.document FROM buoy_playbook_runs r
  JOIN buoy_playbooks b ON b.id=r.playbook_id AND b.enabled=1
  JOIN buoy_playbook_versions v ON v.id=r.version_id AND v.playbook_id=b.id
  WHERE r.account_id=? AND r.status='running'
  AND NOT EXISTS(SELECT 1 FROM buoy_delegated_plays d WHERE d.run_id=r.id)
  AND NOT EXISTS(SELECT 1 FROM buoy_private_publications x WHERE x.version_id=v.id)
  AND json_extract(v.document,'$.steps['||r.cursor||'].delegated')=1
  AND NOT EXISTS(SELECT 1 FROM buoy_playbook_proposals x WHERE x.run_id=r.id AND x.step_index=r.cursor)
  ORDER BY r.id`,accountId).all<Run&{document:string}>()
 return rows.results.map(r=>{
  const config=JSON.parse(r.document) as Definition,step=config.steps[r.cursor]
  const dueDate=new Date(Date.parse(on)+step.dueDays!*86400000).toISOString().slice(0,10)
  return {r,config,step,dueDate,timing:timing?.value??'',timeZone:timeZone??'UTC'}
 })
}

export async function delegatedTasks(db:D1Database,accountId:string){
 return (await delegatedSteps(db,accountId,new Date())).map(({r,step,dueDate})=>({
  run:{id:r.id,revision:r.revision},title:step.title,dueDate,
 }))
}

type DelegatedTask={accountId:string;run:Record<string,unknown>;title:string;dueDate:string;taskId:string;at:string;revision:string}
export async function delegatedStep(db:D1Database,image:Awaited<ReturnType<typeof snapshot>>,task:DelegatedTask){
 const {accountId,run,title,dueDate,taskId,at,revision}=task
 const pending=(await delegatedSteps(db,accountId,new Date(at))).find(({r})=>r.id===run.id&&r.revision===run.revision)
 insist(pending,'The delegated step is no longer available.',409)
 const {r,config,step,timing,timeZone}=pending
 insist(step.kind==='task'&&step.delegated&&step.title===title&&dueDate===pending.dueDate,'Review the current delegated task details.',409)
 const a=evaluated(image.value,at.slice(0,10)).find(a=>a.account.id===accountId)
 insist(a&&(!config.exit||!matches(config.exit,a.values,a.people)),'The account no longer qualifies for this step.',409)
 const finished=step.next===config.steps.length
 // The task, link, run event and cursor commit together. Leave any next
 // step to the ordinary engine, including its independent approval gates.
 return {ownerId:r.owner_id,payload:{playRun:r.id,playStep:r.cursor,playTimeZone:timeZone},
  guards:[enabled(db,r),guard(db,"COALESCE((SELECT value FROM buoy_settings WHERE key='tasks'),'')=?",timing)],
  writes:taskStepWrites(db,r,step,finished,taskId,at,a.account.revision,revision)}
}
