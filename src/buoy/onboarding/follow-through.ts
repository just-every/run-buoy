import {accountAudit} from '../audit-records'
import {guard,id,insist,now,stmt,type Actor} from '../core'
import {recordPortalReminder} from '../portal/onboarding-reminders'
import {planAccess} from '../plans/access'
import {localTime} from '../settings'
import {forecastOnboarding,type DateChange,type Onboarding,type TrackedTask} from './follow-through-model'

type Task = TrackedTask & {ownerId:string|null}
type Project = {id:string;accountId:string;revision:string;config:string;staffOwnerId:string|null;csmId:string|null;taskSnapshot:string}
type TaskSnapshot = {accountRevision:string;timeZone:string|null;tasks:Task[]}
type Draft = {id:string;planRevision:string;taskSnapshot:string;changes:string;preparedAt:string}
const TASKS=`SELECT json_group_array(json_object('id',id,'title',title,'dueDate',due_date,'completedAt',completed_at,'ownerId',owner_id))
 FROM (SELECT t.* FROM buoy_tasks t JOIN json_each(p.document,'$.onboarding.tasks') j
 ON t.id=json_extract(j.value,'$.taskId') WHERE t.account_id=p.account_id AND t.type='onboarding' ORDER BY t.id)`
const SNAPSHOT=`json_object('accountRevision',a.revision,
 'timeZone',(SELECT json_extract(value,'$.timeZone') FROM buoy_settings WHERE key='tasks'),'tasks',json((${TASKS})))`
const PROJECT_TABLES='buoy_success_plans p JOIN buoy_accounts a ON a.id=p.account_id'
const PROJECTS=`SELECT p.id,p.account_id AS accountId,p.revision,p.staff_owner_id AS staffOwnerId,
 (SELECT owner_id FROM buoy_account_owners WHERE account_id=p.account_id) AS csmId,
 json_extract(p.document,'$.onboarding') AS config,${SNAPSHOT} AS taskSnapshot
 FROM ${PROJECT_TABLES} WHERE json_type(p.document,'$.onboarding')='object'`
const RUN_ALLOWED=`(SELECT disabled FROM buoy_agent_settings WHERE singleton=1)=0
 AND NOT EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused=1)`
const CURRENT=`EXISTS(SELECT 1 FROM ${PROJECT_TABLES} WHERE p.id=? AND p.account_id=? AND p.revision=? AND ${SNAPSHOT}=?)`
const currentParams=(p:Project)=>[p.id,p.accountId,p.revision,p.taskSnapshot]
const STAFF=`SELECT 1 FROM oa_operators o WHERE o.id=? AND o.status='active'
 AND NOT EXISTS(SELECT 1 FROM buoy_portal_recipients r WHERE r.operator_id=o.id OR r.email=o.email)`
function notice(db:D1Database,project:Project,personId:string,source:string,title:string,body:string,stamp:string,type:'assignment'|'signal',recipientCheck:string,...recipientParams:string[]){
 return stmt(db,`INSERT INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at,email)
 SELECT ?,?,?,?,?,?,?,?,'in-app' WHERE ${CURRENT} AND ${RUN_ALLOWED} AND EXISTS(${STAFF}) AND (${recipientCheck})
 ON CONFLICT(person_id,source) DO NOTHING`,id(),personId,project.accountId,type,source,title,body,stamp,...currentParams(project),personId,...recipientParams)
}

export async function runOnboarding(db:D1Database,at:Date){
 const stamp=at.toISOString()
 const projects=(await db.prepare(`${PROJECTS} AND ${RUN_ALLOWED} ORDER BY p.id`).all<Project>()).results
 for(const project of projects){
  const config=JSON.parse(project.config) as Onboarding
  const {tasks,timeZone}=JSON.parse(project.taskSnapshot) as TaskSnapshot
  const today=localTime(timeZone,at).date
  const {changes,blockers}=forecastOnboarding(config,tasks,today,timeZone)
  const statements:D1PreparedStatement[]=[]
  for(const task of tasks){
   if(task.completedAt||task.dueDate>=today)continue
   if(config.tasks.find(t=>t.taskId===task.id)?.customer){
    statements.push(recordPortalReminder(db,project.id,task.id,today,stamp,Math.max(at.getTime(),Date.now())))
   }else{
    const handler=task.ownerId??project.staffOwnerId
    if(handler)statements.push(notice(db,project,handler,'onboarding-task:'+task.id,'Overdue onboarding task',
     `${task.title} was due ${task.dueDate}.`,stamp,'assignment','1'))
   }
  }
  if(changes.length){
   statements.push(stmt(db,`INSERT INTO buoy_onboarding_reschedules(plan_id,id,plan_revision,task_snapshot,changes,prepared_at)
    SELECT ?,?,?,?,?,? WHERE ${CURRENT} AND ${RUN_ALLOWED}
    ON CONFLICT(plan_id) DO UPDATE SET id=excluded.id,plan_revision=excluded.plan_revision,
     task_snapshot=excluded.task_snapshot,changes=excluded.changes,prepared_at=excluded.prepared_at
    WHERE excluded.prepared_at>=buoy_onboarding_reschedules.prepared_at AND
     (excluded.plan_revision!=buoy_onboarding_reschedules.plan_revision OR excluded.task_snapshot!=buoy_onboarding_reschedules.task_snapshot
     OR excluded.changes!=buoy_onboarding_reschedules.changes)`,project.id,id(),project.revision,project.taskSnapshot,JSON.stringify(changes),stamp,...currentParams(project)))
  }
  if(project.csmId&&blockers.length){
   const source='onboarding-risk:'+JSON.stringify([project.id,config.goLiveOn,blockers.map(t=>t.id)])
   statements.push(notice(db,project,project.csmId,source,'Onboarding go-live at risk',
    `Target ${config.goLiveOn}. Blocking tasks: ${blockers.map(t=>t.title+' (due '+t.dueDate+')').join('; ')}.`,
    stamp,'signal','EXISTS(SELECT 1 FROM buoy_account_owners WHERE account_id=? AND owner_id=?)',project.accountId,project.csmId))
  }
  if(statements.length)await db.batch(statements)
 }
}

async function projectState(db:D1Database,accountId:string,planId?:string){
 const [projects,drafts]=await db.batch([
  stmt(db,`${PROJECTS} AND p.account_id=? AND (? IS NULL OR p.id=?)`,accountId,planId??null,planId??null),
  stmt(db,`SELECT r.plan_id AS planId,r.id,r.plan_revision AS planRevision,r.task_snapshot AS taskSnapshot,r.changes,r.prepared_at AS preparedAt
   FROM buoy_onboarding_reschedules r JOIN buoy_success_plans p ON p.id=r.plan_id WHERE p.account_id=?`,accountId)
 ])
 const byPlan=new Map((drafts.results as (Draft&{planId:string})[]).map(d=>[d.planId,d]))
 return (projects.results as Project[]).map(project=>{
  const draft=byPlan.get(project.id)
  return {project,draft:draft?.planRevision===project.revision&&draft.taskSnapshot===project.taskSnapshot?draft:undefined}
 })
}

const mayApprove=(actor:Actor,canEdit:boolean,csmId:string|null)=>canEdit&&(['owner','admin'].includes(actor.role)||actor.id===csmId)

export async function onboardingState(db:D1Database,accountId:string,actor:Actor,canEdit:boolean){
 return Object.fromEntries((await projectState(db,accountId)).map(({project,draft})=>{
  const {tasks,timeZone}=JSON.parse(project.taskSnapshot) as TaskSnapshot
  const forecast=forecastOnboarding(JSON.parse(project.config),tasks,localTime(timeZone).date,timeZone)
  return [project.id,{
   tasks:tasks.map(({ownerId:_,...task})=>task),
   blockers:forecast.blockers.map(task=>task.id),
   proposal:draft&&JSON.stringify(forecast.changes)===draft.changes
    ?{id:draft.id,changes:JSON.parse(draft.changes) as DateChange[],preparedAt:draft.preparedAt}:null,
   canApprove:mayApprove(actor,canEdit,project.csmId)
  }]
 }))
}

export async function approveOnboarding(db:D1Database,actor:Actor,accountId:string,planId:string,proposalId:unknown){
 const access=await planAccess(db,actor,accountId,true)
 const [entry]=await projectState(db,accountId,planId)
 insist(entry,'Onboarding plan not found.',404)
 const {project,draft}=entry
 insist(mayApprove(actor,access.canEdit,project.csmId),'The account CSM, owner or administrator must approve these dates.',403)
 insist(draft&&draft.id===proposalId,'The proposed dates changed. Reload and review the current schedule.',409)
 const {tasks,timeZone}=JSON.parse(project.taskSnapshot) as TaskSnapshot
 const today=localTime(timeZone).date
 const changes=JSON.parse(draft.changes) as DateChange[]
 const current=forecastOnboarding(JSON.parse(project.config),tasks,today,timeZone)
 insist(JSON.stringify(current.changes)===draft.changes,'The proposed dates are stale. Reload after the next hourly run.',409)
 await db.batch([
  ...access.fences(),guard(db,CURRENT,...currentParams(project)),
  guard(db,'EXISTS(SELECT 1 FROM buoy_onboarding_reschedules WHERE plan_id=? AND id=?)',planId,draft.id),
  ...changes.map(change=>stmt(db,'UPDATE buoy_tasks SET due_date=? WHERE id=? AND account_id=?',change.to,change.taskId,accountId)),
  stmt(db,'DELETE FROM buoy_onboarding_reschedules WHERE plan_id=?',planId),
  ...accountAudit(db,actor,accountId,'onboarding.dates-approved',JSON.stringify(changes)),
  stmt(db,'DELETE FROM buoy_assertions')
 ])
 return {id:draft.id,approvedAt:now()}
}
