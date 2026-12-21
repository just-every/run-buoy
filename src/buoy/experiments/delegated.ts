import {accountAudit} from '../audit-records'
import {id,insist,stmt} from '../core'
import {runWrites,taskStepWrites} from '../play/records'
import {commitPrivateTasks,privateTaskWrites,type ApprovalBatch} from '../private-task'
import {taskCompletion} from '../task-completion'
import {checkInBook,enrollmentWrites,privateStep} from './enrollment'
import type {CheckedExperiment} from './evidence'

export async function enrollCheckIns(db:D1Database,checked:CheckedExperiment,approvalBatch:ApprovalBatch){
 const {actor,at,accounts,cohort,enrolled,row,d,day,timeZone,guards}=checked
 const book=checkInBook(d.name,actor,at),ownerId=actor.id,stamp=at.toISOString()
 const dueDate=new Date(Date.parse(day)+privateStep.dueDays*86400000).toISOString().slice(0,10)
 const plans=enrolled.map(subject=>{
  const accountId=subject.account_id,current=accounts.get(accountId)!.account
  const runId=id(),taskId=id(),revision=id(),accountRevision=current.revision
  const task={taskId,accountId,accountRevision,revision,current,ownerId,at:stamp,title:privateStep.title,dueDate,type:'general' as const}
  const origin={experimentId:row.id,playRun:runId,playStep:0 as const,playTimeZone:timeZone??'UTC'}
  const statements=[
   ...runWrites(db,actor,{runId,bookId:book.id,version:book.revision,accountId,key:'experiment:'+row.id,
    ownerId,accountRevision,at:stamp,trigger:'manual'}),
   ...privateTaskWrites(db,actor,task,origin,taskStepWrites(db,{id:runId,cursor:0},privateStep,true,taskId,stamp,accountRevision,revision)),
  ]
  return {subject,plan:{id:runId,guards:[],statements},receipt:{id:taskId,accountId,accountRevision:revision,runId,ownerId,title:task.title,dueDate}}
 })
 // No background advance or open approval between enrollment and creation.
 const reference='Signed Business policy, operation '+actor.door!.operationId
 await commitPrivateTasks(db,approvalBatch,[...guards(),...enrollmentWrites(db,actor,row,cohort,book,plans,reference)])
 return {id:row.id,revision:row.revision,tasks:plans.map(p=>p.receipt)}
}

export async function completeCheckIn(db:D1Database,checked:CheckedExperiment,args:Record<string,unknown>){
 const {actor,task,guards}=checked
 insist(task?.taskId&&task.run_id,'Private check-in unavailable.',409)
 const accountId=task.account_id,taskId=task.taskId
 const {completedAt,revision,writes}=taskCompletion(db,actor,accountId,taskId,args)
 await db.batch([...guards(),...writes,
  // Advance only the evidence revision for this recorded task. Later calls
  // still reject unrelated account changes anywhere in the experiment.
  stmt(db,'UPDATE buoy_playbook_runs SET account_revision=? WHERE id=?',revision,task.run_id),
  ...accountAudit(db,actor,accountId,'playbook.completed'),stmt(db,'DELETE FROM buoy_assertions')])
 return {id:taskId,accountId,status:'completed',completedAt}
}
