import type {Bindings} from '../../auth.server'
import {accountAudit} from '../audit-records'
import {guard,id,insist,now,stmt} from '../core'
import {mailChannel,outcomeName,outreachRoute} from '../outreach/mail'
import {playReceiver} from '../outreach/receiver'
import {taskAttribution} from '../task-completion'
import type {Evidence,SignedRun} from './access'
import type {Choice} from './audience'
import type {EmailTemplate} from './email-drafts'
import {notCarriedStopped} from '../outreach/carried-stops'
import {event} from './records'

export async function dispatchDraft(env:Bindings,e:Evidence,r:SignedRun,choice:Choice,content:EmailTemplate,guards:D1PreparedStatement[]){
 const {db,actor,accountId}=e,{config,contact}=choice,step=config.steps[r.cursor]
 insist(contact&&step.kind==='email-draft'&&step.id===config.agentAudience?.sendStepId&&r.status==='running'&&!r.delivery_id,
  'This draft is not available for dispatch.',409)
 const deliveryId='play-'+id(),claim=id(),stamp=now(),via=await outreachRoute(env,'playbooks')
 const {route}=via
 insist(via.ready&&route!=='none',via.reason??'',409)
 const channel=route==='mail'?await mailChannel(env,{accountId,contactId:contact.id,field:'play_outreach',permission:r.version_id+':'+step.id},deliveryId,content)
  :{...await playReceiver(env),clear:()=>notCarriedStopped(db,contact.id,accountId)}
 // This is the point of no return. A crash on either side of fetch leaves a
 // visible unconfirmed claim. Neither Cron nor a fresh key can spend it again.
 await db.batch([...guards,via.unchanged(),channel.clear(),
  guard(db,'EXISTS(SELECT 1 FROM buoy_delegated_plays WHERE run_id=? AND delivery_id IS NULL AND contact_id=? AND contact_revision=?)',
   r.id,contact.id,contact.revision),
  stmt(db,`UPDATE buoy_delegated_plays SET delivery_id=?,requested_at=?,reply_hash=?,status='unconfirmed',route=? WHERE run_id=?`,
   deliveryId,stamp,channel.replyHash,route,r.id),
  stmt(db,'UPDATE buoy_playbook_runs SET revision=?,updated_at=? WHERE id=?',claim,stamp,r.id),
  event(db,r,'dispatching',stamp,{accountRevision:e.a.account.revision},{step:step.id,deliveryId,actor:taskAttribution(actor)},1),
  ...accountAudit(db,actor,accountId,'playbook.dispatch-requested'),stmt(db,'DELETE FROM buoy_assertions')])
 const {status,reason}=await channel.send({deliveryId,playbookId:r.playbook_id,versionId:r.version_id,runId:r.id,
  stepId:step.id,accountId,contactId:contact.id,...content})
 // Save the actual HTTP outcome even when Stop won in flight. Never revive a
 // stopped run or schedule another effect on the strength of an acceptance.
 const accepted=status==='accepted',at=now(),outcome=outcomeName(status,route)
 await db.batch([
  stmt(db,'UPDATE buoy_delegated_plays SET status=?,reason=? WHERE delivery_id=?',status,reason,deliveryId),
  stmt(db,`INSERT INTO buoy_playbook_events(id,run_id,step_index,attempt,status,inputs,result,recorded_at,event_seq)
   SELECT ?,id,?,1,'handoff','{}',?,?,(SELECT max(event_seq)+1 FROM buoy_playbook_events WHERE run_id=?)
   FROM buoy_playbook_runs WHERE id=?`,id(),r.cursor,JSON.stringify({deliveryId,status:outcome,route,...(reason?{reason}:{})}),at,r.id,r.id),
  stmt(db,`UPDATE buoy_playbook_runs SET revision=?,updated_at=?,cursor=?,status=?,error=? WHERE id=? AND revision=?`,
   id(),at,accepted?step.next:r.cursor,accepted?(step.next===config.steps.length?'completed':'running'):'exited',
   accepted?null:outcome==='refused'?'The mail service refused this message ('+reason+'). Nothing was sent.'
    :route==='mail'?'The mail outcome is unconfirmed ('+reason+'). Check the mail service. It is never repeated.'
    :'Handoff failed or uncertain. Reconcile the delivery ID with the receiver. No automatic retry.',r.id,claim),
 ])
 return {runId:r.id,deliveryId,route,status:outcome,...(reason?{reason}:{})}
}
