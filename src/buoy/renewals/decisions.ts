import {guard,Problem,stmt,usDay} from '../core'
import type {Account} from '../health'
import {disputed,nativeTermsSql,resolveRenewals,type NativeTerms} from './duplicates'
import type {Renewal} from './index'

type AccountTerm=Pick<Account,'id'|'renewalDate'>
type Day={accountId:string;renewalDate:string}
const dayKey=(accountId:string,renewalDate:string)=>JSON.stringify([accountId,renewalDate])
type Named=Day&{id:string;outcome:string|null;uncertain:number|null|boolean}
export type DecisionImage={terms:NativeTerms;named:Named[];answers:(Day&{outcome:string;recordedAt:string})[]}
export type DecisionConflict=Day&{renewalId:string|null}

// A date can identify a renewal only if we also look at the ones still open.
// Keep the original, unpriced account answers separate from the named record.
export const decisionSql=(scoped=false)=>`SELECT json_object(
 'terms',json((${nativeTermsSql(scoped)})),
 'named',json((SELECT json_group_array(json_object('id',r.id,'accountId',r.account_id,
  'renewalDate',json_extract(r.document,'$.renewalDate'),'outcome',json_extract(r.document,'$.outcome'),
  'uncertain',json_extract(r.document,'$.apart')='question' OR json_array_length(r.document,'$.questions')>0))
  FROM (SELECT id,account_id,document FROM buoy_renewals WHERE ${scoped?'account_id IN (SELECT value FROM json_each(?1)) AND ':''}
   COALESCE(json_extract(document,'$.apart'),'') NOT IN ('same','rolled-over') ORDER BY id) r)),
 'answers',json((SELECT json_group_array(json_object('accountId',account_id,'renewalDate',renewal_date,'outcome',outcome,'recordedAt',recorded_at)) FROM (
  SELECT d.account_id,d.renewal_date,d.outcome,d.recorded_at FROM buoy_decisions d JOIN buoy_proposals p ON p.id=d.proposal_id
  WHERE ${scoped?'d.account_id IN (SELECT value FROM json_each(?1)) AND ':''}d.outcome<>'deferred' AND json_extract(p.payload,'$.renewalId') IS NULL ORDER BY d.id))))`

/** renewalId identifies the only eligible record on this date, if any.
 * Even a matching account answer retains its own unlinked receipt. */
export type DecisionTerm=Day&{renewalId:string|null;namedOutcome:string|null;accountOutcomes:string[];ambiguous:boolean}
/** Include closed siblings. One still open does not mean one agreement. */
export function byDecisionDate(named:Named[],answers:DecisionImage['answers']=[]){
 const days=new Map<string,DecisionTerm>()
 const day=(accountId:string,renewalDate:string)=>{
  const key=dayKey(accountId,renewalDate)
  if(!days.has(key))days.set(key,{accountId,renewalDate,renewalId:null,namedOutcome:null,accountOutcomes:[],ambiguous:false})
  return days.get(key)!
 }
 for(const row of named){
  const term=day(row.accountId,row.renewalDate)
  term.ambiguous||=!!row.uncertain||!!term.renewalId
  term.renewalId=term.ambiguous?null:row.id
  term.namedOutcome=term.ambiguous||row.outcome==='deferred'?null:row.outcome
 }
 for(const row of answers)day(row.accountId,row.renewalDate).accountOutcomes.push(row.outcome)
 return [...days.values()]
}

/** Resolve the whole permitted book before filtering by due date, approval
 * time or message. A named receipt's account date can be for another term. */
export function decisionBook(image:DecisionImage,asOf?:string){
 const book=resolveRenewals(image.terms),{reasons,waiting}=book
 const answers=asOf?image.answers.filter(a=>a.recordedAt<=asOf):image.answers
 // A deferral keeps the old paper in history while the next answer is
 // about the corrected terms. A final answer keeps its own end date.
 const terms=byDecisionDate(image.named.filter(r=>!reasons.has(r.id)).map(row=>({
  ...row,renewalDate:waiting.get(row.id)?.standing.contract.contractEnd??row.renewalDate,
 })),answers)
 const conflicts:DecisionConflict[]=terms.filter(conflicting).map(({accountId,renewalDate,renewalId})=>({accountId,renewalDate,renewalId}))
 // Competing final answers to corrected papers are also evidence only.
 for(const r of image.named)if(reasons.get(r.id)===disputed&&r.outcome&&r.outcome!=='deferred')
  conflicts.push({accountId:r.accountId,renewalDate:r.renewalDate,renewalId:r.id})
 const dates=new Set(conflicts.map(t=>dayKey(t.accountId,t.renewalDate)))
 const disputedIds=new Set(conflicts.flatMap(t=>t.renewalId??[]))
 const contested=({accountId,renewalId,renewalDate,outcome}:DecisionConflict&{outcome:string})=>
  outcome!=='deferred'&&(renewalId?disputedIds.has(renewalId):dates.has(dayKey(accountId,renewalDate)))
 const details=(id:string,r:Renewal)=>({...book.details(id,r),...(disputedIds.has(id)?{decisionConflict:true}:{})})
 return {...book,terms,conflicts,disputedIds,contested,details,answers,named:image.named}
}

export const termFor=(terms:DecisionTerm[],account:AccountTerm)=>terms.find(t=>t.accountId===account.id&&t.renewalDate===account.renewalDate)
export const decided=(term?:DecisionTerm)=>!!(term?.accountOutcomes.length||term?.namedOutcome)
// Expansion and contraction both confirm a renewal. Only the named
// approval can state the rate and count it in the decisions report.
export const agrees=(term:DecisionTerm|undefined,outcome:string)=>outcome==='deferred'||!term||
 term.accountOutcomes.every(answer=>answer===(outcome.startsWith('renewed')?'renewed':outcome))
export const conflicting=(term:DecisionTerm)=>term.accountOutcomes.length>0&&!agrees(term,term.namedOutcome??term.accountOutcomes[0])

export function decisionBlocked(terms:DecisionTerm[],account:AccountTerm,payload:Record<string,string>){
 if(payload.outcome==='deferred')return
 const term=payload.renewalId?terms.find(t=>t.accountId===account.id&&t.renewalId===payload.renewalId):termFor(terms,account)
 if(!term)return
 // A named confirmation can supply a missing rate. A new account-only
 // final answer would just add a second receipt for the same decision.
 if(payload.renewalId?agrees(term,payload.outcome):!decided(term))return
 return `A final decision is already recorded for ${usDay(term.renewalDate)}. See Renewal decisions on this account.`
}

/** Read and fence the same image. An answer without a name can hold
 * an offer or a correction only when the date identifies one agreement. */
export async function decisionSnapshot(db:D1Database,accounts?:string|string[],asOf?:string){
 const params=accounts?[JSON.stringify(Array.isArray(accounts)?accounts:[accounts])]:[],sql=decisionSql(!!accounts)
 const raw=await stmt(db,sql+' AS image',...params).first<string>('image')
 const book=decisionBook(JSON.parse(raw!),asOf)
 const closed=new Set(book.terms.filter(t=>!t.ambiguous&&t.accountOutcomes.length).map(t=>dayKey(t.accountId,t.renewalDate)))
 return {...book,answered:({accountId,renewalDate}:Day)=>closed.has(dayKey(accountId,renewalDate)),
  fence:()=>guard(db,'('+sql+')=?',...params,raw)}
}

/** Check at preparation and again before any approval writes. A draft
 * left by an older Worker can still have both current revisions. */
export async function decisionGuards(db:D1Database,account:AccountTerm,kind:string,payload:Record<string,string>){
 if(kind!=='renewal'||payload.outcome==='deferred')return []
 const {terms,fence}=await decisionSnapshot(db,account.id)
 const blocked=decisionBlocked(terms,account,payload)
 if(blocked)throw new Problem(409,blocked)
 return [fence()]
}
