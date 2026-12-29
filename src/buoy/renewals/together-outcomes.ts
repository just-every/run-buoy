import {decisionSnapshot,decisionBlocked,type DecisionTerm} from './decisions'
import {reviewedRenewal} from './deferred'
import {digest} from '../access'
import {stmt,type Actor} from '../core'
import {noticeDate,type Account} from '../health'
import {hierarchyApprovalImage} from '../hierarchy-approval'
import {annualTotals,signedTerm,termMonths,termWorth} from '../revenue/model'
import {approve} from '../work'
import type {Renewal} from './index'
import {nextNotice,nextTerms,outcomeWords} from './next-terms'
import {outcomeName} from './outcome-names'
import {CHANGED,settle,type Said,type Told} from './together-said'

/** A price with the months it is for, or a yearly rate when nobody stated a whole number of months. */
export interface Price {currency:string;arrMinor:number;termMinor:number|null;months:number|null}
export const runningPrice=(renewal:Renewal):Price=>{const {termMonths,termMinor}=signedTerm(renewal);return {currency:renewal.currency,arrMinor:renewal.expectedArrMinor,termMinor,months:termMonths}}

type Stored={id:string;accountId:string;status:string;accountRevision:string;payload:string;preparedBy:string;preparedAt:string;approvedBy:string|null;approvedAt:string|null
 account:string;revision:string;renewal:string;renewalRevision:string;parent:number}
const SELECT=`SELECT p.id,p.account_id AS accountId,p.status,p.account_revision AS accountRevision,p.payload,p.prepared_by AS preparedBy,p.prepared_at AS preparedAt,p.approved_by AS approvedBy,p.approved_at AS approvedAt,
 a.document AS account,a.revision,r.document AS renewal,r.revision AS renewalRevision,EXISTS(SELECT 1 FROM buoy_account_hierarchy h WHERE h.parent_id=a.id) AS parent
 FROM buoy_proposals p JOIN buoy_accounts a ON a.id=p.account_id JOIN buoy_renewals r ON r.id=json_extract(p.payload,'$.renewalId') AND r.account_id=p.account_id`

/** Whether the approval would still take this draft: the customer, the renewal and the companies below it stand as they did. */
async function fresh(db:D1Database,row:Stored,terms?:DecisionTerm[]){
 const payload=JSON.parse(row.payload) as Record<string,string>
 return row.accountRevision===row.revision&&payload.renewalRevision===row.renewalRevision
  &&(!terms||!decisionBlocked(terms,JSON.parse(row.account),payload))
  &&(!row.parent&&!payload.hierarchyProof||(await hierarchyApprovalImage(db,row.accountId)).proof===payload.hierarchyProof)
}

/** Everything one yes would agree to, or null when the draft is outdated. The seal stands for all of it. */
async function outcomeRow(db:D1Database,stored:Stored,terms?:DecisionTerm[]){
 if(!await fresh(db,stored))return null
 const payload=JSON.parse(stored.payload) as Record<string,string>,account=JSON.parse(stored.account) as Account,renewal=reviewedRenewal(JSON.parse(stored.renewal),payload)
 const words=await outcomeWords(db,{...account,revision:stored.revision},{accountRevision:stored.accountRevision,payload},terms)
 if(!words)return null
 const contract=nextTerms(payload),{currency}=renewal,leaves=payload.outcome==='churned',yearly=Number(payload.resultArrMinor)
 const months=contract&&termMonths(contract.contractStart,contract.contractEnd),arrMinor=contract?annualTotals(contract).arrMinor:yearly
 const row={kind:'outcome' as const,proposalId:stored.id,renewalId:payload.renewalId,accountId:account.id,account:account.name,what:outcomeName(payload.outcome),leaves,
  price:leaves?null:{currency,arrMinor,termMinor:months?termWorth(arrMinor,months):null,months} as Price,before:runningPrice(renewal),
  // An answer without next terms states no first day and no length. The page says so instead of repeating the running ones.
  firstDay:contract?.contractStart??null,lastDay:contract?.contractEnd??null,runningTo:renewal.renewalDate,
  noticeDay:contract?noticeDate({renewalDate:contract.contractEnd,noticeDays:nextNotice(payload)??account.noticeDays}):null,runningNoticeDay:renewal.noticeDeadline,
  words,preparedBy:stored.preparedBy,preparedAt:stored.preparedAt,problem:null}
 return {...row,seal:await digest(JSON.stringify([row,stored.revision,stored.renewalRevision]))}
}
export type OutcomeRow=NonNullable<Awaited<ReturnType<typeof outcomeRow>>>

/** Prepared answers that a yes can still record, the first renewal date first, and those that have to be prepared again. */
export async function preparedOutcomes(db:D1Database,start:number,limit:number){
 const {results}=await stmt(db,SELECT+` WHERE p.kind='renewal' AND p.status='prepared'
  AND (json_extract(r.document,'$.outcome') IS NULL OR
   json_extract(r.document,'$.outcome')='deferred' AND json_extract(p.payload,'$.resumedTerms') IS NOT NULL)
  ORDER BY COALESCE(json_extract(json_extract(p.payload,'$.resumedTerms'),'$.renewalDate'),json_extract(r.document,'$.renewalDate')),
   json_extract(a.document,'$.name'),p.id`).all<Stored>()
 const terms=results.length?(await decisionSnapshot(db)).terms:[]
 const stands=await Promise.all(results.map(row=>fresh(db,row,terms)))
 const open=results.filter((_,index)=>stands[index]),from=open.length?Math.min(Math.max(0,Math.floor(start/limit)),Math.floor((open.length-1)/limit))*limit:0
 const rows=(await Promise.all(open.slice(from,from+limit).map(row=>outcomeRow(db,row,terms)))).filter(row=>row!==null)
 return {rows,total:open.length,from,outdated:results.filter((_,index)=>!stands[index]).map(row=>({account:(JSON.parse(row.account) as Account).name,renewalId:String((JSON.parse(row.payload) as Record<string,string>).renewalId)}))}
}

const who=(label:string|null)=>label?.split(':').slice(2).join(':')||'a colleague'
/** One person's yes to one prepared answer, by the same door as the button on its own renewal. */
export async function yesToOutcome(db:D1Database,actor:Actor,{proposalId,seal}:{proposalId:string;seal:string},answered:Set<string>):Promise<Told>{
 const read=()=>stmt(db,SELECT+' WHERE p.id=?',proposalId).first<Stored>()
 const recorded=async():Promise<Said|null>=>{
  const now=await read()
  return now?.status==='approved'?{status:'already',message:`This answer is already recorded, by ${who(now.approvedBy)} on ${now.approvedAt!.slice(0,10)}. Nothing was done twice.`}:null
 }
 const stored=await read()
 if(!stored)return {status:'changed',message:'The answer you read was withdrawn or prepared anew after you opened the page, so nothing was approved. Look for the new one below.'}
 if(stored.status==='approved')return (await recorded())!
 // The first yes changes the customer, so whoever prepared the second one did not know of it.
 if(answered.has(stored.accountId))return {status:'changed',message:'Your yes to another answer of this customer changed the record this one was prepared on, so it was not approved. Have it prepared again.'}
 const row=await outcomeRow(db,stored)
 if(row?.seal!==seal)return {status:'changed',message:row?CHANGED:'The account or this renewal changed after this was prepared, so it was not approved. Have it prepared again.'}
 return settle(async()=>{
  await approve(db,actor,proposalId)
  answered.add(stored.accountId)
  return {status:'done',message:`Recorded: ${row.what}.`}
 },recorded,true)
}
