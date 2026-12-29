import {resumeDeferred} from './deferred'
import {periodKey} from './replaced'
import {duplicateReason} from './duplicates'
import {identity} from '../audit-records'
import {guard,id,insist,now,Problem,stmt,text,type Actor} from '../core'
import type {RenewalPaperwork} from '../revenue/types'
import type {AsOffered} from './as-offered'
import type {Renewal} from './index'
import {preparedNotice,preparedTerms,resultingArr} from './next-terms'
export const RENEWAL_OUTCOMES=['renewed','renewed-with-expansion','renewed-with-contraction','churned','deferred']
/** A decision needs a named authority: a person's approval, or an agent's own
 * record for its sponsor that company policy permitted. */
export const APPROVER_SQL="(json_extract(r.document,'$.approvedBy') LIKE 'person:%' OR json_extract(r.document,'$.approvedBy') LIKE 'agent:% for person:%')"
export const namedApprover=(value:string|undefined)=>/^(?:person:|agent:.+ for person:)/.test(value??'')
export const verifiedDecision=(r:Renewal)=>!!(r.outcome&&RENEWAL_OUTCOMES.includes(r.outcome)&&
 r.approvedAt&&Number.isFinite(Date.parse(r.approvedAt))&&namedApprover(r.approvedBy)&&r.reason?.trim()&&r.evidence?.trim())
export async function linkedRenewal(db:D1Database,accountId:string,recordId:unknown){
 const key=text(recordId,'Renewal opportunity',100),row=await stmt(db,'SELECT document,paperwork,revision FROM buoy_renewals WHERE id=? AND account_id=?',key,accountId).first<{document:string;paperwork:string|null;revision:string}>()
 insist(row,'Renewal opportunity not found on this account.',404)
 return {id:key,revision:row.revision,document:JSON.parse(row.document) as Renewal,paperwork:JSON.parse(row.paperwork??'{}') as RenewalPaperwork}
}
// The proposal and approval batches both fence the account revision, which
// changes with a contract correction or a decision on any sibling opportunity.
async function decisionSource(db:D1Database,accountId:string,current:Awaited<ReturnType<typeof linkedRenewal>>,outcome:string){
 const reason=await duplicateReason(db,accountId,current.id)
 if(reason)throw new Problem(409,reason)
 const resumed=await resumeDeferred(db,current.id,current.document,current.paperwork.noticeDays?.value,outcome)
 const source=resumed?{...current.document,...resumed.terms,sourceReference:resumed.sourceReference}:current.document
 return {source,resumedTerms:resumed?JSON.stringify(resumed.terms):undefined}
}
export async function renewalPreparation(db:D1Database,accountId:string,payload:Record<string,unknown>):Promise<Record<string,string>>{
 if(payload.renewalId===undefined){
  insist(payload.resultArrMinor===undefined&&payload.nextContract===undefined&&payload.noticeDays===undefined&&payload.datesConfirmed===undefined,'Outcome ARR and next terms require a renewal opportunity.')
  return {}
 }
 const current=await linkedRenewal(db,accountId,payload.renewalId),outcome=String(payload.outcome)
 const {source,resumedTerms}=await decisionSource(db,accountId,current,outcome)
 insist(source.apart!=='same','This Stripe subscription is the same agreement as the recorded contract. Record the outcome on the contract’s renewal, where it counts.',409)
 insist(payload.datesConfirmed===undefined||payload.nextContract!==undefined,'datesConfirmed is about the dates of nextContract. Send both.')
 const {contract,yearConfirmed}=payload.nextContract===undefined?{contract:null}:await preparedTerms(db,accountId,source,outcome,payload.nextContract,payload.datesConfirmed)
 const value=payload.resultArrMinor??(contract?resultingArr(contract):undefined)
 insist(!contract||value===resultingArr(contract),`resultArrMinor must be the yearly rate of the next terms, ${contract&&resultingArr(contract)}. Leave it out to take it from them.`)
 insist(typeof value==='number'&&Number.isSafeInteger(value)&&value>=0,'Record expected outcome ARR in nonnegative native minor units.')
 const prior=source.expectedArrMinor
 if(outcome==='renewed')insist(value===prior,'A plain renewal keeps expected ARR; choose expansion or contraction for a change.')
 if(outcome==='renewed-with-expansion')insist(value>prior,'An expansion must exceed the source expected ARR.')
 if(outcome==='renewed-with-contraction')insist(value<prior,'A contraction must be below the source expected ARR.')
 if(outcome==='churned')insist(value===0,'A churned renewal has zero expected outcome ARR.')
 if(outcome==='deferred')insist(value===prior,'A deferred renewal retains the source expected ARR pending a later decision.')
 return {...(resumedTerms?{resumedTerms}:{}),renewalId:current.id,renewalRevision:current.revision,resultArrMinor:String(value),currency:source.currency,...(contract?{nextContract:JSON.stringify(contract)}:{}),...(yearConfirmed?{yearConfirmed}:{}),...preparedNotice(payload.noticeDays,contract)}
}
export async function renewalApproval(db:D1Database,actor:Actor,accountId:string,payload:Record<string,string>,asOffered?:AsOffered|null){
 if(!payload.renewalId)return []
 const current=await linkedRenewal(db,accountId,payload.renewalId)
 insist(current.revision===payload.renewalRevision,'Renewal opportunity changed. Prepare a new outcome.',409)
 const {source,resumedTerms}=await decisionSource(db,accountId,current,payload.outcome)
 insist(resumedTerms===payload.resumedTerms,'The deferred terms changed. Prepare a new outcome.',409)
 const baseline=current.document.sourceKind==='stripe-test'?await stmt(db,'SELECT snapshot_id AS id FROM buoy_billing_current WHERE account_id=?',accountId).first<{id:string}>():null
 const next={...source,billingBaselineSnapshotId:baseline?.id,outcome:payload.outcome,reason:payload.reason,evidence:payload.evidence,resultArrMinor:Number(payload.resultArrMinor),approvedBy:identity(actor),approvedAt:now(),...(asOffered?{asOffered}:{}),billingReconciliation:'pending-provider-sync'}
 return [
  ...(baseline?[guard(db,'EXISTS(SELECT 1 FROM buoy_billing_current WHERE account_id=? AND snapshot_id=?)',accountId,baseline.id)]:[]),
  guard(db,'EXISTS(SELECT 1 FROM buoy_renewals WHERE id=? AND revision=?)',current.id,current.revision),
  // Move only on approval. Keep the ID, links and paperwork, and preserve
  // the exact deferral in history alongside the new decision.
  stmt(db,'UPDATE buoy_renewals SET period_key=COALESCE(?,period_key),document=?,revision=? WHERE id=?',
   resumedTerms?periodKey({contractStart:source.contractStart,contractEnd:source.renewalDate}):null,JSON.stringify(next),id(),current.id),
  stmt(db,'INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at) VALUES(?,?,?,?,?,?,?,?)',id(),current.id,'outcome',JSON.stringify(current.document),JSON.stringify(next),identity(actor),payload.evidence,now()),
 ]
}
