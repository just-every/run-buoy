import type {Bindings} from '../../auth.server'
import {ToolRefusal} from '../../modules/agent-door/index.ts'
import {sha256,type D1Sql,type Json} from '../../modules/import-kit/src/d1/index.ts'
import {stmt} from '../core'
import {COLLEAGUE} from '../staff'
import {carriedTaskId} from '../carried-work'
import type {MoveInRecord} from '../migrate/carried'
import {migrationNamespace,parseMigration,type MigrationSource} from '../migrate/source'
import {unfollowed} from '../migrate/unfollowed'
import type {ImportedAccount} from './validation'
import {DOOR_KEY,importSource} from './door'
import {keptDifferences} from './kept'
import {asksForStop,wishes} from '../outreach/carried-stops'

export const agentSources=['churnzero','planhat','totango','vitally','velaris','csv'] as const satisfies readonly MigrationSource[]
export type AgentSource=typeof agentSources[number]
type Answer=Record<string,unknown>
const chunk=65536,shown=100

// The agent prepares and reads. Applying, undoing and erasing stay with the owner.
type Step='uploads'|'plan'|'cancel'|'status'|'reconcile'
const reasons:Record<string,[string,string]>={
 namespace_has_pending_import:['Another import from this product already waits for the owner.','Read it with buoy.import.read. To put this export in its place, send it again with replacePlanId set to that plan.'],
 plan_cancel_refused:['The owner has already approved that plan.','Read it with buoy.import.read. A newer export of the same product then updates it.'],
 plan_not_found:['That plan is not waiting for this product.','Read the current one with buoy.import.read.'],
 source_credential:['This export holds something that reads like a password or key, so nothing was planned.','Take it out of the export, notes included, and send it again.'],
 source_erased:['This export holds a customer who was erased here.','Leave that customer out of the export.'],
 earlier_import_holds_records:['A customer of the earlier import was erased here, so a later export can no longer be compared with it.','The other customers stay as they are. Carry later changes over one by one, or ask the owner to undo the earlier import and then send this export again.'],
 request_too_large:['This export is too large.','Send at most 900,000 characters. Leave out closed tasks and old notes.'],
}
const kit=(env:Bindings,source:AgentSource,authority:()=>D1Sql)=>async(step:Step,body:Answer):Promise<Answer>=>{
 const handler=await importSource(env,source,async()=>authority())
 const response=await handler(new Request(env.AUTH_ORIGIN+'/api/operator/import/'+step,{method:'POST',headers:{origin:env.AUTH_ORIGIN,'content-type':'application/json'},body:JSON.stringify(body)}))
 const answer=await response!.json() as Answer
 if(response!.ok)return answer
 const code=String(answer.error),known=reasons[code],waiting=(answer.details as Answer|undefined)?.planId
 if(code==='owner_required'||code==='grant_revoked_or_expired')throw new ToolRefusal('native_authority_refused','The grant or the sponsor changed while this import was prepared.')
 throw new ToolRefusal('native_conflict',(known?.[0]??`The import answered ${code.replaceAll('_',' ')}.`)+(waiting?' Plan '+waiting+'.':''),{next:known?.[1]??'Read the current state with buoy.import.read before trying again.'})
}
const reviewUrl=(env:Bindings,source:AgentSource,uploadId:string)=>env.AUTH_ORIGIN+'/app/imports?'+new URLSearchParams({upload:uploadId,source})
const tally=<T extends string>(values:T[])=>[...values.reduce((all,value)=>all.set(value,(all.get(value)??0)+1),new Map<T,number>())]

export interface PlanInput {source:AgentSource;export:string;format:'json'|'csv';columns:Record<string,Json>;dateOrder?:string;timeZone?:string;replacePlanId?:string}
export async function planImport(env:Bindings,input:PlanInput,authority:()=>D1Sql){
 const {source}=input,call=kit(env,source,authority)
 const bundle={format:'buoy-migration-v1',source,dateOrder:input.dateOrder??'iso',columns:input.columns,...(input.timeZone?{timeZone:input.timeZone}:{}),
  [input.format==='csv'?'csv':'exportText']:input.export,originalSha256:sha256(input.export)}
 // Read here first: an export or mapping that cannot be read is never stored.
 const parsed=parseMigration(bundle as unknown as Json,source)
 if(parsed.length===1&&parsed[0].kind==='migration-rejected'&&parsed[0].sourceId==='bundle')
  throw new ToolRefusal('native_conflict',String((parsed[0].payload as Answer).reason),{next:'Nothing was stored. Correct this and send the export again.'})
 const bytes=new TextEncoder().encode(JSON.stringify(bundle)),bundleSha256=sha256(bytes),totalChunks=Math.ceil(bytes.length/chunk)
 let uploadId:string|undefined
 for(let index=0;index<totalChunks;index++){
  const part=bytes.subarray(index*chunk,(index+1)*chunk)
  uploadId=String((await call('uploads',{...(uploadId?{uploadId}:{}),name:source+'.json',bundleSha256,totalBytes:bytes.length,totalChunks,index,chunkSha256:sha256(part),base64:Buffer.from(part).toString('base64')})).uploadId)
 }
 if(input.replacePlanId)await call('cancel',{planId:input.replacePlanId})
 const {head}=await lineage(env.DB,source),catchup=!!head&&await comparable(env.DB,head)
 const plan=await call('plan',{uploadId,...(catchup?{catchup}:{})}) as {planId:string;fingerprint:string;summary:{sourceRecords:number;unchanged:number};differences:Record<'additions'|'replacements'|'unchanged'|'gone'|'conflicts',string[]>;rejected:{kind:string;sourceId:string;reason:string}[]}
 // The plan also lists collections and refused rows. Only customers count here.
 const customers=(change:keyof typeof plan.differences)=>plan.differences[change].map(key=>JSON.parse(key) as [string,string]).filter(([kind])=>kind==='customer-account').map(([,id])=>id)
 const added=customers('additions'),changed=customers('replacements'),unchanged=customers('unchanged'),edited=customers('conflicts'),gone=customers('gone')
 // Another id column would bring the same customers a second time. A second part of
 // a split export has other customers, so their names tell the two apart.
 if(gone.length&&added.length&&!changed.length&&!unchanged.length&&!edited.length){
  const here=new Set((await movedIn(env.DB,source)).map(row=>(JSON.parse(row.document) as ImportedAccount).name))
  const twice=parsed.filter(({kind,payload})=>kind==='customer-account'&&here.has((payload as unknown as {account:ImportedAccount}).account.name)).length
  if(twice*2>added.length){
   await call('cancel',{planId:plan.planId})
   throw new ToolRefusal('native_conflict',twice+' customers in this export are already here under another id and would arrive a second time.',{next:'Map id to the same source field as in the earlier import and send the export again. The plan was discarded.'})
  }
 }
 // An export that adds and changes nothing here leaves the owner nothing to approve, and a plan nobody needs would hold up the next one.
 const asked=await wishes(env.DB,parsed)
 const nothingNew=catchup&&!plan.differences.additions.length&&!plan.differences.replacements.length&&!await asksForStop(env.DB,asked)
 if(nothingNew)await call('cancel',{planId:plan.planId})
 const differences=await keptDifferences(env.DB,plan.differences.conflicts,parsed)
 // A customer worked on here is under kept. A row that brought nobody is rejected in each later export too, until it is mended.
 const refused=plan.rejected.filter(({kind,reason})=>kind!=='customer-account'||reason!=='Native edit conflict; previous imported targets preserved.')
 const left=[...refused,...parsed.filter(({kind,sourceId})=>kind==='migration-rejected'&&!refused.some(row=>row.kind===kind&&row.sourceId===sourceId))
  .map(({kind,sourceId,payload})=>({kind,sourceId,reason:String((payload as Answer).reason)}))]
 return {source,...(nothingNew?{planId:null,uploadId:null,fingerprint:null,state:'nothing-new',reviewUrl:null}
   :{planId:plan.planId,uploadId,fingerprint:plan.fingerprint,state:'waiting-for-owner',reviewUrl:reviewUrl(env,source,uploadId!)}),updatesEarlierImport:catchup,
  customers:{new:added.length,changed:changed.length,unchanged:unchanged.length,absentButKept:gone.length,editedHereAndKept:edited.length},
  kept:{absent:gone.slice(0,shown),editedHere:edited.slice(0,shown),exportSays:[...differences].slice(0,shown).map(([record,differs])=>({record,differs})),
   ...(asked.mailAgain.length?{mailAgain:asked.mailAgain.slice(0,shown)}:{})},
  rejected:{count:left.length,records:left.slice(0,shown).map(({sourceId,reason})=>({record:sourceId,reason}))},
  ...await arrivals(env.DB,parsed)}
}
/** What the owner needs to know before approving, read by the parser that applies it. */
async function arrivals(db:D1Database,records:ReturnType<typeof parseMigration>){
 const accounts=records.flatMap(record=>record.kind==='customer-account'?[{...record.payload as unknown as {account:ImportedAccount;unmapped:string[];unfollowed?:string[]},record:record.sourceId}]:[])
 const attention=accounts.flatMap(row=>{const reasons=unfollowed(row);return reasons.length?[{record:row.record,name:row.account.name,reasons}]:[]})
 const staff=new Set((await stmt(db,`SELECT lower(email) AS email FROM oa_operators WHERE status='active' AND ${COLLEAGUE}`).all<{email:string}>()).results.map(row=>row.email))
 const owners=tally(accounts.map(({account})=>account.moveIn?.owner?.email??'')).map(([email,count])=>({email:email||null,accounts:count,active:staff.has(email)}))
 return {
  noticeNotConfirmed:accounts.filter(({account})=>account.noticeDays===null).length,
  notFollowed:{count:attention.length,records:attention.slice(0,shown)},
  owners,ownersNotHere:owners.filter(row=>!row.active).reduce((sum,row)=>sum+row.accounts,0),
  carried:records.flatMap(record=>{
   if(record.kind!=='migration-carried')return []
   const {collection,count,brought,reasons,askedForNoSurveys}=record.payload as unknown as {collection:string;count:number;brought:number;reasons:Record<string,number>;askedForNoSurveys?:number}
   return [{collection,count,brought,reasons,...(askedForNoSurveys?{askedForNoSurveys}:{})}]
  }),
  notCarried:[...tally(accounts.flatMap(row=>row.unmapped)).map(([field,count])=>({field,records:count})),
   ...records.flatMap(record=>record.kind==='migration-unmapped'?[{field:String((record.payload as Answer).collection),records:Number((record.payload as Answer).count)}]:[])],
 }
}

async function lineage(db:D1Database,source:AgentSource){
 const row=await stmt(db,'SELECT head_id,pending_id FROM ik_door_namespaces WHERE installation_id=? AND namespace=?',DOOR_KEY,migrationNamespace(source)).first<{head_id:string|null;pending_id:string|null}>()
 return {head:row?.head_id??null,pending:row?.pending_id??null}
}
// Erasing any customer withdraws the reviewed copy of the import that brought them.
const comparable=async(db:D1Database,id:string)=>!!await stmt(db,'SELECT 1 FROM ik_door_plan_chunks WHERE plan_id=? LIMIT 1',id).first()
const planned=(db:D1Database,id:string)=>stmt(db,`SELECT p.id AS planId,p.fingerprint,a.reviewer AS approvedBy,a.approved_at AS approvedAt,
 (SELECT u.id FROM ik_door_uploads u WHERE u.installation_id=p.installation_id AND u.namespace=p.namespace AND u.bundle_sha256=p.bundle_sha256 ORDER BY u.rowid DESC LIMIT 1) AS uploadId
 FROM ik_door_plans p LEFT JOIN ik_door_approvals a ON a.plan_id=p.id WHERE p.id=?`,id).first<{planId:string;fingerprint:string;approvedBy:string|null;approvedAt:string|null;uploadId:string|null}>()

type Native={id:string;document:string;revision:string;ownerId:string|null}
const movedIn=async(db:D1Database,source:AgentSource)=>(await stmt(db,`SELECT a.id,a.document,a.revision,o.owner_id AS ownerId FROM ik_provenance p JOIN ik_door_plans d ON d.job_id=p.job_id
 JOIN buoy_accounts a ON a.id=p.target_id LEFT JOIN buoy_account_owners o ON o.account_id=a.id
 WHERE p.reversed=0 AND d.installation_id=? AND d.namespace=? ORDER BY a.id`,DOOR_KEY,migrationNamespace(source)).all<Native>()).results
/** The native records of one import, as they are now, to compare with the export. */
export async function readImport(env:Bindings,source:AgentSource,after:string,authority:()=>D1Sql){
 const db=env.DB,call=kit(env,source,authority)
 let {head,pending}=await lineage(db,source)
 // The kit records a finished apply on its next read.
 if(pending??head){await call('status',{planId:pending??head});({head,pending}=await lineage(db,source))}
 const [waiting,applied]=await Promise.all([pending,head].map(id=>id?planned(db,id):null))
 const rows=await movedIn(db,source)
 const tasks=new Set((await stmt(db,"SELECT id FROM buoy_tasks WHERE substr(id,1,7)='movein_'").all<{id:string}>()).results.map(row=>row.id))
 const accounts=rows.map(row=>summary(row,tasks)),page=accounts.filter(row=>row.id>after).slice(0,shown)
 const check=head&&!pending&&await comparable(db,head)?await call('reconcile',{planId:head}) as {ok:boolean}:null
 return {source,
  waiting:waiting&&{planId:waiting.planId,fingerprint:waiting.fingerprint,state:waiting.approvedAt?'applying':'waiting-for-owner',reviewUrl:waiting.uploadId?reviewUrl(env,source,waiting.uploadId):null},
  applied:applied&&{planId:applied.planId,fingerprint:applied.fingerprint,approvedBy:applied.approvedBy,approvedAt:applied.approvedAt,unchangedSinceImport:check?.ok??null},
  totals:totals(accounts),accounts:page,next:accounts.length&&page.length&&page.at(-1)!.id!==accounts.at(-1)!.id?page.at(-1)!.id:null}
}
type Summary=ReturnType<typeof summary>
function summary(row:Native,tasks:Set<string>){
 const account=JSON.parse(row.document) as ImportedAccount,moveIn:MoveInRecord|undefined=account.moveIn
 return {id:row.id,revision:row.revision,sourceId:moveIn?.sourceId??null,name:account.name,renewalDate:account.renewalDate,noticeDays:account.noticeDays,ownerId:row.ownerId,
  contract:moveIn?.contract??null,healthScore:moveIn?.healthScore??null,contacts:moveIn?.contacts.length??0,askedForNoMail:moveIn?.contacts.filter(contact=>contact.mail==='stopped').length??0,
  askedForNoSurveys:moveIn?.contacts.filter(contact=>contact.surveys==='stopped').length??0,
  openWork:moveIn?.openWork.length??0,openWorkHere:moveIn?.openWork.filter(item=>tasks.has(carriedTaskId(row.id,item.id))).length??0,
  notes:moveIn?.notes.length??0,playbooks:moveIn?.playbooks.length??0}
}
function totals(accounts:Summary[]){
 const sum=(key:'contacts'|'askedForNoMail'|'askedForNoSurveys'|'openWork'|'openWorkHere'|'notes'|'playbooks')=>accounts.reduce((total,row)=>total+row[key],0)
 const amounts=new Map<string|null,string[]>()
 for(const {contract} of accounts)if(contract?.amount)amounts.set(contract.currency,[...amounts.get(contract.currency)??[],contract.amount])
 return {accounts:accounts.length,withoutOwner:accounts.filter(row=>!row.ownerId).length,noticeNotConfirmed:accounts.filter(row=>row.noticeDays===null).length,
  contacts:sum('contacts'),askedForNoMail:sum('askedForNoMail'),askedForNoSurveys:sum('askedForNoSurveys'),openWork:sum('openWork'),openWorkHere:sum('openWorkHere'),notes:sum('notes'),playbooks:sum('playbooks'),
  amounts:[...amounts].map(([currency,values])=>({currency,accounts:values.length,total:exact(values)}))}
}
/** Decimal text added without rounding. Null when any amount is not a plain number. */
function exact(values:string[]):string|null{
 const parts=values.map(value=>/^(-?)(\d+)(?:\.(\d+))?$/.exec(value))
 if(parts.some(part=>!part))return null
 const digits=Math.max(...parts.map(part=>part![3]?.length??0))
 const total=parts.reduce((sum,part)=>sum+BigInt(part![1]+part![2]+(part![3]??'').padEnd(digits,'0')),0n)
 const text=(total<0n?-total:total).toString().padStart(digits+1,'0')
 return (total<0n?'-':'')+(digits?text.slice(0,-digits)+'.'+text.slice(-digits):text)
}
