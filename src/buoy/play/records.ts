import {accountAudit} from '../audit-records'
import {id,stmt,type Actor} from '../core'
import {taskAttribution} from '../task-completion'

export const event=(db:D1Database,r:{id:string;cursor:number},status:string,at:string,values:Record<string,unknown>,result:Record<string,unknown>,attempt:number)=>stmt(db,'INSERT INTO buoy_playbook_events(id,run_id,step_index,attempt,status,inputs,result,recorded_at,event_seq) VALUES(?,?,?,?,?,?,?,?,(SELECT COALESCE(max(event_seq),0)+1 FROM buoy_playbook_events WHERE run_id=?))',id(),r.id,r.cursor,attempt,status,JSON.stringify(values),JSON.stringify(result),at,r.id)

type Enrollment={
 runId:string;bookId:string;version:string;accountId:string;key:string;ownerId:string
 accountRevision:string;at:string;trigger:string
}

// The caller supplies the authorization and source fences in the same batch.
export function runWrites(db:D1Database,actor:Actor|undefined,run:Enrollment){
 const {runId,bookId,version,accountId,key,ownerId,accountRevision,at,trigger}=run
 const source=actor?.door?taskAttribution(actor):actor?actor.kind+':'+actor.id:'automation'
 return [
  stmt(db,`INSERT INTO buoy_playbook_runs(id,playbook_id,version_id,account_id,entry_key,owner_id,status,revision,account_revision,started_at,updated_at)
   VALUES(?,?,?,?,?,?,'running',?,?,?,?)`,runId,bookId,version,accountId,key,ownerId,id(),accountRevision,at,at),
  stmt(db,`INSERT INTO buoy_playbook_events(id,run_id,step_index,attempt,status,inputs,result,recorded_at,event_seq)
   VALUES(?,?,-1,1,'enrolled',?,?,?,0)`,id(),runId,JSON.stringify({accountRevision,trigger}),JSON.stringify({actor:source,version}),at),
  ...accountAudit(db,actor??{kind:'agent',id:'playbook:'+runId},accountId,'playbook.enrolled'),
 ]
}

export function taskStepWrites(db:D1Database,r:{id:string;cursor:number},step:{id:string;next:number},finished:boolean,
 taskId:string,at:string,accountRevision:string,revision:string){
 return [
  stmt(db,'INSERT INTO buoy_playbook_proposals(run_id,step_index,proposal_id) VALUES(?,?,?)',r.id,r.cursor,taskId),
  event(db,r,'running',at,{accountRevision},{step:step.id,taskCreated:true,taskId,proposalId:taskId},1),
  ...(finished?[event(db,{...r,cursor:step.next},'completed',at,{},{reason:'All selected steps completed'},1)]:[]),
  stmt(db,'UPDATE buoy_playbook_runs SET cursor=?,status=?,revision=?,updated_at=?,account_revision=? WHERE id=?',
   step.next,finished?'completed':'running',id(),at,revision,r.id),
 ]
}
