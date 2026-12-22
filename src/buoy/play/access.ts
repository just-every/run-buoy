import {digest} from '../access'
import {refusal} from '../door/refusal'
import {guard,insist,stmt,type Actor} from '../core'
import {doorAuthority,runningDecision,type PlayScope} from '../door/authority'
import {localTime} from '../settings'
import {evaluated,fence,snapshot} from '../segments/snapshot'
import {hasPrivateWait} from './model'
import type {Run} from './engine'
import type {ToolContext} from '../../modules/agent-door/index.ts'

export type Commit=(statements:D1PreparedStatement[])=>Promise<unknown>

// The current account holder must also be the configured run owner. Neither
// a team role nor a signed scope can promote a sponsor to native admin.
const assigned=`FROM buoy_account_owners a JOIN oa_operators o ON a.owner_id=o.id
 JOIN bs_settings b ON b.singleton=1 AND b.stopped=0
 JOIN agent_door_state s ON s.id=1 AND json_extract(b.document,'$.business')=json_extract(s.envelope,'$.business')
 WHERE a.account_id=? AND o.id=? AND o.status='active'
 AND (o.role='owner' OR (o.role='admin' AND EXISTS(SELECT 1 FROM bs_team t WHERE t.operator_id=o.id
  AND t.business_role='admin' AND t.business_id IS NOT NULL AND t.state IN ('active','invited'))))
 AND NOT EXISTS(SELECT 1 FROM buoy_away WHERE person_id=o.id AND ? BETWEEN starts_on AND ends_on)
 AND (SELECT value FROM buoy_settings WHERE key='tasks') IS ?`
const transfers='(SELECT count(*) FROM buoy_handovers h WHERE h.account_id=a.account_id)'
export async function playAccess(db:D1Database,actor:Actor,scope:PlayScope,accountId:string,approvalBatch:ToolContext['approvalBatch']){
 const door=actor.door
 insist(door?.clientId&&door.consent&&door.sponsorId===actor.id&&door.scopes.includes(scope)&&!actor.tokenId&&
  ['owner','admin'].includes(actor.role),'Signed playbook authority required.',403)
 const at=new Date(),on=at.toISOString().slice(0,10)
 const timing=await db.prepare("SELECT value FROM buoy_settings WHERE key='tasks'").first<string>('value')
 const timeZone=timing?JSON.parse(timing).timeZone:null,day=localTime(timeZone,at).date
 const params=[accountId,actor.id,day,timing]
 const row=await stmt(db,`SELECT json_extract(s.envelope,'$.business') AS business,${transfers} AS handovers ${assigned}`,...params)
  .first<{business:string;handovers:number}>()
 insist(row?.business,'Assigned account required.',404)
 const identity=[row.business,door.agentId,door.clientId,door.consent,actor.id,door.sponsorVersion]
 // The signed play's native assignment is the conditional primary for a held write.
 // Base aborts the whole transaction on zero rows, including its one-shot marker.
 // Other calls keep the constraint assertion in their own batch.
 const current=`EXISTS(SELECT 1 ${assigned} AND ${transfers}=? AND json_extract(s.envelope,'$.business')=?)`
 const bindings=[...params,row.handovers,row.business]
 const commit:Commit=approvalBatch
  ? statements=>approvalBatch(stmt(db,`INSERT INTO buoy_assertions(ok) SELECT 1 WHERE ${current}`,...bindings),statements)
  : statements=>db.batch(statements)
 const guards=(target:{kind:string;id:string})=>[
  doorAuthority(db,actor,false,scope),runningDecision(db,door,scope,target.kind,target.id),
  ...(approvalBatch?[]:[guard(db,current,...bindings)]),
 ]
 const privateGrants=[door.scopes.includes('playbook.publish_private_waits'),door.scopes.includes('playbook.publish_private')].map(Number)
 return {db,actor,accountId,at,on,day,timeZone,identity,handovers:row.handovers,guards,scope,privateGrants,commit}
}
export type Access=Awaited<ReturnType<typeof playAccess>>
export async function evidence(access:Access){
 const {db,accountId,on}=access
 const image=await snapshot(db,on),a=evaluated(image.value,on).find(row=>row.account.id===accountId)
 insist(a&&a.values.ownerId===access.actor.id,'Account unavailable.',404)
 return {...access,image,a,source:()=>fence(db,image)}
}
export type Evidence=Awaited<ReturnType<typeof evidence>>

// Bind the timed and task-only grants in the same order for offers and run history.
export const privateGrant=`(CASE WHEN ${hasPrivateWait} THEN ? ELSE ? END)`
const owned=`FROM buoy_playbook_runs r JOIN buoy_delegated_plays d ON d.run_id=r.id
 WHERE r.account_id=? AND d.business=? AND d.agent_id=? AND d.client_id=? AND d.consent=?
 AND d.sponsor_id=? AND d.sponsor_version=? AND r.owner_id=d.sponsor_id
 AND NOT EXISTS(SELECT 1 FROM buoy_private_publications x JOIN buoy_playbook_versions v ON v.id=x.version_id
  WHERE x.version_id=r.version_id AND ${privateGrant}=0)`
export const runPageSize=100
type HistoryRow={runId:string;playbookId:string;status:string;startedAt:string;revision:string;versionId:string}
export async function ownRuns(e:Evidence,view:object,checks:D1PreparedStatement[],cursor?:string){
 const {db,accountId,identity,privateGrants,handovers,actor}=e
 // Read the ordered projection once, in the transaction that validates this
 // audience. A count or newest ID alone misses edits on either side of a page.
 const [history]=await db.batch<HistoryRow>([
  stmt(db,`SELECT r.id AS runId,r.playbook_id AS playbookId,r.status,r.started_at AS startedAt,
   r.revision,r.version_id AS versionId ${owned} ORDER BY r.started_at DESC,r.id`,
   accountId,...identity,...privateGrants),
  ...e.guards({kind:'account',id:accountId}),e.source(),...checks,stmt(db,'DELETE FROM buoy_assertions'),
 ])
 const rows=history.results
 const door=actor.door!
 // An index is meaningful only inside this exact ordered view. No cursor
 // provides authority, and the digest exposes no delegation or run fields.
 const fingerprint=rows.length>runPageSize
  ?await digest(JSON.stringify([identity,handovers,door.roleRevision,[...door.scopes].sort(),view,rows]))
  :null
 const boundary=async(index:number)=>index+'.'+await digest(JSON.stringify(['runs-v1',fingerprint,index]))
 const start=cursor===undefined?0:Number(cursor.split('.')[0])
 if(cursor!==undefined&&(!Number.isSafeInteger(start)||start<=0||start>=rows.length||start%runPageSize||cursor!==await boundary(start)))
  throw refusal('native_conflict',{next:'Restart buoy.playbook.list with accountId only. Discard earlier pages and use the new nextRunCursor.'})
 const end=start+runPageSize
 const runs=rows.slice(start,end).map(({runId,playbookId,status,startedAt})=>({runId,playbookId,status,startedAt}))
 return {runs,nextRunCursor:end<rows.length?await boundary(end):null}
}
export type SignedRun=Run&{
 entry_id:string;handovers:number;contact_id:string|null;contact_revision:string|null
 delivery_id:string|null;requested_at:string|null;delivered_at:string|null;handoff:string|null;route:string;handoff_reason:string|null;response:string|null;responded_at:string|null
}
export async function ownRun(access:Access,runId:string){
 // A narrower credential cannot read or replay private work. Stop remains
 // available to the original delegation with its independent stop scope.
 const {db,accountId,identity,scope,privateGrants}=access
 const params=[accountId,...identity,...(scope==='playbook.stop'?[1,1]:privateGrants),runId]
 const run=await stmt(db,`SELECT r.*,d.entry_id,d.handovers,d.contact_id,d.contact_revision,
  d.delivery_id,d.requested_at,d.delivered_at,d.status AS handoff,d.route,d.reason AS handoff_reason,d.response,d.responded_at ${owned} AND r.id=?`,...params).first<SignedRun>()
 insist(run,'Delegated run unavailable.',404)
 const current=()=>guard(db,`EXISTS(SELECT 1 ${owned} AND r.id=? AND r.revision=?
  AND d.delivery_id IS ? AND d.status IS ? AND d.delivered_at IS ? AND d.response IS ? AND d.contact_id IS ?)`,
  ...params,run.revision,run.delivery_id,run.handoff,run.delivered_at,run.response,run.contact_id)
 return {run,current}
}
