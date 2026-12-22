import {accountAudit} from '../audit-records'
import {authority,guard,id,insist,now,object,requirePerson,stmt,text,type Actor} from '../core'
import {doorAuthority,runningDecision} from '../door/authority'
import {offerSent} from '../revenue/model'
import type {RenewalPaperwork} from '../revenue/types'
import {assignedPipeline} from './pipeline-access'
import type {Renewal} from './index'
import {NOT_JUDGED} from './judged'

type Input=Record<string,unknown>
// Not judged stays available, so a change of stage never invents a judgement.
export const forecasts=[NOT_JUDGED,'commit','likely','at-risk']
export const pipelineScope='renewals.update'

function pipeline(input:Input,stages:string[]){
 const {stage,forecast,riskReasons}=input
 insist(typeof stage==='string'&&stages.includes(stage),'Choose a configured renewal stage.')
 insist(typeof forecast==='string'&&forecasts.includes(forecast),'Choose commit, likely, at-risk or not-judged.')
 insist(Array.isArray(riskReasons)&&riskReasons.length<=20,'List at most 20 risk reasons.')
 return {stage,forecast,riskReasons:riskReasons.map(value=>text(value,'Risk reason',1000))}
}

// Both entry points commit one native change. Only the staff path supplies
// an owner. Advancing both revisions invalidates outstanding outcome drafts.
async function commitPipeline(db:D1Database,actor:Actor,renewalId:string,prior:Renewal,
 changes:ReturnType<typeof pipeline>,guards:D1PreparedStatement[],ownerId=prior.ownerId,sent?:{before:RenewalPaperwork;after:RenewalPaperwork}){
 const renewalRevision=id(),accountRevision=id(),next=JSON.stringify({...prior,ownerId,...changes})
 const by=actor.door?`agent:${actor.door.agentId} for person:${actor.id}`:`person:${actor.id}`
 const source=actor.door?'Signed Business pipeline update, operation '+actor.door.operationId:'Human pipeline review'
 const history=(field:string,before:string,after:string)=>stmt(db,`INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at)
   VALUES(?,?,?,?,?,?,?,?)`,id(),renewalId,field,before,after,by,source,now())
 await db.batch([...guards,
  stmt(db,'UPDATE buoy_renewals SET document=?,revision=? WHERE id=?',next,renewalRevision,renewalId),
  history('pipeline',JSON.stringify(prior),next),
  ...(sent?[stmt(db,'UPDATE buoy_renewals SET paperwork=? WHERE id=?',JSON.stringify(sent.after),renewalId),
   history('paperwork:offer',JSON.stringify(sent.before.offer),JSON.stringify(sent.after.offer)),...accountAudit(db,actor,prior.accountId,'renewal.offer-sent')]:[]),
  stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',accountRevision,prior.accountId),
  ...accountAudit(db,actor,prior.accountId,'renewal.pipeline-changed'),stmt(db,'DELETE FROM buoy_assertions')])
 return {renewalId,renewalRevision,accountRevision}
}

export async function saveRenewal(db:D1Database,actor:Actor,recordId:string,input:Input){
 requirePerson(actor)
 insist(Object.keys(input).every(k=>['revision','stage','forecast','ownerId','riskReasons'].includes(k)),'Unsupported renewal update property.')
 const row=await stmt(db,`SELECT r.document,r.revision,s.document AS settings,s.revision AS settingsRevision
  FROM buoy_renewals r JOIN buoy_renewal_settings s ON s.singleton=1 WHERE r.id=?`,recordId)
  .first<{document:string;revision:string;settings:string;settingsRevision:string}>()
 insist(row,'Renewal not found.',404)
 insist(row.revision===input.revision,'Renewal changed. Reload before saving.',409)
 const prior=JSON.parse(row.document) as Renewal
 insist(!prior.outcome,'An outcome has already been approved for this renewal.',409)
 const changes=pipeline(input,JSON.parse(row.settings).stages)
 insist(input.ownerId===null||typeof input.ownerId==='string','Choose a renewal owner or null.')
 await commitPipeline(db,actor,recordId,prior,changes,[
  authority(db,actor,true),
  guard(db,'EXISTS(SELECT 1 FROM buoy_renewals WHERE id=? AND revision=?)',recordId,row.revision),
  guard(db,'EXISTS(SELECT 1 FROM buoy_renewal_settings WHERE revision=?)',row.settingsRevision),
  ...(input.ownerId?[guard(db,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active')",input.ownerId)]:[]),
 ],input.ownerId)
 return {id:recordId}
}

export async function checkPipelineUpdate(db:D1Database,actor:Actor,args:Input,replayKey?:string){
 const door=actor.door
 insist(actor.kind==='agent'&&door?.consent&&door.clientId&&!actor.tokenId&&door.sponsorId===actor.id
  &&door.scopes.includes(pipelineScope)&&['owner','admin'].includes(actor.role),'Signed pipeline authority required.',403)
 const renewalId=String(args.renewalId)
 const row=await assignedPipeline(db,actor.id,renewalId)
 insist(row&&row.prior.accountId===args.accountId&&row.prior.sourceVersionId===args.sourceVersionId
  &&row.settingsRevision===args.settingsRevision,'Renewal assignment, source or configuration changed.',409)
 if(replayKey){
  // The original revisions have been consumed. Only this signed delegation
  // may recover its receipt while the opportunity remains available.
  insist(await stmt(db,`SELECT 1 FROM agent_door_calls c JOIN agent_door_audit a ON a.id=c.decision_id
   WHERE c.agent=? AND c.key=? AND json_extract(a.row,'$.consent')=? AND json_extract(a.row,'$.client_id')=?
   AND json_extract(a.row,'$.sponsor.id')=?`,door.agentId,replayKey,door.consent,door.clientId,actor.id).first(),
   'The original delegation is required.',403)
 }else insist(row.revision===args.renewalRevision&&row.accountRevision===args.accountRevision,'Account or renewal changed.',409)
 const input=object(args.pipeline)
 insist(Object.keys(input).every(k=>['stage','forecast','riskReasons'].includes(k)),'Unsupported pipeline property.')
 const changes=pipeline(input,row.stages)
 insist(changes.forecast!=='at-risk'||changes.riskReasons.length,'Supply an at-risk reason.')
 const target={kind:'renewal',id:renewalId}
 // Where the offer stands. The offer itself stays the owner's decision, and a replay leaves it alone.
 const note=args.offerSent===undefined||replayKey?undefined:object(args.offerSent)
 const after=note&&{...row.paperwork,...offerSent(row.paperwork.offer,note.sentOn,note.reference,
  {confirmedAt:now(),confirmedBy:`agent:${door.agentId} [person:${actor.id}]`,confirmedByName:door.label})}
 const save=()=>{
  insist(!replayKey,'A receipt cannot authorize a change.',403)
  return commitPipeline(db,actor,renewalId,row.prior,changes,[
   doorAuthority(db,actor,false,pipelineScope),runningDecision(db,door,pipelineScope,target.kind,target.id,1),row.fence(),
  ],undefined,after&&{before:row.paperwork,after})
 }
 return {target,changes,sent:after?.offer?.sent,save}
}
