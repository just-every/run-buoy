import {guard,insist,stmt,type Actor} from '../core'
import {doorAuthority,runningDecision,type ExperimentScope} from '../door/authority'
import {definitions,evaluated,fence,snapshot} from '../segments/snapshot'
import {includes} from '../segments/rules'
import {localTime} from '../settings'
import {get,signedRevision,type Assignment,type Subject} from './records'
import {privateStep} from './enrollment'

// Re-read the original rows, including holdouts. A run counts only if its
// pinned version, step, source and private task are still linked and owned.
const rosterSql=`SELECT json_group_array(json_object(
 'account_id',account_id,'pair_index',pair_index,'cohort',cohort,'baseline',baseline,'run_id',run_id,
 'taskId',task_id,'completedAt',completed_at,'workRevision',work_revision,'renewed',renewed
)) AS roster FROM (
 SELECT s.*,t.id AS task_id,t.completed_at,r.account_revision AS work_revision,
  EXISTS(SELECT 1 FROM buoy_decisions WHERE account_id=s.account_id AND outcome='renewed') AS renewed
 FROM buoy_experiment_accounts s JOIN buoy_experiments e ON e.id=s.experiment_id
 LEFT JOIN buoy_playbooks b ON b.id=e.playbook_id AND b.enabled=1
 LEFT JOIN buoy_playbook_versions v ON v.id=b.revision AND v.playbook_id=b.id AND v.published_by=e.approved_by
 LEFT JOIN buoy_playbook_runs r ON r.id=s.run_id AND r.playbook_id=b.id AND r.version_id=v.id
  AND r.account_id=s.account_id AND r.entry_key='experiment:'||e.id AND r.cursor=1 AND r.status='completed'
 LEFT JOIN buoy_playbook_proposals x ON x.run_id=r.id AND x.step_index=0
 LEFT JOIN buoy_proposals p ON p.id=x.proposal_id AND p.account_id=s.account_id AND p.status='approved'
  AND p.kind='playbook' AND p.prepared_by=e.approved_by AND p.approved_by=p.prepared_by
  AND p.account_revision=json_extract(s.baseline,'$.revision') AND json_type(p.payload,'$.delegatedTask')='true'
  AND json_extract(p.payload,'$.experimentId')=e.id AND json_extract(p.payload,'$.playRun')=r.id
  AND json_extract(p.payload,'$.playStep')=0 AND json_extract(p.payload,'$.ownerId')=r.owner_id
 LEFT JOIN buoy_tasks t ON t.id=p.id AND t.proposal_id=p.id AND t.account_id=s.account_id
  AND t.owner_id=r.owner_id AND t.owner_id=? AND t.title=? AND t.renewal_id IS NULL
 WHERE e.id=? ORDER BY s.pair_index,s.cohort
)`
type Retained=Subject&{taskId:string|null;completedAt:string|null;workRevision:string|null;renewed:number}

const available=`EXISTS(SELECT 1 FROM bs_settings b, agent_door_state s, oa_operators o
 WHERE b.singleton=1 AND b.stopped=0 AND s.id=1 AND o.id=?
 AND json_extract(b.document,'$.business')=json_extract(s.envelope,'$.business')
 AND (o.role='owner' OR EXISTS(SELECT 1 FROM bs_team WHERE operator_id=o.id AND state IN ('active','invited')
  AND business_role='admin' AND business_id IS NOT NULL))
 AND NOT EXISTS(SELECT 1 FROM buoy_away WHERE person_id=o.id AND starts_on<=? AND ends_on>=?))`

export async function checkExperiment(db:D1Database,actor:Actor,scope:ExperimentScope,args:Record<string,unknown>,replay:boolean){
 const door=actor.door
 insist(door?.consent&&door.clientId&&!actor.tokenId&&door.sponsorId===actor.id&&door.scopes.includes(scope)
  &&['owner','admin'].includes(actor.role),'Signed experiment authority required.',403)
 const key=String(args.id),row=await get(db,key),d=JSON.parse(row.document)
 const completing=scope==='experiment.complete',started=completing||replay
 insist(row.revision===args.revision&&row.status===(started?'approved':'proposed')
  &&d.intervention==='additional-check-in','Experiment unavailable or changed.',409)

 const at=new Date(),on=at.toISOString().slice(0,10)
 const timing=await db.prepare("SELECT value FROM buoy_settings WHERE key='tasks'").first<{value:string}>()
 const timeZone=timing?JSON.parse(timing.value).timeZone:null,day=localTime(timeZone,at).date
 const staff=[actor.id,day,day]
 insist(await stmt(db,'SELECT 1 WHERE '+available,...staff).first(),'A current assignee is required.',403)
 const source=[actor.id,privateStep.title,key]
 const raw=await stmt(db,rosterSql,...source).first<string>('roster')
 insist(raw,'Experiment assignments unavailable.',409)
 const cohort:Retained[]=JSON.parse(raw)
 const image=await snapshot(db),segment=definitions(image.value).find(s=>s.id===d.segmentId)
 insist(segment&&cohort.length===d.pairs*2&&image.value.custom.definitions.some(f=>'custom.'+f.key===d.tenureField&&f.type==='date'),
  'The complete original segment and pairs are required.',409)
 const pairs:Assignment[]=cohort.map(s=>({accountId:s.account_id,baseline:JSON.parse(s.baseline),pairIndex:s.pair_index,cohort:s.cohort}))
 insist(await signedRevision(actor,key,d,segment,pairs,image.value)===row.revision,'The signed assignment changed.',409)
 const accounts=new Map(evaluated(image.value,on).map(a=>[a.account.id,a]))
 for(const [i,s] of cohort.entries()){
  const b=pairs[i].baseline,a=accounts.get(s.account_id),v=a?.values
  const assigned=started&&s.cohort==='enrolled'
  insist(!s.renewed&&(assigned?s.run_id&&s.taskId:!s.run_id),'Stale assignment.',409)
  insist(a&&v&&v.ownerId===actor.id&&a.account.revision===(assigned?s.workRevision:b.revision)
   &&includes(segment,s.account_id,v,a.people)&&v['health.status']===b.health&&(v['health.score']??null)===b.healthScore
   &&v['revenue.status']==='active'&&v['revenue.arrMinor']===b.arrMinor&&v['revenue.currency']===b.currency
   &&v['revenue.reference']===b.arrReference&&v[d.tenureField]===b.customerSince&&b.customerSince<=on,
   'The current assignment or baseline no longer matches.',409)
 }
 const enrolled=cohort.filter(s=>s.cohort==='enrolled')
 insist(enrolled.length===d.pairs,'Incomplete pairs.',409)
 const task=enrolled.find(s=>s.taskId===args.taskId&&s.account_id===args.accountId)
 if(completing)insist(task?.taskId&&!!task.completedAt===replay&&(replay||task.workRevision===args.accountRevision),'Private check-in unavailable.',409)
 const target=task?.taskId?{kind:'task',id:task.taskId}:{kind:'experiment',id:key}
 const measure=completing?1:enrolled.length
 const guards=()=>[
  doorAuthority(db,actor,false,scope),runningDecision(db,door,scope,target.kind,target.id,measure),
  guard(db,available,...staff),guard(db,"(SELECT value FROM buoy_settings WHERE key='tasks') IS ?",timing?.value??null),
  guard(db,'EXISTS(SELECT 1 FROM buoy_experiments WHERE id=? AND revision=? AND status=? AND document=?)',key,row.revision,row.status,row.document),
  guard(db,`(${rosterSql})=?`,...source,raw),fence(db,image),
 ]
 return {actor,at,day,timeZone,accounts,cohort,enrolled,row,d,task,measure,target,guards}
}
export type CheckedExperiment=Awaited<ReturnType<typeof checkExperiment>>
