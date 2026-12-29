import {accountAudit} from '../audit-records'
import {authority,guard,id,insist,now,Problem,requirePerson,stmt,usDay,type Actor} from '../core'
import {NOTICE_UNCONFIRMED,noticeDate,type Account} from '../health'
import {confirmedRenewalTerm,offerSent,renewalOffer,signedRenewalDocument} from '../revenue/model'
import type {RenewalPaperwork} from '../revenue/types'
import type {Renewal} from './index'
import {accountRenewals} from './duplicates'
import {offerBasis} from './offer-match'

export const contractNoticeRisk='Confirmed account notice terms do not match this contract end date.'
export const subscriptionNoticeRisk='Confirmed notice terms do not match this subscription end date.'

export async function renewalPeriods(db:D1Database){
 const result=await db.prepare(`SELECT id,account_id AS accountId,period_key AS periodKey,document,paperwork,revision,json_extract(paperwork,'$.noticeDays.value') AS confirmedNoticeDays,
  json_extract(document,'$.outcome') IS NULL AND ${unansweredSql('buoy_renewals.account_id',"json_extract(buoy_renewals.document,'$.renewalDate')")} AS open FROM buoy_renewals`)
  .all<{id:string;accountId:string;periodKey:string;document:string;paperwork:string|null;revision:string;confirmedNoticeDays:number|null;open:number}>()
 return result.results
}
export type RenewalPeriod=Awaited<ReturnType<typeof renewalPeriods>>[number]

export function renewalNoticeDeadline(renewalDate:string,account:Pick<Account,'renewalDate'|'noticeDays'>,confirmedNoticeDays:number|null|undefined){
 if(confirmedNoticeDays!=null)return noticeDate({renewalDate,noticeDays:confirmedNoticeDays})
 return account.renewalDate===renewalDate?noticeDate(account):null
}

export function noticeRisks(prior:string[]|undefined,deadline:string|null,account:Account,mismatch:string){
 if(prior)return deadline===null?prior:prior.filter(reason=>reason!==NOTICE_UNCONFIRMED)
 return deadline===null?[account.noticeDays===null?NOTICE_UNCONFIRMED:mismatch]:[]
}

/** No answer recorded from the account page. It names no renewal, so its date says which one it answers. */
const unansweredSql=(accountId:string,renewalDate:string)=>`NOT EXISTS(SELECT 1 FROM buoy_decisions d JOIN buoy_proposals p ON p.id=d.proposal_id
 WHERE d.account_id=${accountId} AND d.renewal_date IN (${renewalDate}) AND d.outcome<>'deferred' AND json_extract(p.payload,'$.renewalId') IS NULL)`
export const UNANSWERED=unansweredSql('?','?')

type AccountTerm=Pick<Account,'id'|'renewalDate'>
type Decision={accountId?:unknown;renewalId?:unknown;renewalDate?:unknown;outcome?:unknown}
export const isAccountFinal=(d:Decision)=>!d.renewalId&&d.outcome!=='deferred'

/** The same answers in the account snapshot. A later deferral does not replace a final answer. */
export function accountFinals<T extends Decision>(decisions:T[],account:AccountTerm){
 return decisions.filter(d=>d.accountId===account.id&&d.renewalDate===account.renewalDate&&isAccountFinal(d))
}

/** A new revision need not be a new term. Check both when preparing and when
 * approving, including drafts left by an older Worker on the current revision. */
export async function accountDecisionGuards(db:D1Database,account:AccountTerm,kind:string,payload:Record<string,string>){
 if(kind!=='renewal'||!isAccountFinal(payload))return []
 const term=[account.id,account.renewalDate]
 insist(await stmt(db,`SELECT ${UNANSWERED} AS open`,...term).first<number>('open'),
  `A final decision is already recorded for ${usDay(account.renewalDate)}. See Renewal decisions on this account.`,409)
 return [guard(db,UNANSWERED,...term)]
}

/** What the next offer follows. This view must never replace the stored
 * decision when saving paperwork. The final linked approval owns that move. */
export async function offerSource(db:D1Database,id:string,renewal:Renewal){
 if(renewal.sourceKind)return renewal
 const {reasons,waiting,correction}=await accountRenewals(db,renewal.accountId)
 const reason=reasons.get(id)
 if(reason)throw new Problem(409,reason)
 insist(renewal.outcome!=='deferred'||waiting.has(id),'Check which recorded terms this deferral belongs to before making an offer.',409)
 return {...renewal,...correction(id,renewal)}
}

// A correction cannot reopen an answer on either the old or the current date.
const offerUnanswered=unansweredSql('?','?,?')
export async function checkOffer(db:D1Database,recorded:Renewal,current:Renewal){
 const answer=[recorded.accountId,recorded.renewalDate,current.renewalDate]
 insist((!recorded.outcome||recorded.outcome==='deferred')&&(await stmt(db,`SELECT ${offerUnanswered} AS open`,...answer).first<{open:number}>())!.open,
  'The customer’s answer is already recorded. Decide the offer on the next renewal.',409)
 return guard(db,offerUnanswered,...answer)
}

export async function saveRenewalPaperwork(db:D1Database,actor:Actor,recordId:string,input:Record<string,unknown>,reviewedAccount?:string){
 requirePerson(actor)
 const sent=input.item==='offerSent',item=sent?'offer':input.item
 insist(item==='noticeDays'||item==='autoRenew'||item==='priceUplift'||item==='terminationRights'||item==='signature'||item==='offer','Choose a supported renewal paperwork item.')
 const allowed=item==='signature'?['revision','item','value']:['revision','item','value','reference']
 insist(Object.keys(input).every(key=>allowed.includes(key)),'Unsupported renewal paperwork property.')
 const row=await stmt(db,`SELECT r.account_id AS accountId,r.revision,r.document,r.paperwork,a.revision AS accountRevision
  FROM buoy_renewals r JOIN buoy_accounts a ON a.id=r.account_id WHERE r.id=?`,recordId)
  .first<{accountId:string;revision:string;accountRevision:string;document:string;paperwork:string|null}>()
 insist(row,'Renewal not found.',404)
 insist(row.revision===input.revision,'Renewal changed. Reload before saving paperwork.',409)

 const renewal=JSON.parse(row.document) as Renewal
 // The company decides what to propose before the customer answers. A decision
 // prepared from the account page names no renewal and leaves its outcome empty.
 const source=item==='offer'?await offerSource(db,recordId,renewal):renewal
 const offerChecks=item==='offer'?[await checkOffer(db,renewal,source),
  guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)',row.accountId,reviewedAccount??row.accountRevision)]:[]

 const confirmedAt=now(),confirmedBy=`person:${actor.id}`
 const confirmation={confirmedAt,confirmedBy,confirmedByName:actor.displayName}
 const prior:RenewalPaperwork=row.paperwork?JSON.parse(row.paperwork):{}
 const patch=item==='signature'
  ?{signature:{...confirmation,...signedRenewalDocument(input.value,confirmedAt.slice(0,10))}}
  :sent?offerSent(prior.offer,input.value,input.reference,confirmation)
  :item==='offer'?{offer:{...confirmation,...renewalOffer(input.value,input.reference,source.currency,await offerBasis(db,source))}}
  :confirmedRenewalTerm(item,input.value,input.reference,confirmation)
 const next={...prior,...patch}
 if(item==='noticeDays'&&next.noticeDays){
  renewal.noticeDeadline=noticeDate({renewalDate:renewal.renewalDate,noticeDays:next.noticeDays.value})
  const sourceRisk=renewal.sourceKind==='stripe-test'?subscriptionNoticeRisk:contractNoticeRisk
  renewal.riskReasons=renewal.riskReasons.filter(reason=>reason!==sourceRisk&&reason!==NOTICE_UNCONFIRMED)
 }

 await db.batch([authority(db,actor,true),
  guard(db,'EXISTS(SELECT 1 FROM buoy_renewals WHERE id=? AND revision=?)',recordId,row.revision),
  ...offerChecks,
  stmt(db,'UPDATE buoy_renewals SET paperwork=?,document=?,revision=? WHERE id=?',JSON.stringify(next),JSON.stringify(renewal),id(),recordId),
  stmt(db,'INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at) VALUES(?,?,?,?,?,?,?,?)',
   id(),recordId,'paperwork:'+item,JSON.stringify(prior[item]??null),JSON.stringify(next[item]),confirmedBy,sent?'Offer sent to the customer':item==='offer'?'Decision on the next term':'Manual renewal paperwork',confirmedAt),
  stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',id(),row.accountId),
  ...accountAudit(db,actor,row.accountId,sent?'renewal.offer-sent':item==='offer'?'renewal.offer-decided':'renewal.paperwork-confirmed'),stmt(db,'DELETE FROM buoy_assertions')])
 return {id:recordId}
}
