import {decisionSnapshot,decisionBlocked,type DecisionTerm} from './decisions'
import {reviewedRenewal} from './deferred'
import {duplicateReason} from './duplicates'
import {accountAudit} from '../audit-records'
import {guard,insist,now,stmt,type Actor} from '../core'
import {spokenAmount} from '../currencies'
import {noticeDate,type Account} from '../health'
import {changeWords,describeTerms,recordedTerms,termChange} from '../revenue/change'
import {annualTotals,confirmedContract,signedTerm} from '../revenue/model'
import {standingTerms} from '../revenue/terms'
import type {ConfirmedContract,RenewalPaperwork} from '../revenue/types'
import {contractWrites} from '../revenue/write'
import {confirmedYear} from '../revenue/year'
import type {Renewal} from './index'
import {matchWords,offerMatch,offerTerms,offeredPrice} from './offer-match'
import {outcomeName} from './outcome-names'

type Payload=Record<string,string>
/** The terms the customer agreed to with their answer, when the prepared outcome carries them. */
export const nextTerms=(payload:Payload):ConfirmedContract|null=>payload.nextContract?JSON.parse(payload.nextContract):null

/** The notice period the next terms state, when the answer brings one. Left out, the account keeps its own. */
export const nextNotice=(payload:Payload)=>payload.noticeDays===undefined?undefined:Number(payload.noticeDays)
export function preparedNotice(value:unknown,contract:ConfirmedContract|null):{noticeDays?:string}{
 if(value===undefined)return {}
 insist(contract,'A notice period comes with the next terms that state it. Send nextContract too.')
 insist(typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=3650,'Notice period must be a whole number of days from 0 to 3650.')
 return {noticeDays:String(value)}
}

/** Terms that belong to a renewal follow the renewed ones. Corrections stay with the terms' own record. */
export async function preparedTerms(db:D1Database,accountId:string,renewal:Renewal,outcome:string,value:unknown,datesConfirmed?:unknown){
 insist(outcome.startsWith('renewed'),'Only a renewed outcome brings next terms.')
 const contract=confirmedContract(value)
 insist(contract.corrects===undefined,'Next terms follow the renewed ones and correct none. Record a correction as terms of its own.')
 insist(contract.currency===renewal.currency,`The next terms must stay in ${renewal.currency}, the currency of this renewal. Record a change of currency as terms of its own.`)
 insist(contract.contractStart>renewal.contractStart&&contract.contractEnd>renewal.renewalDate,`The next terms must start after ${renewal.contractStart} and end after ${renewal.renewalDate}, the first and last day of the terms they renew.`)
 const versions=await recordedTerms(db,accountId),change=termChange(versions,contract)
 // The renewed terms can come from billing alone. That the next ones name the same paper is no sign of a wrong year.
 const account=await stmt(db,"SELECT json_extract(document,'$.renewalDate') AS renewalDate FROM buoy_accounts WHERE id=?",accountId).first<{renewalDate:string}>()
 const followed=[{contractStart:renewal.contractStart,contractEnd:renewal.renewalDate},...standingTerms(versions).map(({contract:{contractStart,contractEnd}})=>({contractStart,contractEnd}))]
 const yearConfirmed=confirmedYear(datesConfirmed,followed,account!.renewalDate,contract,now().slice(0,10))
 insist(change.counts||change.unchanged,'Other recorded terms, confirmed later, cover the same days. Correct those first.')
 insist(change.replaced.every(old=>old.contractStart>renewal.contractStart),'These terms cover mostly the same days as the ones they renew, so they would correct them. Check their first day.')
 await contractWrites(db,null,accountId,contract)
 return {contract,yearConfirmed}
}

/** The terms and the renewal date, written in the approval's own batch, under its authority, revision and audit. */
export async function nextTermsWrites(db:D1Database,actor:Actor,account:Account,contract:ConfirmedContract,noticeDays?:number){
 insist(actor.door||['owner','admin'].includes(actor.role),'This outcome also records the next terms, so an owner or administrator must approve it.',403)
 const {unchanged}=termChange(await recordedTerms(db,account.id),contract)
 return [
  ...(unchanged?[]:[...(await contractWrites(db,actor,account.id,contract)).writes,...accountAudit(db,actor,account.id,'revenue.contract-confirmed')]),
  guard(db,"EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND json_extract(document,'$.renewalDate')=?)",account.id,account.renewalDate),
  stmt(db,"UPDATE buoy_accounts SET document=json_set(document,'$.renewalDate',?,'$.renewalEvidence',?,'$.noticeDays',json(?)) WHERE id=?",contract.contractEnd,contract.source.reference,JSON.stringify(noticeDays??account.noticeDays),account.id),
  ...accountAudit(db,actor,account.id,'account.updated'),
 ]
}

const months=(count:number)=>count+(count===1?' month':' months')
const notice=(days:number|null)=>days===null?'not confirmed':days+(days===1?' day':' days')
const noticeWords=(end:string,now:number|null,next=now)=>(next===now?`The notice period stays ${notice(now)}.`:`The notice period goes from ${notice(now)} to ${notice(next)}.`)+
 (next===null?'':` The last day to give notice is then ${noticeDate({renewalDate:end,noticeDays:next})}.`)
const ANSWERS:Record<string,string>={churned:'left',deferred:'deferred the decision'}
const answerOf=({outcome}:Payload)=>ANSWERS[outcome]??outcomeName(outcome)

/** What an owner or administrator is asked to approve, short enough for a subject line. The reason and the evidence stay in Buoy. */
export function approvalNotice(name:string,renewal:Renewal|null,payload:Payload){
 if(renewal)renewal=reviewedRenewal(renewal,payload)
 const answer=answerOf(payload),contract=nextTerms(payload)
 const yearly=(amount:number)=>spokenAmount(amount,renewal!.currency)+' a year'
 const before=renewal&&yearly(renewal.expectedArrMinor),after=renewal&&yearly(Number(payload.resultArrMinor))
 const amount=!renewal?'':payload.outcome==='churned'?`, ${before} lost`:after===before?`, ${after}`:`, ${after} instead of ${before}`
 return {title:`Approve: ${name.replace(/\s+/g,' ')} ${answer}${amount}`,
  body:[renewal?`This is for the terms that end on ${renewal.renewalDate}.`:'No renewal is named, so no amount is recorded.',
   ...(contract?[`Next terms: ${describeTerms(contract)}.`]:[]),...(payload.yearConfirmed?[payload.yearConfirmed]:[]),
   'It is recorded only when an owner or administrator approves it.'].join(' ')}
}

/** How the customer's answer compares with what the company had decided to offer. */
function offerWords(renewal:Renewal,paperwork:RenewalPaperwork,outcome:string,after:number,contract:ConfirmedContract|null,wrote:string|null){
 const offer=paperwork.offer
 if(outcome==='deferred')return []
 if(!offer)return outcome==='churned'?[]:['No offer was saved for this renewal, so there is nothing to compare the price with.']
 const saved=`${offer.confirmedByName} saved on ${offer.confirmedAt.slice(0,10)}`
 if(offer.decision==='do-not-offer')return outcome==='churned'?[`${saved} not to offer another term.`]:[`Not what was decided: ${saved} not to offer another term.`]
 const terms=offerTerms(offer)
 if(outcome==='churned')return [offer.sent?`The customer did not take the offer ${saved}: ${terms}. It was sent on ${offer.sent.sentOn}.`
  :wrote&&wrote>=offer.confirmedAt?`Nobody recorded that the offer ${saved} was sent: ${terms}. Buoy wrote to the customer about this renewal on ${wrote.slice(0,10)}, after it was saved.`
  :`Nothing shows that the customer ever got the offer ${saved}: ${terms}.`]
 if(!contract)return [offeredPrice(offer,renewal,after)?`The yearly rate is that of the offer ${saved}: ${terms}.`:`Not the offer ${saved}: ${terms}.`]
 return [matchWords(saved,offer,offerMatch(offer,renewal,contract,after))]
}

/** Everything one yes to a prepared outcome does, as sentences. Null when the draft is outdated and can no longer be approved. */
export async function outcomeWords(db:D1Database,account:Account&{revision:string},proposal:{accountRevision:string;payload:Payload},terms?:DecisionTerm[]):Promise<string[]|null>{
 const {payload}=proposal,answer=answerOf(payload)
 if(proposal.accountRevision!==account.revision)return null
 if(decisionBlocked(terms??(await decisionSnapshot(db,account.id)).terms,account,payload))return null
 const last=['Reason: '+payload.reason,'Evidence: '+payload.evidence,'A recorded outcome cannot be undone.']
 if(!payload.renewalId)return [`Records that ${account.name} ${answer}. No renewal is named, so renewal reports do not count it.`,...last]
 const row=await stmt(db,'SELECT document,paperwork,revision FROM buoy_renewals WHERE id=? AND account_id=?',payload.renewalId,account.id).first<{document:string;paperwork:string|null;revision:string}>()
 if(!row||row.revision!==payload.renewalRevision)return null
 const renewal=reviewedRenewal(JSON.parse(row.document),payload),paperwork=JSON.parse(row.paperwork??'{}') as RenewalPaperwork,contract=nextTerms(payload)
 if(renewal.outcome||await duplicateReason(db,account.id,payload.renewalId))return null
 const {currency,expectedArrMinor:before}=renewal,after=Number(payload.resultArrMinor),{termMonths:length,termMinor}=signedTerm(renewal)
 const ending=length===null?`a yearly rate of ${spokenAmount(before,currency)}`:`${spokenAmount(termMinor!,currency)} for ${months(length)}, a yearly rate of ${spokenAmount(before,currency)}`
 const words=[`Records that ${account.name} ${answer}. The terms in question run ${renewal.contractStart} through ${renewal.renewalDate}: ${ending}.`]
 if(payload.resumedTerms)words.push('This is the final answer after a deferral. The earlier decision to wait stays in the history.')
 if(contract){
  const change=termChange(await recordedTerms(db,account.id),contract)
  words.push(...(change.unchanged?['The next terms are already recorded: '+describeTerms(contract)]:['Records the next terms: '+describeTerms(contract),`Their source: ${contract.source.reference}, confirmed ${contract.source.confirmedOn}`,...changeWords(change)]),...(payload.yearConfirmed?[payload.yearConfirmed]:[]),
   `Moves the renewal date of the account from ${account.renewalDate} to ${contract.contractEnd}. ${noticeWords(contract.contractEnd,account.noticeDays,nextNotice(payload))}`)
  // The note names the source of the date, so it moves with the date. Whoever kept more in it must see that first.
  if(account.renewalEvidence!==contract.source.reference)words.push(`Replaces the renewal evidence on the account, now “${account.renewalEvidence}”, with “${contract.source.reference}”. Keep anything else it says in a note.`)
 }else if(payload.outcome==='churned')words.push(`Loses a yearly rate of ${spokenAmount(before,currency)}.`)
 else words.push((after===before?`The yearly rate stays ${spokenAmount(after,currency)}.`:`The yearly rate goes from ${spokenAmount(before,currency)} to ${spokenAmount(after,currency)}${length===null?'':`, which is ${spokenAmount(signedTerm({...renewal,expectedArrMinor:after}).termMinor!,currency)} for another ${months(length)}`}.`)+
  (payload.outcome==='deferred'?'':' This records the answer only, not the next terms or the new renewal date.'))
 const wrote=await stmt(db,"SELECT max(requested_at) AS at FROM buoy_outreach WHERE ? IN (renewal_id,joined_id) AND status='accepted'",payload.renewalId).first<string>('at')
 return [...words,...offerWords(renewal,paperwork,payload.outcome,after,contract,wrote),...last]
}
export const resultingArr=(contract:ConfirmedContract)=>annualTotals(contract).arrMinor
