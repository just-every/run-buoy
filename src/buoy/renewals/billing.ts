import {guard,id,now,stmt} from '../core'
import {financials} from '../billing/model'
import type {BillingDocument,BillingSubscription} from '../billing/types'
import type {Account} from '../health'
import {billedKey,type AgreementBook} from './agreement-answers'
import {endsTogether,questionOf,type Link,type Pairing} from './agreements'
import {NOT_JUDGED} from './judged'
import {noticeRisks,renewalNoticeDeadline,renewalPeriods,subscriptionNoticeRisk,type RenewalPeriod} from './paperwork'
import {periodKey,stored,type Stored} from './replaced'

// One image includes both immutable observations and live source authority.
// No stale, disconnected or failed source creates or reconciles an opportunity.
const IMAGE=`SELECT json_group_array(json_object('accountId',a.id,'account',a.document,'ownerId',o.owner_id,'snapshotId',s.id,'reference',s.source_reference,'observedAt',s.observed_at,'document',s.document)) FROM buoy_billing_current p JOIN buoy_billing_snapshots s ON s.id=p.snapshot_id JOIN buoy_accounts a ON a.id=p.account_id JOIN buoy_connections c ON c.id=s.connection_id JOIN buoy_connection_credentials k ON k.connection_id=c.id JOIN buoy_billing_settings b ON b.connection_id=c.id LEFT JOIN buoy_account_owners o ON o.account_id=a.id WHERE c.disconnected_at IS NULL AND b.last_error IS NULL AND julianday(?) - julianday(substr(s.observed_at,1,10)) BETWEEN 0 AND b.stale_days`
type Source={accountId:string;account:string;ownerId:string|null;snapshotId:string;reference:string;observedAt:string;document:string}
export function subscriptionArr(document:BillingDocument,subscription:BillingSubscription,currency:string,observedAt:string){
 if(!subscription.lines.some(line=>line.currency===currency))return null
 return financials({...document,subscriptions:[subscription]},observedAt).revenue.find(r=>r.currency===currency)!.arr.roundedMinor
}
/** Which recorded terms each billing period belongs to, by account and period. */
export type Links=ReadonlyMap<string,ReadonlyMap<string,Link>>
type Row={prior?:RenewalPeriod;accountId:string;key:string;next:Stored;reference:string;field:'source'|'billing-reconciliation'|'agreement'}

/** Whether a renewal read from billing counts beside the recorded contract, and what is asked about it. */
function pairing(row:Row,rows:readonly Row[],periods:readonly RenewalPeriod[],book:AgreementBook,links:Links):Pairing{
 const {accountId,key,next}=row,link=links.get(accountId)?.get(key),answer=book.answers(accountId).get(next.sourceSubscriptionId!)
 if(link?.why)return {apart:'question',questions:[questionOf(link)]}
 const recorded=link&&periods.some(period=>period.accountId===accountId&&period.periodKey===periodKey(link.contract))
 // Next terms can follow before the contract had a renewal. The answer to this one then stands for the agreement.
 if(link&&(recorded||!next.outcome||!endsTogether(link.contract,next.renewalDate)))return {apart:'same'}
 const later=!next.outcome&&rows.some(other=>other.accountId===accountId&&other.next.sourceSubscriptionId===next.sourceSubscriptionId&&other.next.currency===next.currency&&other.next.contractStart>=next.renewalDate)
 return {...(later?{apart:'rolled-over'}:{}),...(answer?.answer==='two'?{separate:{by:answer.by,at:answer.at}}:{})}
}

export async function generateBillingRenewals(db:D1Database,on:string,settings:{revision:string;leadDays:number;stages:string[]},book:AgreementBook,links:Links){
 const image=(await stmt(db,'SELECT ('+IMAGE+') AS snapshot',on).first<{snapshot:string}>())!.snapshot
 const sources=JSON.parse(image) as Source[],periods=await renewalPeriods(db),rows=new Map<string,Row>()
 const place=(accountId:string,key:string)=>accountId+'\n'+key
 for(const prior of periods){
  const next=stored(prior)
  if(next.sourceKind)rows.set(place(prior.accountId,prior.periodKey),{prior,accountId:prior.accountId,key:prior.periodKey,next,reference:next.sourceReference,field:'agreement'})
 }
 for(const source of sources){
  const document=JSON.parse(source.document) as BillingDocument,account=JSON.parse(source.account) as Account
  // Approved source images never change. A later actual provider read is
  // retained separately, even when it disagrees with the human expectation.
  for(const row of rows.values()){
   const renewal=row.next
   if(row.accountId!==source.accountId||!renewal.outcome||renewal.sourceCustomerId!==document.customerId||renewal.billingBaselineSnapshotId===source.snapshotId||renewal.billingActual?.snapshotId===source.snapshotId)continue
   const subscription=document.subscriptions.find(s=>s.id===renewal.sourceSubscriptionId)
   // Absence is not zero: an upstream omission is not a verified cancellation.
   if(!subscription)continue
   const actual=subscriptionArr(document,subscription,renewal.currency,source.observedAt)
   if(actual===null)continue
   const expected=renewal.resultArrMinor!,difference=actual-expected
   Object.assign(row,{next:{...renewal,billingReconciliation:difference===0?'matched':'mismatch',billingActual:{snapshotId:source.snapshotId,sourceReference:source.reference,observedAt:source.observedAt,arrMinor:actual,expectedArrMinor:expected,differenceMinor:difference}},reference:source.reference,field:'billing-reconciliation'})
  }
  for(const subscription of document.subscriptions){
   if(!['active','past_due'].includes(subscription.status))continue
   const end=subscription.periodEnd.slice(0,10),start=subscription.periodStart.slice(0,10),opensOn=new Date(Date.parse(end)-settings.leadDays*86400000).toISOString().slice(0,10)
   const revenue=financials({...document,subscriptions:[subscription]},source.observedAt).revenue
   for(const amount of revenue){
    if(!subscription.lines.some(line=>line.currency===amount.currency))continue
    const key=billedKey(document.customerId,subscription,amount.currency),{prior,next:previous}=rows.get(place(source.accountId,key))??{},link=links.get(source.accountId)?.get(key)
    // One agreement has the renewal of its recorded contract, and none beside it.
    if(previous?.outcome||!prior&&(on<opensOn||link&&!link.why))continue
    const noticeDeadline=renewalNoticeDeadline(end,account,prior?.confirmedNoticeDays)
    const next:Stored={...previous,accountId:source.accountId,name:account.name+' subscription renewal',ownerId:previous?previous.ownerId:source.ownerId,renewalDate:end,noticeDeadline,expectedArrMinor:amount.arr.roundedMinor,currency:amount.currency,contractStart:start,sourceVersionId:source.snapshotId,sourceReference:source.reference,sourceKind:'stripe-test',sourceCustomerId:document.customerId,sourceSubscriptionId:subscription.id,sourcePeriodStart:subscription.periodStart,sourcePeriodEnd:subscription.periodEnd,stage:previous?.stage??settings.stages[0],forecast:previous?.forecast??NOT_JUDGED,riskReasons:noticeRisks(previous?.riskReasons,noticeDeadline,account,subscriptionNoticeRisk),outcome:null}
    rows.set(place(source.accountId,key),{prior,accountId:source.accountId,key,next,reference:source.reference,field:'source'})
   }
  }
 }
 const all=[...rows.values()],writes=all.flatMap(row=>{
  const {prior,accountId,key,reference,field}=row,{apart,questions,separate}=pairing(row,all,periods,book,links)
  const document=JSON.stringify({...row.next,apart,questions,separate}),recordId=prior?.id??id(),stamp=now()
  if(document===prior?.document)return []
  return [guard(db,'(SELECT revision FROM buoy_renewals WHERE account_id=? AND period_key=?) IS ?',accountId,key,prior?.revision??null),
   stmt(db,'INSERT INTO buoy_renewals(id,account_id,period_key,document,revision,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(account_id,period_key) DO UPDATE SET document=excluded.document,revision=excluded.revision',recordId,accountId,key,document,id(),stamp),
   stmt(db,'INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at) VALUES(?,?,?,?,?,?,?,?)',id(),recordId,field,prior?.document??'null',document,'system:renewals',reference,stamp),
   stmt(db,"INSERT INTO buoy_audit(id,actor,action,subject,detail,occurred_at) VALUES(?,'system:renewals',?,?,?,?)",id(),field==='billing-reconciliation'?'renewal.billing-reconciled':prior?'renewal.source-refreshed':'renewal.created','renewal:'+recordId,'',stamp),
   stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',id(),accountId)]
 })
 if(writes.length)await db.batch([guard(db,`(${IMAGE})=?`,on,image),guard(db,'EXISTS(SELECT 1 FROM buoy_renewal_settings WHERE revision=?)',settings.revision),book.unchanged(),...writes,stmt(db,'DELETE FROM buoy_assertions')])
}
