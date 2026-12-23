import type {ToolContext} from '../modules/agent-door/index.ts'
import {accountAudit} from './audit-records'
import {guard,stmt,type Actor} from './core'
import {taskAttribution} from './task-completion'

export type ApprovalBatch=ToolContext['approvalBatch']

// Direct task creation and check-in enrollment both start with doorAuthority,
// a native assertion that inserts one row or aborts. Keep its dependent
// revisions, play records, tasks, audit and assertion cleanup in that batch.
export function commitPrivateTasks(db:D1Database,approvalBatch:ApprovalBatch,statements:D1PreparedStatement[]){
 if(!approvalBatch)return db.batch(statements)
 const [authority,...writes]=statements
 if(!authority)throw new Error('Missing task authority')
 return approvalBatch(authority,writes)
}

type Task={
 taskId:string;accountId:string;accountRevision:string;revision:string;at:string;current:unknown
 ownerId:string;title:string;dueDate:string;type:'general'|'risk'|'renewal'
}
type Source={experimentId?:string;playRun:string;playStep:number;playTimeZone:string}|
 {delegation:{agentId:string;sponsorId:string;clientId?:string};openWorkId?:string;renewalId?:string}

// Keep the private marker for portal, notification and activity handling.
// Only ordinary task.create work receives a task.complete delegation.
export function privateTaskWrites(db:D1Database,actor:Actor,task:Task,origin:Source,step:D1PreparedStatement[]){
 const {taskId,accountId,accountRevision,revision,at,current,ownerId,title,dueDate,type}=task
 const label=taskAttribution(actor)
 const payload={title,dueDate,ownerId,priority:'medium',type,delegatedTask:true,...origin}
 const ordinary='delegation' in origin
 const source=ordinary?`json_set(?,'$.delegation.handovers',(SELECT count(*) FROM buoy_handovers WHERE account_id=?),
    '$.delegation.business',(SELECT json_extract(envelope,'$.business') FROM agent_door_state WHERE id=1))`:'?'
 const params=ordinary?[accountId]:[]
 return [
  guard(db,`EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=? AND o.status='active'
   AND NOT EXISTS(SELECT 1 FROM buoy_portal_recipients WHERE operator_id=o.id OR email=o.email))`,ownerId),
  stmt(db,`INSERT INTO buoy_proposals(id,account_id,kind,account_revision,snapshot,payload,status,prepared_by,prepared_at,approved_by,approved_at)
   VALUES(?,?,'playbook',?,?,${source},'approved',?,?,?,?)`,
   taskId,accountId,accountRevision,JSON.stringify(current),JSON.stringify(payload),...params,label,at,label,at),
  stmt(db,`INSERT INTO buoy_tasks(id,account_id,proposal_id,title,due_date,owner_id,priority,type,renewal_id)
   VALUES(?,?,?,?,?,?,'medium',?,?)`,taskId,accountId,taskId,title,dueDate,ownerId,payload.type,ordinary?origin.renewalId??null:null),
  ...step,
  stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',revision,accountId),
  ...accountAudit(db,actor,accountId,'task.created'),
 ]
}
