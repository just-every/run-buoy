import {accountAudit} from './audit-records'
import {guard, id, insist, now, stmt, text, type Actor} from './core'
import {accountAuthority} from './door/authority'
import {localTime} from './settings'
import {HANDLER} from './tasks'

// Even a transfer back to the original owner ends this delegation. Cover
// pauses it while the handler differs. Older, label-only tasks stay manual.
async function privateTasks(db:D1Database,actor:Actor,accountId:string,replay=false){
 const door=actor.door
 insist(door?.consent&&door.clientId&&door.scopes.includes('task.complete')&&['owner','admin'].includes(actor.role),
  'Signed owner or administrator delegation required.',403)
 const timing=await db.prepare("SELECT value FROM buoy_settings WHERE key='tasks'").first<{value:string}>()
 const on=localTime(timing?JSON.parse(timing.value).timeZone:null).date
 const sql=`FROM buoy_tasks t JOIN buoy_proposals p ON p.id=t.proposal_id AND p.account_id=t.account_id
  JOIN oa_operators o ON o.id=t.owner_id
  WHERE t.account_id=? AND t.id=p.id AND p.kind='playbook' AND p.status='approved'
  AND json_type(p.payload,'$.delegatedTask')='true' AND p.prepared_by=p.approved_by
  AND json_extract(p.payload,'$.delegation.agentId')=? AND json_extract(p.payload,'$.delegation.sponsorId')=?
  AND json_extract(p.payload,'$.delegation.clientId')=?
  AND json_extract(p.payload,'$.delegation.business')=(SELECT json_extract(envelope,'$.business') FROM agent_door_state WHERE id=1)
  AND t.owner_id=json_extract(p.payload,'$.ownerId')
  AND o.status='active' AND NOT EXISTS(SELECT 1 FROM buoy_portal_recipients WHERE operator_id=o.id OR email=o.email)
  AND ${replay?'t.completed_at IS NOT NULL':`t.completed_at IS NULL
   AND json_extract(p.payload,'$.delegation.handovers')=(SELECT count(*) FROM buoy_handovers WHERE account_id=t.account_id)
   AND (SELECT value FROM buoy_settings WHERE key='tasks') IS ? AND ${HANDLER}=t.owner_id`}`
 return {sql,params:[accountId,door.agentId,actor.id,door.clientId,...(replay?[]:[timing?.value??null,on,on])]}
}

export async function completableTaskIds(db:D1Database,actor:Actor,accountId:string){
 const {sql,params}=await privateTasks(db,actor,accountId)
 return (await stmt(db,`SELECT t.id ${sql} ORDER BY t.id`,...params).all<{id:string}>()).results.map(row=>row.id)
}

export async function privateTask(db:D1Database,actor:Actor,accountId:string,taskId:string,replay:boolean){
 const {sql,params}=await privateTasks(db,actor,accountId,replay)
 const task=await stmt(db,`SELECT t.id ${sql} AND t.id=?`,...params,taskId).first<{id:string}>()
 insist(task,'This private task is unavailable.',409)
 return task
}

export async function completePrivateTask(db:D1Database,actor:Actor,accountId:string,revision:string,taskId:string,input:Record<string,unknown>){
 const {sql,params}=await privateTasks(db,actor,accountId)
 const {completedAt,writes}=taskCompletion(db,actor,accountId,taskId,input)
 await db.batch([
  ...accountAuthority(db,actor,'task.complete',accountId,revision,taskId),
  guard(db,`EXISTS(SELECT 1 ${sql} AND t.id=?)`,...params,taskId),
  ...writes,...accountAudit(db,actor,accountId,'playbook.completed'),stmt(db,'DELETE FROM buoy_assertions'),
 ])
 return {id:taskId,accountId,status:'completed',completedAt}
}

export function taskAttribution(actor:Actor){
 return actor.door?`agent:${actor.door.agentId}:${actor.door.label} [person:${actor.id}]`:`person:${actor.id}:${actor.displayName}`
}

// PLAY-002: both doors supply their own authority fences, then commit these
// writes and the native audit together. Only delegated sources need a label.
export function taskCompletion(db:D1Database,actor:Actor,accountId:string,taskId:string,input:Record<string,unknown>){
 const outcome=text(input.outcome,'Outcome reason',500),evidence=text(input.evidence,'Completion evidence')
 const completedAt=now(),revision=id()
 return {completedAt,revision,writes:[
  guard(db,'EXISTS(SELECT 1 FROM buoy_tasks WHERE id=? AND account_id=? AND completed_at IS NULL)',taskId,accountId),
  stmt(db,'UPDATE buoy_tasks SET completed_at=?,outcome=?,evidence=? WHERE id=?',completedAt,outcome,evidence,taskId),
  stmt(db,`UPDATE buoy_proposals SET payload=json_set(payload,'$.completedBy',?)
   WHERE id=(SELECT proposal_id FROM buoy_tasks WHERE id=?) AND account_id=? AND json_extract(payload,'$.delegatedTask')=1`,
   taskAttribution(actor),taskId,accountId),
  stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',revision,accountId),
 ]}
}
