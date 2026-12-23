import {accountAudit} from '../audit-records'
import {guard,insist,stmt,type Actor} from '../core'
import {spokenAmount} from '../currencies'
import type {Account} from '../health'
import {changeWords,describeTerms,recordedTerms,termChange} from '../revenue/change'
import {annualTotals,confirmedContract,offerWorth,signedTerm,termMonths,termWorth} from '../revenue/model'
import type {ConfirmedContract,RenewalPaperwork} from '../revenue/types'
import {contractWrites} from '../revenue/write'
import type {Renewal} from './index'

type Payload=Record<string,string>
/** The terms the customer agreed to with their answer, when the prepared outcome carries them. */
export const nextTerms=(payload:Payload):ConfirmedContract|null=>payload.nextContract?JSON.parse(payload.nextContract):null

/** Terms that belong to a renewal follow the renewed ones. Corrections stay with the terms' own record. */
export async function preparedTerms(db:D1Database,accountId:string,renewal:Renewal,outcome:string,value:unknown){
 insist(outcome.startsWith('renewed'),'Only a renewed outcome brings next terms.')
 const contract=confirmedContract(value)
 insist(contract.currency===renewal.currency,`The next terms must stay in ${renewal.currency}, the currency of this renewal. Record a change of currency as terms of its own.`)
 insist(contract.contractStart>renewal.contractStart&&contract.contractEnd>renewal.renewalDate,`The next terms must start after ${renewal.contractStart} and end after ${renewal.renewalDate}, the first and last day of the terms they renew.`)
 const change=termChange(await recordedTerms(db,accountId),contract)
 insist(change.counts||change.unchanged,'Other recorded terms, confirmed later, cover the same days. Correct those first.')
 insist(change.replaced.every(old=>old.contractStart>renewal.contractStart),'These terms cover mostly the same days as the ones they renew, so they would correct them. Check their first day.')
 await contractWrites(db,null,accountId,contract)
 return contract
}

/** The terms and the renewal date, written in the approval's own batch, under its authority, revision and audit. */
export async function nextTermsWrites(db:D1Database,actor:Actor,account:Account,contract:ConfirmedContract){
 insist(actor.door||['owner','admin'].includes(actor.role),'This outcome also records the next terms, so an owner or administrator must approve it.',403)
 const {unchanged}=termChange(await recordedTerms(db,account.id),contract)
 return [
  ...(unchanged?[]:[...(await contractWrites(db,actor,account.id,contract)).writes,...accountAudit(db,actor,account.id,'revenue.contract-confirmed')]),
  guard(db,"EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND json_extract(document,'$.renewalDate')=?)",account.id,account.renewalDate),
  stmt(db,"UPDATE buoy_accounts SET document=json_set(document,'$.renewalDate',?,'$.renewalEvidence',?) WHERE id=?",contract.contractEnd,contract.source.reference,account.id),
  ...accountAudit(db,actor,account.id,'account.updated'),
 ]
}

const months=(count:number)=>count+(count===1?' month':' months')
const ANSWERS:Record<string,string>={renewed:'renewed','renewed-with-expansion':'renewed for more','renewed-with-contraction':'renewed for less',churned:'left',deferred:'deferred the decision'}

/** How the customer's answer compares with what the company had decided to offer. */
function offerWords(renewal:Renewal,paperwork:RenewalPaperwork,outcome:string,after:number,contract:ConfirmedContract|null){
 const offer=paperwork.offer
 if(outcome==='deferred')return []
 if(!offer)return outcome==='churned'?[]:['No offer was saved for this renewal, so there is nothing to compare the price with.']
 const saved=`${offer.confirmedByName} saved on ${offer.confirmedAt.slice(0,10)}`
 if(offer.decision==='do-not-offer')return outcome==='churned'?[`${saved} not to offer another term.`]:[`Not what was decided: ${saved} not to offer another term.`]
 const worth=offerWorth(offer)!,terms=`${spokenAmount(worth.termMinor,offer.currency)} for ${months(offer.months)}, a yearly rate of ${spokenAmount(worth.arrMinor,offer.currency)}`
 if(outcome==='churned')return [`The customer did not take the offer ${saved}: ${terms}.`]
 // A price for the whole term has a rounded yearly rate, so the term's own worth settles it.
 const price=offer.currency===renewal.currency&&(worth.arrMinor===after||offer.frequency==='term'&&termWorth(after,offer.months)===worth.termMinor)
 if(!contract)return [price?`The yearly rate is that of the offer ${saved}: ${terms}.`:`Not the offer ${saved}: ${terms}.`]
 const length=termMonths(contract.contractStart,contract.contractEnd)===offer.months
 return [price&&length?`Exactly the offer ${saved}: ${terms}.`:`Not the offer ${saved}: ${terms}. ${price?'The price':length?'The length':'Neither price nor length'} is the same.`]
}

/** Everything one yes to a prepared outcome does, as sentences. Null when the draft is outdated and can no longer be approved. */
export async function outcomeWords(db:D1Database,account:Account&{revision:string},proposal:{accountRevision:string;payload:Payload}):Promise<string[]|null>{
 const {payload}=proposal,answer=ANSWERS[payload.outcome]??payload.outcome
 if(proposal.accountRevision!==account.revision)return null
 const last=['Reason: '+payload.reason,'Evidence: '+payload.evidence,'A recorded outcome cannot be undone.']
 if(!payload.renewalId)return [`Records that ${account.name} ${answer}. No renewal is named, so renewal reports do not count it.`,...last]
 const row=await stmt(db,'SELECT document,paperwork,revision FROM buoy_renewals WHERE id=? AND account_id=?',payload.renewalId,account.id).first<{document:string;paperwork:string|null;revision:string}>()
 if(!row||row.revision!==payload.renewalRevision)return null
 const renewal=JSON.parse(row.document) as Renewal,paperwork=JSON.parse(row.paperwork??'{}') as RenewalPaperwork,contract=nextTerms(payload)
 if(renewal.outcome)return null
 const {currency,expectedArrMinor:before}=renewal,after=Number(payload.resultArrMinor),{termMonths:length,termMinor}=signedTerm(renewal)
 const ending=length===null?`a yearly rate of ${spokenAmount(before,currency)}`:`${spokenAmount(termMinor!,currency)} for ${months(length)}, a yearly rate of ${spokenAmount(before,currency)}`
 const words=[`Records that ${account.name} ${answer}. The terms in question run ${renewal.contractStart} through ${renewal.renewalDate}: ${ending}.`]
 if(contract){
  const change=termChange(await recordedTerms(db,account.id),contract)
  words.push(...(change.unchanged?['The next terms are already recorded: '+describeTerms(contract)]:['Records the next terms: '+describeTerms(contract),`Their source: ${contract.source.reference}, confirmed ${contract.source.confirmedOn}`,...changeWords(change)]),
   `Moves the renewal date of the account from ${account.renewalDate} to ${contract.contractEnd}. The notice period stays ${account.noticeDays===null?'not confirmed':account.noticeDays+(account.noticeDays===1?' day':' days')}.`)
  // The note names the source of the date, so it moves with the date. Whoever kept more in it must see that first.
  if(account.renewalEvidence!==contract.source.reference)words.push(`Replaces the renewal evidence on the account, now “${account.renewalEvidence}”, with the source above. Keep anything else it says in a note.`)
 }else if(payload.outcome==='churned')words.push(`Loses a yearly rate of ${spokenAmount(before,currency)}.`)
 else words.push((after===before?`The yearly rate stays ${spokenAmount(after,currency)}.`:`The yearly rate goes from ${spokenAmount(before,currency)} to ${spokenAmount(after,currency)}${length===null?'':`, which is ${spokenAmount(signedTerm({...renewal,expectedArrMinor:after}).termMinor!,currency)} for another ${months(length)}`}.`)+
  (payload.outcome==='deferred'?'':' This records the answer only, not the next terms or the new renewal date.'))
 return [...words,...offerWords(renewal,paperwork,payload.outcome,after,contract),...last]
}
export const resultingArr=(contract:ConfirmedContract)=>annualTotals(contract).arrMinor
