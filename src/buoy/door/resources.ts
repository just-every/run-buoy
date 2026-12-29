import {assignedPipeline} from '../renewals/pipeline-access'
import {pipelineScope} from '../renewals/pipeline'
import {outreachEvidence} from '../outreach/send'
import type {Bindings} from '../../auth.server'
import type {ResourceDefinition} from '../../modules/agent-door/index.ts'
import {DATA_CLASSES,type AgentPolicy} from '../agent-policy/policy'
import type {BillingDocument} from '../billing/types'
import type {Actor} from '../core'
import type {ConfirmedContract} from '../revenue/types'
import {TERM_MEANING,statedBy} from '../revenue/model'
import type {Renewal} from '../renewals'
import {decisionSnapshot} from '../renewals/decisions'
import {JUDGED_SQL,offerLinks,readRenewal} from '../renewals/judged'
import type {RoleAccess} from '../roles/access'
import {nativeAuthority} from './native'

const renewalPrefix='buoy://renewals/'
const observationPrefix='buoy://observations/'
export const renewalUri=(id:string)=>renewalPrefix+encodeURIComponent(id)
export const observationUri=(id:string|null)=>id===null?null:observationPrefix+encodeURIComponent(id)
const scope='renewals.list'

// Assigned profiles have their own scoped forecasts and approvals. The native
// pipeline and retained Stripe history use separate staff permissions.
export function evidenceAccess(person:Actor,access:RoleAccess,policy?:AgentPolicy){
 return {
  account:!access.restricted&&(!policy||policy.dataClasses.includes('account')),
  billing:!access.restricted&&['owner','admin'].includes(person.role)&&(!policy||policy.dataClasses.includes('billing')),
 }
}

type EvidenceAccess=ReturnType<typeof evidenceAccess>
type RenewalEvidenceRow={id:string;accountId:string;sourceKind:string|null;sourceObservationId:string|null;actualObservationId:string|null}
type RenewalRow=RenewalEvidenceRow & {document:string;paperwork:string|null;judgedAt:string|null;revision:string;createdAt:string}
const renewalColumns=`r.id,r.account_id AS accountId,json_extract(r.document,'$.sourceKind') AS sourceKind,
 source.id AS sourceObservationId,actual.id AS actualObservationId`
const renewalSources=`FROM buoy_renewals r
 LEFT JOIN buoy_billing_snapshots source ON source.account_id=r.account_id AND json_extract(r.document,'$.sourceKind')='stripe-test'
  AND source.id=json_extract(r.document,'$.sourceVersionId')
 LEFT JOIN buoy_billing_snapshots actual ON actual.account_id=r.account_id AND actual.id=json_extract(r.document,'$.billingActual.snapshotId')`
const canReadRenewal=(row:RenewalEvidenceRow,access:EvidenceAccess)=>access.account&&(row.sourceKind!=='stripe-test'||access.billing)

export async function renewalEvidenceLinks(db:D1Database,accountIds:string[],access:EvidenceAccess){
 const links=new Map<string,{uri:string;name:string}>()
 if((!access.account&&!access.billing)||!accountIds.length)return []
 const {results}=await db.prepare(`SELECT ${renewalColumns} ${renewalSources}
  WHERE r.account_id IN (SELECT value FROM json_each(?)) ORDER BY r.id`).bind(JSON.stringify(accountIds)).all<RenewalEvidenceRow>()
 for(const row of results){
  if(canReadRenewal(row,access)){
   const uri=renewalUri(row.id)
   links.set(uri,{uri,name:'Renewal evidence'})
  }
  if(access.billing)for(const id of [row.sourceObservationId,row.actualObservationId]){
   const uri=observationUri(id)
   if(uri)links.set(uri,{uri,name:'Retained Stripe billing observation'})
  }
 }
 return [...links.values()]
}

const RENEWAL_AMOUNTS='expectedArrMinor and resultArrMinor are yearly rates. A sourceIssue or sourceGap means these amounts describe the approval only. '+TERM_MEANING.replace('arrMinor is','expectedArrMinor is')
type ContractRow={id:string;revision:string;sourceKind:string;recordedBy:string;recordedAt:string;document:string}
type ObservationRow={id:string;accountId:string;bindingId:string;connectionId:string;customerId:string;sourceSystem:string;sourceReference:string;observedAt:string;receivedAt:string;accountRevision:string;document:string}

export function buoyResources(env:Bindings):ResourceDefinition[]{
 const options={
  scope,classes:['standard'] as ResourceDefinition['classes'],
  classify:()=>[{class:'standard' as const,facts:{measure:1}}],
 }
 return [{
  ...options,uriTemplate:renewalPrefix+'{id}',name:'Renewal evidence',
  description:'Read the native renewal as a yearly rate and as its signed term, whether it counts and where its sum and day come from, the owner’s offer decision, who stated the terms, the retained source and any provider reconciliation variance.',
  async read(uri,ctx){
   const {person,access,grant}=await nativeAuthority(env,ctx,scope)
   const evidence=evidenceAccess(person,access,grant?.policy)
   if(!evidence.account)return null
   const row=await env.DB.prepare(`SELECT ${renewalColumns},r.document,r.paperwork,j.judgedAt,r.revision,r.created_at AS createdAt
    ${renewalSources} LEFT JOIN (${JUDGED_SQL}) j ON j.record_id=r.id WHERE r.id=?`).bind(decodeURIComponent(uri.slice(renewalPrefix.length))).first<RenewalRow>()
   if(!row||!canReadRenewal(row,evidence))return null
   const {agreement,questions,separate,...renewal}=readRenewal(JSON.parse(row.document) as Renewal,row.paperwork,row.judgedAt)
   const {currentTerms,...where}=(await decisionSnapshot(env.DB,row.accountId)).details(row.id,{...renewal,agreement,questions,separate})
   const contract=row.sourceKind==='stripe-test'?null:await env.DB.prepare(`SELECT id,revision,source_kind AS sourceKind,recorded_by AS recordedBy,recorded_at AS recordedAt,document
    FROM buoy_recurring_contract_versions WHERE account_id=? AND id=?`).bind(row.accountId,renewal.sourceVersionId).first<ContractRow>()
   const {document,...stored}=contract??{},source={...stored,...(contract?{sourceKind:statedBy(contract.sourceKind,contract.recordedBy)}:{})}
   const assigned=ctx.consent&&ctx.scopes.includes(pipelineScope)?await assignedPipeline(env.DB,person.id,row.id):null
   const pipelineUpdate=assigned?.revision===row.revision?{
    accountRevision:assigned.accountRevision,settingsRevision:assigned.settingsRevision,stages:assigned.stages,
   }:undefined
   return {untrusted:true,json:{
    // What Stripe bills is billing evidence. Without it the reader still learns that something is open.
    ...renewal,currentTerms,...(evidence.billing?{...where,agreement}:{counted:where.counted,decisionConflict:where.decisionConflict,sourceGap:where.sourceIssue?.gap,sumFrom:where.sumFrom,dayFrom:where.dayFrom,openQuestions:where.questions.length}),amounts:RENEWAL_AMOUNTS,...offerLinks(row.id,row.revision,renewal.outcome),pipelineUpdate,id:row.id,accountId:row.accountId,revision:row.revision,createdAt:row.createdAt,
    ...(evidence.billing&&(!grant||DATA_CLASSES.every(kind=>grant.policy.dataClasses.includes(kind)))?{outreach:await outreachEvidence(env,row.id,row.revision)}:{}),
    confirmedContract:document?{...source,contract:JSON.parse(document) as ConfirmedContract}:null,
    sourceObservationUri:observationUri(row.sourceObservationId),
    reconciliationObservationUri:observationUri(row.actualObservationId),
   }}
  },
 },{
  ...options,uriTemplate:observationPrefix+'{id}',name:'Retained Stripe billing observation',
  description:'Read a specific stored Stripe observation with its original account revision and native-currency amounts.',
  async read(uri,ctx){
   const {person,access,grant}=await nativeAuthority(env,ctx,scope)
   if(!evidenceAccess(person,access,grant?.policy).billing)return null
   const row=await env.DB.prepare(`SELECT id,account_id AS accountId,binding_id AS bindingId,connection_id AS connectionId,
    customer_id AS customerId,source_system AS sourceSystem,source_reference AS sourceReference,observed_at AS observedAt,
    received_at AS receivedAt,account_revision AS accountRevision,document
    FROM buoy_billing_snapshots WHERE id=?`).bind(decodeURIComponent(uri.slice(observationPrefix.length))).first<ObservationRow>()
   if(!row)return null
   const {document,...observation}=row
   return {untrusted:true,json:{...observation,document:JSON.parse(document) as BillingDocument}}
  },
 }]
}
