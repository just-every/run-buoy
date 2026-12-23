import {guard, insist, type Actor} from '../core'
import type {AgentCommand} from '../agent-policy/policy'

// Business consent is required for these scopes. They are never local token defaults.
export type ImportScope = 'import.plan'|'import.read'
export type AccountScope = 'task.create'|'task.complete'|'account.inspect'|'sponsor.read'|'onboarding.start'|'onboarding.reschedule'|'onboarding.complete'|'recovery.plan'|'recovery.record'|'account.save'|'account.contract'|'renewal.record'
/** What an agent also needs to record an outcome that carries the next terms and the new renewal date. */
export const NEXT_TERMS_SCOPES = ['account.contract','account.save'] as const
export type ExperimentScope = 'experiment.enroll'|'experiment.complete'
export type PipelineScope = 'renewals.update'
export type PlayScope = 'playbook.publish_private_waits'|'playbook.publish_private'|'playbook.list'|'playbook.progress'|'playbook.enroll'|'playbook.advance'|'playbook.send'|'playbook.stop'
export type DoorCommand = PlayScope | ImportScope | AgentCommand | AccountScope | ExperimentScope | PipelineScope | 'renewals.retention' | 'renewals.forecast'

/** Admission snapshot fenced in the same native transaction as the effect. */
export interface DoorActor {
 sponsorId:string; sponsorRole:string; sponsorVersion:number; agentId:string;
 clientId?:string; consent?:string; operationId:string; scopes:readonly string[]; label:string;
 envelope:string|null; document:string|null; localRevision:number; roleRevision:string;
}

export function doorAuthority(db:D1Database, actor:Actor, approval:boolean, command?:DoorCommand) {
 const {sql,params}=doorPredicate(actor,approval,command)
 return guard(db,sql,...params)
}
export function doorPredicate(actor:Actor, approval:boolean, command?:DoorCommand):{sql:string;params:unknown[]} {
 const admission=actor.door!
 insist(actor.kind==='agent' && !approval && command && admission.scopes.includes(command), 'This action requires a current native grant.',403)
 return {sql:`EXISTS(SELECT 1 FROM oa_operators o,agent_door_state s,buoy_role_settings r,buoy_agent_settings p
 WHERE o.id=? AND o.status='active' AND o.role=? AND o.version=?
 AND o.role IN ('owner','admin','member') AND r.singleton=1 AND r.revision=?
 AND (? IN ('account.inspect','sponsor.read','recovery.plan','recovery.record','renewals.retention','renewals.forecast') OR o.role IN ('owner','admin') OR NOT EXISTS(SELECT 1 FROM buoy_role_assignments WHERE person_id=o.id))
 AND NOT EXISTS(SELECT 1 FROM buoy_portal_recipients WHERE operator_id=o.id OR email=o.email)
 AND p.singleton=1 AND p.disabled=0 AND s.id=1 AND s.local_paused=0
 AND s.envelope IS ? AND s.local_document IS ? AND s.local_revision=?
 AND (? IS NULL OR (json_extract(s.envelope,'$.paused')=0 AND json_extract(s.envelope,'$.exp')*1000>?
  AND EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0)
  AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=?)
  AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?)))
 AND NOT EXISTS(SELECT 1 FROM agent_door_agents WHERE id=? AND revoked=1)
 AND (? IS NULL OR EXISTS(SELECT 1 FROM buoy_agent_tokens t WHERE t.id=? AND t.owner_id=o.id AND t.owner_version=o.version AND t.revoked_at IS NULL AND t.expires_at>? AND EXISTS(SELECT 1 FROM json_each(t.scopes) WHERE value=?) AND (SELECT count(DISTINCT value) FROM json_each(t.data_classes) WHERE value IN ('account','billing','support','sentiment'))=4)))`,params:[
 admission.sponsorId,admission.sponsorRole,admission.sponsorVersion,admission.roleRevision,command,
 admission.envelope,admission.document,admission.localRevision,admission.consent??null,Date.now(),admission.agentId,admission.consent??null,admission.agentId,
 actor.tokenId??null,actor.tokenId??null,Date.now(),command]}
}

// Bind the Business write to its running decision even if policy changed
// between admission and dispatch. Plan writes also carry planAccess fences.
// A new account has no revision yet: null requires its ID to stay unused.
// A tool that shares another tool's scope names itself.
export function accountAuthority(db:D1Database,actor:Actor,scope:AccountScope,accountId:string,revision:unknown,taskId?:string,tool:string=scope){
 const door=actor.door
 insist(door?.consent && door.sponsorId===actor.id && !actor.tokenId && (typeof revision==='string' || revision===null && scope==='account.save'),'Signed account authority and revision required.',403)
 const task=scope==='task.complete'
 insist(!task||taskId,'Task identity required.',403)
 return [
  doorAuthority(db,actor,false,scope),
  revision===null?guard(db,'NOT EXISTS(SELECT 1 FROM buoy_accounts WHERE id=?)',accountId)
   :guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)',accountId,revision),
  runningDecision(db,door,scope,task?'task':'account',task?taskId!:accountId,undefined,tool),
 ]
}

export function runningDecision(db:D1Database,door:DoorActor,scope:AccountScope|ExperimentScope|PipelineScope|PlayScope,kind:string,targetId:string,measure?:number,tool:string=scope){
 // Base performs an approved reread under the original operation, without
 // opening a new execution. Only these reads may use that exact completed
 // execution. The door checks both bearers around the fresh native read.
 const reread=scope==='playbook.list'||scope==='playbook.progress'
 const completed=reread?` OR (json_extract(a.row,'$.outcome')='done' AND EXISTS(
    SELECT 1 FROM agent_door_approvals p WHERE p.id=json_extract(a.row,'$.approval.id')
     AND p.state='executed' AND json_extract(p.result,'$.execution_id')=a.id
     AND json_extract(p.saved,'$.decision_id')=json_extract(a.row,'$.decision_id')
     AND json_extract(p.saved,'$.withdrawn') IS NULL))`:''
 return guard(db,`EXISTS(SELECT 1 FROM agent_door_audit a, agent_door_state s WHERE s.id=1
   AND a.agent=? AND json_extract(a.row,'$.operation_id')=? AND (json_extract(a.row,'$.outcome')='running'${completed})
   AND json_extract(a.row,'$.resource.kind')=? AND json_extract(a.row,'$.resource.id')=?
   AND json_extract(a.row,'$.sponsor.id')=? AND json_extract(a.row,'$.consent')=?
   AND (?=0 OR json_extract(a.row,'$.client_id')=?)
   AND (? IS NULL OR (json_extract(a.row,'$.classes[0].class')='standard'
    AND json_extract(a.row,'$.classes[0].facts.measure')=? AND json_extract(a.row,'$.client_id')=?))
   AND json_extract(a.row,'$.tool')=? AND json_extract(a.row,'$.revision')=json_extract(s.envelope,'$.revision'))`,
   door.agentId,door.operationId,kind,targetId,door.sponsorId,door.consent,Number(scope.startsWith('playbook.')),door.clientId??null,measure??null,measure??null,door.clientId??null,'buoy.'+tool)
}
