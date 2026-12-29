import {stmt} from '../core'
import {decisionBook,decisionSql} from './decisions'
import type {BillingDocument} from '../billing/types'
import type {ConfirmedContract} from '../revenue/types'
import type {Stated} from '../revenue/recorded'
import {annualTotals,statedBy} from '../revenue/model'
import {subscriptionArr} from './billing'
import type {Renewal} from './index'
import type {Subscription} from '../subscription'

export type Window={from:string;to:string;asOf:string}
export type Opportunity=Renewal & {decisionConflict?:boolean;approvedBy?:string;sourcePeriodStart?:string;sourcePeriodEnd?:string}
export type Source={id:string;on:string;recordedAt:string;currency:string;arrMinor:number;statedBy?:'person-confirmed'|'agent-recorded'}
type Contract=Source & {start:string;end:string;terms:Stated}
type Observation={id:string;observedAt:string;receivedAt:string;document:BillingDocument}
export type BookAccount={
 accountId:string;renewalDate:string;subscription:Subscription|null;contracts:Contract[];observations:Observation[]
 renewals:Map<string,Opportunity>
}

// Additional owner/admin evidence only. Keep a displayed invoice once per
// account, even when multiple terms are due. Legacy decisions without an
// opportunity ID cannot resolve any particular contract.
export type AccountEvidence={
 accountId:string;revision:string
 billed:{observedAt:string;currency:string;totalMinor:number}|null
 unlinkedDecisions:{id:string;dueOn:string;outcome:string;recordedAt:string}[]
}
function accountEvidence(db:D1Database,allowed:string,{from,to,asOf}:Window){
 return stmt(db,`SELECT a.id AS accountId,a.revision,
  CASE WHEN json_type(a.document,'$.billing')='object' THEN json_object(
   'observedAt',json_extract(a.document,'$.billing.observedAt'),
   'currency',json_extract(a.document,'$.billing.currency'),
   'totalMinor',json_extract(a.document,'$.billing.totalMinor')) END AS billed,
  (SELECT json_group_array(json_object('id',id,'dueOn',due,'outcome',outcome,'recordedAt',stamp)) FROM (
   SELECT d.id,d.renewal_date AS due,d.outcome,d.recorded_at AS stamp
   FROM buoy_decisions d JOIN buoy_proposals p ON p.id=d.proposal_id AND p.account_id=d.account_id
   WHERE d.account_id=a.id AND d.renewal_date>=? AND d.renewal_date<? AND d.recorded_at<=?
    AND p.kind='renewal' AND p.status='approved' AND json_extract(p.payload,'$.renewalId') IS NULL
   ORDER BY d.recorded_at,d.id)) AS decisions
  FROM buoy_accounts a WHERE a.id IN (SELECT value FROM json_each(?)) ORDER BY a.id`,from,to,asOf,allowed)
}

// Read the permitted book in one transaction. Never join decisions by the
// account's displayed renewal date. Linked decisions already live on the
// opportunity and the account date can differ from its actual period end.
export async function retentionSources(db:D1Database,ids:string[],{from,to,asOf}:Window,full:boolean,fences:D1PreparedStatement[]){
 const allowed=JSON.stringify(ids)
 const [accounts,contracts,renewals,snapshots,decisions,extra]=(await db.batch<Record<string,string>>([
  ...fences,
  stmt(db,`SELECT id,json_extract(document,'$.renewalDate') AS due,json_extract(document,'$.subscription') AS subscription FROM buoy_accounts
   WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id`,allowed),
  stmt(db,`SELECT v.account_id AS accountId,v.id,v.document,v.recorded_by AS recordedBy,v.recorded_at AS recordedAt,v.id=c.version_id AS last
   FROM buoy_recurring_contract_versions v LEFT JOIN buoy_recurring_contract_current c ON c.account_id=v.account_id
   WHERE v.account_id IN (SELECT value FROM json_each(?)) AND v.source_kind='person-confirmed' AND v.recorded_at<=?
   ORDER BY json_extract(v.document,'$.source.confirmedOn') DESC,v.recorded_at DESC,v.id=c.version_id DESC,v.id DESC`,allowed,asOf),
  stmt(db,`SELECT account_id AS accountId,id,period_key AS period,revision,document FROM buoy_renewals
   WHERE account_id IN (SELECT value FROM json_each(?)) AND created_at<=? ORDER BY account_id,period_key`,allowed,asOf),
  // Only subscriptions on the reviewed binding. Invoices, payments and
  // refunds are separate cash evidence and never inputs to this report.
  stmt(db,`SELECT s.account_id AS accountId,s.id,s.observed_at AS observedAt,s.received_at AS receivedAt,
   json_extract(s.document,'$.subscriptions') AS subscriptions,s.customer_id AS customerId
   FROM buoy_billing_snapshots s JOIN buoy_billing_bindings b ON b.account_id=s.account_id AND b.id=s.binding_id
    AND b.connection_id=s.connection_id AND b.customer_id=s.customer_id
   WHERE s.account_id IN (SELECT value FROM json_each(?)) AND s.observed_at<=? AND s.received_at<=?
   AND s.account_id IN (SELECT account_id FROM buoy_renewals
    WHERE json_extract(document,'$.sourceKind')='stripe-test'
    AND json_extract(document,'$.renewalDate')>=? AND json_extract(document,'$.renewalDate')<?)
   ORDER BY s.observed_at DESC,s.received_at DESC,s.id DESC`,allowed,asOf,asOf,from,to),
  stmt(db,decisionSql(true)+' AS image',allowed),
  ...(full?[accountEvidence(db,allowed,{from,to,asOf})]:[]),
  db.prepare('DELETE FROM buoy_assertions'),
 ])).slice(fences.length)
 const {disputedIds}=decisionBook(JSON.parse(decisions.results[0].image),asOf)
 const book=new Map<string,BookAccount>()
 for(const {id,due,subscription} of accounts.results)book.set(id,{accountId:id,renewalDate:due,subscription:subscription?JSON.parse(subscription):null,contracts:[],observations:[],renewals:new Map()})
 for(const {accountId,id,recordedBy,recordedAt,last,document} of contracts.results){
  const term=JSON.parse(document) as ConfirmedContract
  if(term.source.confirmedOn<=asOf.slice(0,10))book.get(accountId)!.contracts.push({
   id,recordedAt,on:term.source.confirmedOn,start:term.contractStart,end:term.contractEnd,
   currency:term.currency,arrMinor:annualTotals(term).arrMinor,statedBy:statedBy('person-confirmed',recordedBy),
   terms:{id,recordedAt,last:Number(last),contract:term},
  })
 }
 for(const {accountId,id,period,revision,document} of renewals.results)
  book.get(accountId)!.renewals.set(period,{...JSON.parse(document),id,accountId,revision,decisionConflict:disputedIds.has(id)})
 for(const {accountId,id,customerId,subscriptions,observedAt,receivedAt} of snapshots.results)
  book.get(accountId)!.observations.push({id,observedAt,receivedAt,document:{
   customerId,subscriptions:JSON.parse(subscriptions),invoices:[],payments:[],refunds:[],creditNotes:[],revenue:[],risks:[],
  }})
 const evidence:AccountEvidence[]|null=full?extra.results.map(({accountId,revision,billed,decisions})=>({
  accountId,revision,billed:billed?JSON.parse(billed):null,unlinkedDecisions:JSON.parse(decisions),
 })):null
 return {book,evidence}
}

function observed(snapshot:Observation,r:Opportunity,exactPeriod:boolean):Source|null{
 const {document,id,observedAt,receivedAt}=snapshot
 const subscription=document.subscriptions.find(s=>s.id===r.sourceSubscriptionId)
 if(!subscription||document.customerId!==r.sourceCustomerId)return null
 if(exactPeriod&&(subscription.periodStart!==r.sourcePeriodStart||subscription.periodEnd!==r.sourcePeriodEnd))return null
 const arrMinor=subscriptionArr(document,subscription,r.currency,observedAt)
 return arrMinor===null?null:{id,on:observedAt,recordedAt:receivedAt,arrMinor,currency:r.currency}
}

// Later periods are independent. Only a positive replacement for this
// exact subscription and starting instant can displace the old end date.
export function replacementObservation(account:BookAccount,r:Opportunity){
 for(const {document,id} of account.observations){
  if(id===r.sourceVersionId)break
  if(document.customerId!==r.sourceCustomerId)continue
  const sub=document.subscriptions.find(s=>s.id===r.sourceSubscriptionId&&s.periodStart===r.sourcePeriodStart)
  if(sub)return sub.periodEnd===r.sourcePeriodEnd?null:id
 }
 return null
}

export function subscriptionEvidence(account:BookAccount,r:Opportunity,from:string){
 const history=account.observations
 const source=history.find(s=>s.id===r.sourceVersionId)
 const actual=history.find(s=>s.id===r.billingActual?.snapshotId)
 const prior=history.find(s=>s.observedAt.slice(0,10)<from)
 return {
  due:source?observed(source,r,true):null,
  opening:prior&&r.contractStart<from?observed(prior,r,true):null,
  billing:actual&&r.approvedAt&&actual.observedAt>=r.approvedAt&&actual.id!==r.billingBaselineSnapshotId
   &&actual.id!==r.sourceVersionId?observed(actual,r,false):null,
 }
}
