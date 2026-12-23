import {accountAudit,identity} from '../audit-records'
import {financials} from '../billing/model'
import type {BillingSubscription} from '../billing/types'
import {authority,guard,id,insist,now,requirePerson,stmt,text,type Actor} from '../core'
import {accountAuthority} from '../door/authority'
import {commitPrivateTasks,type ApprovalBatch} from '../private-task'
import {recordedTerms} from '../revenue/change'
import {standingTerms} from '../revenue/terms'
import {ANSWERS,agreementLinks,questionOf,questionWords,type Answer,type Answered,type Billed} from './agreements'
import type {Renewal} from './index'

export const AGREEMENT_ANSWER='renewal.agreement'

// The last read of each customer's subscriptions, however old, beside every answer given.
const SQL=`SELECT json_object(
 'billing',json((SELECT json_group_array(json_object('accountId',p.account_id,'customerId',json_extract(s.document,'$.customerId'),'observedAt',s.observed_at,'subscriptions',json_extract(s.document,'$.subscriptions')))
  FROM (SELECT * FROM buoy_billing_current ORDER BY account_id) p JOIN buoy_billing_snapshots s ON s.id=p.snapshot_id)),
 'answers',json((SELECT json_group_array(json_object('accountId',account_id,'subscriptionId',subscription_id,'answer',answer,'by',answered_name,'at',answered_at))
  FROM (SELECT * FROM buoy_agreement_answers ORDER BY account_id,subscription_id))))`
type Image={billing:{accountId:string;customerId:string;observedAt:string;subscriptions:BillingSubscription[]}[];answers:(Answered&{accountId:string;subscriptionId:string})[]}

export const billedKey=(customerId:string,{id,periodStart,periodEnd}:Pick<BillingSubscription,'id'|'periodStart'|'periodEnd'>,currency:string)=>JSON.stringify(['stripe-test',customerId,id,periodStart,periodEnd,currency])
function observed({customerId,observedAt,subscriptions}:Image['billing'][number]):Billed[]{
 return subscriptions.filter(({status})=>['active','past_due'].includes(status)).flatMap(subscription=>
  financials({customerId,subscriptions:[subscription],invoices:[],payments:[],refunds:[],creditNotes:[]},observedAt).revenue.map(({currency,arr})=>({
   key:billedKey(customerId,subscription,currency),customerId,subscriptionId:subscription.id,live:true,arrMinor:arr.roundedMinor,currency,
   from:subscription.periodStart.slice(0,10),until:subscription.periodEnd.slice(0,10)})))
}
/** A renewal read from billing earlier, whose period may be over. */
function retained({periodKey,document}:{periodKey:string;document:string}):Billed[]{
 const r=JSON.parse(document) as Renewal
 return r.sourceKind==='stripe-test'?[{key:periodKey,customerId:r.sourceCustomerId!,subscriptionId:r.sourceSubscriptionId!,live:false,arrMinor:r.expectedArrMinor,currency:r.currency,from:r.contractStart,until:r.renewalDate}]:[]
}

/** What billing shows and what was answered, for the rule that says which recorded terms a subscription belongs to. */
export async function agreementBook(db:D1Database){
 const raw=(await stmt(db,'SELECT ('+SQL+') AS snapshot').first<{snapshot:string}>())!.snapshot,image=JSON.parse(raw) as Image
 const live=new Map(image.billing.map(row=>[row.accountId,row])),answers=new Map<string,Map<string,Answered>>()
 for(const {accountId,subscriptionId,...answer} of image.answers)answers.set(accountId,(answers.get(accountId)??new Map<string,Answered>()).set(subscriptionId,answer))
 return {
  billed(accountId:string,renewals:readonly {periodKey:string;document:string}[]){
   const now=live.get(accountId)
   return [...new Map([...renewals.flatMap(retained),...(now?observed(now):[])].map(row=>[row.key,row])).values()]
  },
  answers:(accountId:string):ReadonlyMap<string,Answered>=>answers.get(accountId)??new Map<string,Answered>(),
  unchanged:()=>guard(db,`(${SQL})=?`,raw),
 }
}
export type AgreementBook=Awaited<ReturnType<typeof agreementBook>>

/** One answer about one subscription, kept for good. A later answer takes its place, and nothing else does. */
export async function agreementNote(db:D1Database,accountId:string,input:{subscriptionId?:unknown;answer?:unknown},recorded=false){
 const subscriptionId=text(input.subscriptionId,'Subscription',200),answer=input.answer as Answer
 insist(typeof answer==='string'&&Object.hasOwn(ANSWERS,answer),'Answer contract, stripe or two.')
 const [book,terms,{results}]=await Promise.all([agreementBook(db),recordedTerms(db,accountId),
  stmt(db,'SELECT period_key AS periodKey,document FROM buoy_renewals WHERE account_id=?',accountId).all<{periodKey:string;document:string}>()])
 const prior=book.answers(accountId).get(subscriptionId),billed=book.billed(accountId,results),stake=billed.findLast(row=>row.subscriptionId===subscriptionId)
 // Without its answer the subscription shows the question as it stands now.
 const link=[...agreementLinks(standingTerms(terms),billed,new Map()).values()].findLast(link=>link.billed.subscriptionId===subscriptionId)
 insist(stake&&(link||prior),'No recorded contract and Stripe subscription of this customer share these days, so there is nothing to answer.',409)
 insist(link?.why||prior,'The recorded contract and this Stripe subscription agree and count once already.',409)
 insist(recorded||prior?.answer!==answer,'This is already the answer on record.',409)
 return {subscriptionId,answer,prior,stake,items:[ANSWERS[answer],...(link?.why?[questionWords(questionOf(link))]:[]),...(prior?[`Takes the place of the answer ${prior.by} gave on ${prior.at.slice(0,10)}: ${ANSWERS[prior.answer]}`]:[])]}
}

export async function answerAgreement(db:D1Database,actor:Actor,accountId:string,input:Record<string,unknown>,approvalBatch?:ApprovalBatch){
 if(!actor.door)requirePerson(actor)
 insist(Object.keys(input).every(key=>['revision','subscriptionId','answer','evidence'].includes(key)),'Unsupported agreement answer property.')
 const revision=text(input.revision,'Account revision',200),evidence=text(input.evidence,'What shows it',1000)
 const {subscriptionId,answer,prior}=await agreementNote(db,accountId,input),at=now(),nextRevision=id()
 const name=actor.door?.label??actor.displayName
 await commitPrivateTasks(db,approvalBatch,[
  ...(actor.door?accountAuthority(db,actor,'account.contract',accountId,revision,undefined,AGREEMENT_ANSWER):[authority(db,actor,true)]),
  guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)',accountId,revision),
  stmt(db,`INSERT INTO buoy_agreement_answers(account_id,subscription_id,answer,evidence,answered_by,answered_name,answered_at) VALUES(?,?,?,?,?,?,?)
   ON CONFLICT(account_id,subscription_id) DO UPDATE SET answer=excluded.answer,evidence=excluded.evidence,answered_by=excluded.answered_by,answered_name=excluded.answered_name,answered_at=excluded.answered_at`,
   accountId,subscriptionId,answer,evidence,identity(actor),name,at),
  // The question stood on these renewals, so their history keeps the answer.
  stmt(db,`INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at)
   SELECT lower(hex(randomblob(16))),r.id,'agreement',?,?,?,?,? FROM buoy_renewals r WHERE r.account_id=? AND (json_extract(r.document,'$.sourceSubscriptionId')=?
    OR EXISTS(SELECT 1 FROM json_each(r.document,'$.questions') WHERE json_extract(value,'$.subscriptionId')=?) OR EXISTS(SELECT 1 FROM json_each(r.document,'$.agreement.subscriptions') WHERE json_extract(value,'$.id')=?))`,
   JSON.stringify(prior??null),JSON.stringify({subscriptionId,answer}),identity(actor),evidence,at,accountId,subscriptionId,subscriptionId,subscriptionId),
  stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',nextRevision,accountId),
  ...accountAudit(db,actor,accountId,'renewal.agreement-answered',answer),stmt(db,'DELETE FROM buoy_assertions')])
 return {accountId,revision:nextRevision,subscriptionId,answer,effect:ANSWERS[answer]}
}
