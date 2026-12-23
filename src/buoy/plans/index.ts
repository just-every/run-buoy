import {approveOnboarding,onboardingState} from '../onboarding/follow-through'
import {onboardingConfig} from '../onboarding/follow-through-model'
import {planAccess} from './access'
import {accountAuthority} from '../door/authority'
import {accountAudit} from '../audit-records'
import {sharingState} from '../portal'
import {Hono} from 'hono'
import type {Bindings} from '../../auth.server'
import {jsonBody} from '../access'
import {commit,date,guard,id,insist,now,object,requirePerson,stmt,text,type Actor} from '../core'
import {ACTIVE_COLLEAGUE,COLLEAGUE} from '../staff'
import {outcomeState} from '../outcomes/report'
import {inputImage} from '../scorecards/inputs'
import {PLAN_SQL,planProjection,goalReadiness,type Milestone,type PlanDocument,type RecoveryAction,type PlanRow,type Objective} from './model'
const keys=(value:Record<string,unknown>,allowed:string[])=>insist(Object.keys(value).every(k=>allowed.includes(k)),'Unsupported success plan property.')
export async function plansState(db:D1Database,actor:Actor,accountId:string){
 const access=await planAccess(db,actor,accountId)
 insist(await stmt(db,'SELECT 1 FROM buoy_accounts WHERE id=?',accountId).first(),'Account not found.',404)
 const image=await inputImage(db,new Date()),values=image.accounts.find(a=>a.accountId===accountId)!.inputs.values
 const rows=JSON.parse((await db.prepare(PLAN_SQL).first<{snapshot:string}>())!.snapshot) as PlanRow[]
 const projected=rows.filter(p=>p.accountId===accountId).map(p=>({...planProjection(p,values),recovery:(JSON.parse(p.document) as PlanDocument).recovery})),reports=projected.some(p=>p.milestones?.length)?(await outcomeState(db)).reports:[]
 const tasks=(await stmt(db,`SELECT t.id,t.title,t.type,t.due_date AS dueDate,t.completed_at AS completedAt,json_extract(p.payload,'$.riskId') IS NULL AND json_type(p.payload,'$.delegatedTask') IS NULL AS shareable
  FROM buoy_tasks t JOIN buoy_proposals p ON p.id=t.proposal_id WHERE t.account_id=? ORDER BY t.id`,accountId).all<{id:string;title:string;type:string;dueDate:string;completedAt:string|null;shareable:0|1}>()).results
 const outcomeChoices=(await stmt(db,"SELECT r.id,json_extract(r.document,'$.name') AS name FROM buoy_outcomes r JOIN buoy_outcome_accounts a ON a.report_id=r.id WHERE a.account_id=? AND a.cohort='enrolled' ORDER BY r.id",accountId).all<{id:string;name:string}>()).results
 const plans=projected.map(p=>({...p,taskIds:p.taskIds??[],milestones:p.milestones??[],linkedTasks:(p.taskIds??[]).map(id=>tasks.find(t=>t.id===id)).filter((t):t is typeof tasks[number]=>!!t),milestoneEvidence:(p.milestones??[]).map(m=>{const report=reports.find(r=>r.id===m.outcomeId),subject=report?.enrolled.find(a=>a.accountId===accountId);return {...m,status:subject?.status??'unavailable',kind:report?.kind??null,startedAt:report?.startedAt??null,deadline:report?.deadline??null,reachedAt:subject?.reachedAt??null,elapsedHours:subject?.elapsedHours??null,rate:report?.rate??null,comparisonRate:report?.comparisonRate??null,interpretation:report?.interpretation??'Outcome evidence unavailable'}})}))
 const owners=(await stmt(db,`SELECT id,display_name AS displayName FROM oa_operators WHERE status='active' AND ${COLLEAGUE} AND (?=0 OR id=? OR id=(SELECT owner_id FROM buoy_account_owners WHERE account_id=?)) ORDER BY id`,access.role.restricted?1:0,actor.id,accountId).all<{id:string;displayName:string}>()).results
 const contacts=(await stmt(db,"SELECT p.id,p.name FROM buoy_customer_people p JOIN buoy_customer_memberships m ON m.person_id=p.id WHERE m.account_id=? AND p.kind='contact' ORDER BY p.id",accountId).all<{id:string;name:string}>()).results
 const onboarding=await onboardingState(db,accountId,actor,access.canEdit)
 await db.batch([...access.fences(),stmt(db,'DELETE FROM buoy_assertions')])
 const segments=(await db.prepare("SELECT id,json_extract(document,'$.name') AS name FROM buoy_segments ORDER BY id").all<{id:string;name:string}>()).results
 return {accountId,plans,onboarding,editor:access.role.restricted?{owners,contacts}:null,canEdit:access.canEdit,segments:access.role.restricted?[]:segments,sharing:actor.role==='owner'?await sharingState(db,actor,accountId):null,readiness:goalReadiness(projected),tasks,outcomeChoices,fields:image.fields.filter(f=>!f.related&&f.kind!=='goal'&&(f.valueType===undefined||f.valueType==='number')),interpretation:'Current observed metric attainment can regress. Customer statements await authenticated customer confirmation. Internal drafts grant no customer access.'}
}
// Construct a private plan through the same validation as staff. The agent
// cannot supply an existing plan, a confirmation, a portal grant or a staff owner.
export async function planRecovery(db:D1Database,person:Actor,actor:Actor,accountId:string,input:Record<string,unknown>){
 insist(actor.door?.sponsorId===person.id,'A current plan sponsor is required.',403)
 const dueOn=date(input.dueOn,'Recovery due date')
 const action=text(input.action,'Internal recovery action',500)
 return savePlan(db,person,accountId,{
  accountRevision:input.accountRevision,name:input.name,customerOwnerId:input.customerOwnerId,staffOwnerId:person.id,
  objectives:[{id:'recovery',kind:'customer-statement',title:input.objective,dueOn}],
 },{actor,action,dueOn})
}

export async function savePlan(db:D1Database,actor:Actor,accountId:string,input:Record<string,unknown>,delegated?:{actor:Actor;action:string;dueOn:string}){
 const access=await planAccess(db,actor,accountId,true);keys(input,['id','revision','accountRevision','name','staffOwnerId','customerOwnerId','objectives','milestones','taskIds','onboarding'])
 const current=await stmt(db,'SELECT revision FROM buoy_accounts WHERE id=?',accountId).first<{revision:string}>();insist(current,'Account not found.',404)
 insist(input.accountRevision===current.revision,'Account changed. Reload before saving the plan.',409)
 const planId=input.id===undefined?id():text(input.id,'Plan id',100)
 const prior=await stmt(db,'SELECT revision,document FROM buoy_success_plans WHERE id=? AND account_id=?',planId,accountId).first<{revision:string;document:string}>()
 if(input.id!==undefined)insist(prior,'Success plan not found.',404)
 insist(prior?input.revision===prior.revision:input.revision===undefined,'Plan changed. Reload before saving.',409)
 const name=text(input.name,'Plan name',200),staffOwnerId=text(input.staffOwnerId,'Staff owner',100),customerOwnerId=text(input.customerOwnerId,'Customer owner',100)
 const data=await plansState(db,actor,accountId),numeric=new Set(data.fields.map(f=>f.key))
 insist(Array.isArray(input.objectives)&&input.objectives.length>0&&input.objectives.length<=20,'A plan needs 1–20 objectives.')
 const objectives:Objective[]=input.objectives.map(raw=>{
  const value=object(raw);keys(value,['id','title','kind','field','target','direction','dueOn'])
  const common={id:text(value.id,'Objective id',100),title:text(value.title,'Business objective',500),dueOn:date(value.dueOn,'Objective due date')}
  insist(value.kind==='metric'||value.kind==='customer-statement','Choose a metric or customer statement objective.')
  if(value.kind==='customer-statement'){insist(value.field===undefined&&value.target===undefined&&value.direction===undefined,'Customer statements cannot claim metric attainment.');return {...common,kind:'customer-statement'}}
  const field=text(value.field,'Metric',150);insist(numeric.has(field),'Choose an available numeric source metric; goal feedback is refused.')
  insist(typeof value.target==='number'&&Number.isFinite(value.target),'The target must be a finite number.')
  insist(value.direction==='at-least'||value.direction==='at-most','Choose at least or at most.')
  return {...common,kind:'metric',field,target:value.target,direction:value.direction}
 })
 insist(new Set(objectives.map(o=>o.id)).size===objectives.length,'Objective ids must be unique.')
 const taskInput=input.taskIds??[],milestoneInput=input.milestones??[]
 insist(Array.isArray(taskInput)&&taskInput.length<=50,'Link at most 50 existing tasks.')
 const taskIds=taskInput.map(v=>text(v,'Task id',100));insist(new Set(taskIds).size===taskIds.length,'Task links must be unique.')
 insist(taskIds.every(id=>data.tasks.some(t=>t.id===id)),'Only tasks on this account can be linked.',409)
 insist(Array.isArray(milestoneInput)&&milestoneInput.length<=20,'List at most 20 milestones.')
 const milestones:Milestone[]=milestoneInput.map(raw=>{const m=object(raw);keys(m,['id','title','objectiveId','outcomeId']);const value={id:text(m.id,'Milestone id',100),title:text(m.title,'Milestone title',500),objectiveId:text(m.objectiveId,'Objective id',100),outcomeId:text(m.outcomeId,'Outcome report id',100)};insist(objectives.some(o=>o.id===value.objectiveId),'Choose an objective in this plan.');return value})
 insist(new Set(milestones.map(m=>m.id)).size===milestones.length,'Milestone ids must be unique.')
 const onboarding=onboardingConfig(input.onboarding===undefined&&prior?JSON.parse(prior.document).onboarding:input.onboarding,data.tasks.filter(t=>t.type==='onboarding'&&taskIds.includes(t.id)))
 const tracked=JSON.stringify(onboarding?.tasks.map(task=>task.taskId)??[])
 const available=`NOT EXISTS(SELECT 1 FROM buoy_success_plans p JOIN json_each(p.document,'$.onboarding.tasks') j
  WHERE p.account_id=? AND p.id!=? AND json_extract(j.value,'$.taskId') IN (SELECT value FROM json_each(?)))`
 if(onboarding)insist((await stmt(db,`SELECT ${available} AS ok`,accountId,planId,tracked).first<{ok:number}>())?.ok,'An onboarding task already belongs to another plan.',409)
 const revision=id(),stamp=now(),effect=delegated?.actor??actor
 const recovery:RecoveryAction|undefined=delegated?{action:delegated.action,dueOn:delegated.dueOn,plannedBy:effect.door!.label,plannedAt:stamp}
  :prior?(JSON.parse(prior.document) as PlanDocument).recovery:undefined
 const document=JSON.stringify({name,objectives,taskIds,milestones,onboarding,recovery} satisfies PlanDocument)
 await db.batch([
  ...access.fences(),
  ...(delegated?accountAuthority(db,effect,'recovery.plan',accountId,current.revision):[]),
  guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)',accountId,current.revision),
  guard(db,prior?'EXISTS(SELECT 1 FROM buoy_success_plans WHERE id=? AND revision=?)':'NOT EXISTS(SELECT 1 FROM buoy_success_plans WHERE id=?)',planId,...(prior?[prior.revision]:[])),
  guard(db,ACTIVE_COLLEAGUE,staffOwnerId),
  guard(db,"EXISTS(SELECT 1 FROM buoy_customer_people p JOIN buoy_customer_memberships m ON m.person_id=p.id WHERE p.id=? AND p.kind='contact' AND m.account_id=?)",customerOwnerId,accountId),
  ...(onboarding?[guard(db,available,accountId,planId,tracked)]:[]),
  ...taskIds.map(taskId=>guard(db,'EXISTS(SELECT 1 FROM buoy_tasks WHERE id=? AND account_id=?)',taskId,accountId)),
  ...milestones.map(m=>guard(db,"EXISTS(SELECT 1 FROM buoy_outcome_accounts WHERE report_id=? AND account_id=? AND cohort='enrolled')",m.outcomeId,accountId)),
  stmt(db,'INSERT INTO buoy_success_plans(id,account_id,revision,staff_owner_id,customer_owner_id,document,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,staff_owner_id=excluded.staff_owner_id,customer_owner_id=excluded.customer_owner_id,document=excluded.document,updated_at=excluded.updated_at',planId,accountId,revision,staffOwnerId,customerOwnerId,document,stamp,stamp),
  ...planHistory(db,effect,accountId,planId,revision,document,stamp,'plan.saved')
 ])
 return {id:planId,revision}
}
function planHistory(db:D1Database,actor:Actor,accountId:string,planId:string,revision:string,document:string,stamp:string,action:string){
 const author=actor.door?'agent:'+actor.door.agentId+' for person:'+actor.id:actor.id
 return [
  stmt(db,'INSERT INTO buoy_success_plan_history(id,plan_id,account_id,revision,document,actor_id,recorded_at) VALUES(?,?,?,?,?,?,?)',id(),planId,accountId,revision,document,author,stamp),
  stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',id(),accountId),
  ...accountAudit(db,actor,accountId,action),stmt(db,'DELETE FROM buoy_assertions')
 ]
}

export async function recordRecovery(db:D1Database,person:Actor,actor:Actor,accountId:string,input:Record<string,unknown>){
 const access=await planAccess(db,person,accountId,true)
 insist(actor.door?.sponsorId===person.id,'A current plan sponsor is required.',403)
 const planId=text(input.planId,'Plan',100)
 const row=await stmt(db,'SELECT revision,document FROM buoy_success_plans WHERE account_id=? AND id=?',accountId,planId).first<{revision:string;document:string}>()
 insist(row,'Recovery plan not found.',404)
 const plan=JSON.parse(row.document) as PlanDocument
 insist(row.revision===input.planRevision && plan.recovery && !plan.recovery.result,'No current open recovery action.',409)
 const stamp=now(),revision=id()
 plan.recovery.result={outcome:text(input.outcome,'Observed action result',500),evidence:text(input.evidence,'Evidence'),recordedBy:actor.door!.label,recordedAt:stamp}
 const document=JSON.stringify(plan)
 await db.batch([
  ...access.fences(),...accountAuthority(db,actor,'recovery.record',accountId,input.accountRevision),
  guard(db,'EXISTS(SELECT 1 FROM buoy_success_plans WHERE account_id=? AND id=? AND revision=?)',accountId,planId,row.revision),
  // An internal action must not invalidate a shared or confirmed revision.
  guard(db,'NOT EXISTS(SELECT 1 FROM buoy_portal_grants WHERE plan_id=? AND plan_revision=? AND revoked_at IS NULL AND expires_at>?)',planId,row.revision,Date.now()),
  guard(db,'NOT EXISTS(SELECT 1 FROM buoy_plan_confirmations WHERE plan_id=? AND plan_revision=?)',planId,row.revision),
  stmt(db,'UPDATE buoy_success_plans SET revision=?,document=?,updated_at=? WHERE account_id=? AND id=?',revision,document,stamp,accountId,planId),
  ...planHistory(db,actor,accountId,planId,revision,document,stamp,'plan.recovery-recorded')
 ])
 return {id:planId,revision}
}

export const plansApi=new Hono<{Bindings:Bindings;Variables:{actor:Actor}}>()
plansApi.get('/api/buoy/accounts/:id/plans',async c=>c.json(await plansState(c.env.DB,c.get('actor'),c.req.param('id'))))
plansApi.post('/api/buoy/accounts/:id/plans',async c=>c.json(await savePlan(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw)),201))

plansApi.post('/api/buoy/accounts/:id/plans/:plan/onboarding-approval',async c=>{
 const input=await jsonBody(c.req.raw)
 return c.json(await approveOnboarding(c.env.DB,c.get('actor'),c.req.param('id'),c.req.param('plan'),input.proposalId))
})

export async function planReadinessState(db:D1Database,actor:Actor,accountIds:Set<string>){
 requirePerson(actor)
 const rows=(JSON.parse((await db.prepare(PLAN_SQL).first<{snapshot:string}>())!.snapshot) as PlanRow[]).filter(p=>accountIds.has(p.accountId))
 const evidence=new Map<string,{summary:ReturnType<typeof goalReadiness>;plans:ReturnType<typeof planProjection>[]}>()
 if(!rows.length)return evidence
 const image=await inputImage(db,new Date())
 for(const account of image.accounts){
  if(!accountIds.has(account.accountId))continue
  const plans=rows.filter(p=>p.accountId===account.accountId).map(p=>planProjection(p,account.inputs.values))
  evidence.set(account.accountId,{summary:goalReadiness(plans),plans})
 }
 return evidence
}
