import type {Bindings} from '../../auth.server'
import {digest} from '../access'
import {accountAudit} from '../audit-records'
import {id,insist,stmt} from '../core'
import {hierarchyApprovalFence,hierarchyApprovalImage} from '../hierarchy-approval'
import {outcomeName,playDelivery} from '../outreach/mail'
import {nextStepFor} from '../outreach/refusals'
import {playDestination} from '../outreach/receiver'
import {privateTaskWrites} from '../private-task'
import {matches} from '../segments/rules'
import {ownRun,type Evidence,type SignedRun} from './access'
import {choices,playContext} from './audience'
import {fillEmailDraft} from './email-drafts'
import {advance} from './engine'
import {waitReady,waitUntil} from './flow'
import {taskStepWrites} from './records'

export const runTarget=(runId:string)=>({kind:'playbook-run',id:runId})
export const ended=(r:SignedRun)=>['completed','exited'].includes(r.status)
const cursor=(e:Evidence,r:SignedRun)=>({accountId:e.accountId,accountRevision:e.a.account.revision,
 runId:r.id,runRevision:r.revision,versionId:r.version_id})

export async function nextStep(env:Bindings,e:Evidence,r:SignedRun){
 if(!['running','waiting'].includes(r.status))return null
 const [choice]=await choices(e,r)
 if(!choice)return null
 const {config,contact}=choice,step=config.steps[r.cursor]
 const {a,at,day,timeZone}=e
 const sending=step?.kind==='email-draft'
 if(sending&&(!contact||r.delivery_id||config.agentAudience?.sendStepId!==step.id))return null
 const matched=step?.rules?matches(step.rules,a.values,a.people):null
 if(step?.kind==='wait'&&r.status==='waiting'){
  const ready=waitReady(at.toISOString(),r.due_at!)&&matched!==false
  const timedOut=step.timeoutSeconds&&waitReady(at.toISOString(),waitUntil(new Date(r.updated_at),step.timeoutSeconds))
  if(!ready&&!timedOut)return null
 }
 const dueDate=step?.kind==='task'?new Date(Date.parse(day)+step.dueDays!*86400000).toISOString().slice(0,10):null
 const content=sending?fillEmailDraft(step.template!,a.account,contact!):null
 const {delivery,blocked,to}=sending?await playDelivery(env,e.accountId,contact!.id,r.version_id,step.id):{delivery:null,blocked:null,to:null}
 const destination=delivery?.route==='mail'?'mail':delivery?playDestination(env):null
 const proof=await digest(JSON.stringify([choice.selection,r.revision,r.cursor,r.delivered_at,r.response,step,matched,dueDate,timeZone,content,
  destination]))
 const args={...cursor(e,r),proof}
 const tool=sending?'buoy.playbook.send':'buoy.playbook.advance'
 return {choice,step,dueDate,content,to,tool,args,matched,delivery,blocked,available:!delivery||delivery.ready}
}

export async function progress(env:Bindings,e:Evidence,owned:Awaited<ReturnType<typeof ownRun>>){
 const {db}=e,{run:r,current}=owned
 const candidate=await nextStep(env,e,r),next=candidate?.available?candidate:null
 const journal=(await stmt(db,`SELECT x.step_index AS position,x.status,x.recorded_at AS at,
  json_extract(x.result,'$.step') AS stepId,json_extract(x.result,'$.matched') AS matched,
  t.id AS taskId,t.completed_at AS taskCompletedAt
  FROM buoy_playbook_events x LEFT JOIN buoy_tasks t ON t.id=json_extract(x.result,'$.taskId') AND t.account_id=?
  WHERE x.run_id=? ORDER BY x.event_seq`,r.account_id,r.id).all()).results
 await db.batch([...e.guards(runTarget(r.id)),e.source(),current(),...(candidate?[candidate.choice.check()]:[]),stmt(db,'DELETE FROM buoy_assertions')])
 const reason=ended(r)?'ended':r.status==='approval'?'person-approval':r.status==='failed'?'person-review':
  next?'ready':candidate?candidate.blocked??(candidate.delivery?.route==='mail'?'mail-unavailable':'receiver-unavailable'):r.handoff==='unconfirmed'?'reconcile':r.status==='waiting'?'waiting-or-ineligible':'ineligible'
 return {...cursor(e,r),context:playContext(e),health:e.a.values['health.status'],stage:e.a.stage,daysToRenewal:e.a.values.daysToRenewal,
  playbookId:r.playbook_id,status:r.status,position:r.cursor,dueAt:r.due_at,reason,journal,
  stop:ended(r)?null:cursor(e,r),
  next:next?{tool:next.tool,args:next.args,step:next.step?.id??null,kind:next.step?.kind??'complete',
   title:next.step?.title??null,matched:next.matched,dueDate:next.dueDate}:null,
  delivery:candidate?.delivery??null,
  handoff:r.handoff?{deliveryId:r.delivery_id,route:r.route,status:outcomeName(r.handoff,r.route),reason:r.handoff_reason,
   next:nextStepFor(outcomeName(r.handoff,r.route),r.route,r.handoff_reason),requestedAt:r.requested_at,
   receiverReportedDeliveryAt:r.delivered_at,response:r.response,respondedAt:r.responded_at}:null,
  interpretation:'Acceptance by the receiver or mail service is a handoff. Delivery and response are separate reports. No revenue or renewal is inferred.'}
}

export async function advanceStep(env:Bindings,e:Evidence,r:SignedRun,next:NonNullable<Awaited<ReturnType<typeof nextStep>>>,guards:D1PreparedStatement[]){
 const {db,actor,accountId,a,at,timeZone}=e,{step,dueDate,choice}=next
 const audit=accountAudit(db,actor,accountId,'playbook.advanced')
 if(step?.kind==='task'){
  insist(step.delegated&&dueDate&&r.status==='running','Only delegated tasks can run here.',409)
  const taskId=id(),revision=id(),stamp=at.toISOString(),accountRevision=a.account.revision
  const hierarchy=await hierarchyApprovalImage(db,accountId)
  const writes=taskStepWrites(db,r,step,step.next===choice.config.steps.length,taskId,stamp,accountRevision,revision)
  await e.commit([...guards,hierarchyApprovalFence(db,hierarchy),
   ...privateTaskWrites(db,actor,{taskId,accountId,accountRevision,revision,at:stamp,current:a.account,
    ownerId:r.owner_id,title:step.title,dueDate,type:'general'},
    {playRun:r.id,playStep:r.cursor,playTimeZone:timeZone??'UTC'},writes),
   ...audit,stmt(db,'DELETE FROM buoy_assertions')])
  return {runId:r.id,taskId}
 }
 await advance(env,r.id,at,{revision:r.revision,image:e.image,guards:[...guards,...audit],commit:e.commit})
 return {runId:r.id}
}
