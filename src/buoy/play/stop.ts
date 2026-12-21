import {accountAudit} from '../audit-records'
import {guard,id,insist,now,stmt,type Actor} from '../core'
import {taskAttribution} from '../task-completion'
import type {Run} from './engine'
import {event} from './records'
import type {Commit} from './access'

// Stop survives a disabled or replaced definition. It never rolls back work
// already claimed by a receiver, and cannot terminate an unrelated native run.
export async function stopRun(db:D1Database,actor:Actor,r:Run,guards:D1PreparedStatement[],commit:Commit=statements=>db.batch(statements)){
 insist(!['completed','exited'].includes(r.status),'The run has already ended.',409)
 const at=now(),revision=id()
 await commit([...guards,
  guard(db,`EXISTS(SELECT 1 FROM buoy_playbook_runs r JOIN buoy_delegated_plays d ON d.run_id=r.id
   WHERE r.id=? AND r.revision=? AND r.account_id=? AND r.status NOT IN ('completed','exited'))`,r.id,r.revision,r.account_id),
  event(db,r,'exited',at,{},{reason:'Stopped',actor:taskAttribution(actor)},1),
  stmt(db,"UPDATE buoy_playbook_runs SET revision=?,status='exited',due_at=NULL,updated_at=? WHERE id=?",revision,at,r.id),
  ...accountAudit(db,actor,r.account_id,'playbook.stopped'),stmt(db,'DELETE FROM buoy_assertions')])
 return {runId:r.id,revision,status:'exited'}
}
