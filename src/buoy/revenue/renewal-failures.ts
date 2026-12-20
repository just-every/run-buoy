import type {BillingDocument,BillingInvoice} from '../billing/types'
import {providerRenewalCash} from './provider-retention'

type Observation={id:string;accountId:string;observedAt:string;document:BillingDocument;reduced:number}
type Receipt=ReturnType<typeof providerRenewalCash>['receipts'][number]
const movementId=(r:Receipt)=>r.kind==='payment'?'payment:'+r.paymentId:'refund:'+r.refundId

// Stripe's retained intent error has no failure timestamp. Use the first
// observation of the failed cycle invoice, before filtering by UTC day.
export function renewalFailures(history:Observation[],receipts:Receipt[],from:string,to:string){
 const first=new Map<string,{invoice:BillingInvoice;row:Observation;paymentId:string}>()
 const targets=new Map<string,string>(),conflicts=new Set<string>()
 const sources=new Map<string,{receipt:Receipt;id:string}>()
 const byPayment=new Map<string,Receipt[]>()
 for(const receipt of receipts){
  const linked=byPayment.get(receipt.paymentId)??[]
  linked.push(receipt)
  byPayment.set(receipt.paymentId,linked)
 }
 const latest=history.at(-1)!
 for(const row of history){
  const {invoices,payments,subscriptions}=row.document
  const intents=new Map(payments.map(p=>[p.id,p]))
  const cycles=new Set(subscriptions.flatMap(s=>s.lines.map(l=>s.id+':'+l.currency)))
  // Check all invoice references before assigning a failure, even when
  // the other invoice is not a subscription cycle.
  for(const {id,paymentIntentId} of invoices)if(paymentIntentId){
   if(targets.has(paymentIntentId)&&targets.get(paymentIntentId)!==id)conflicts.add(paymentIntentId)
   targets.set(paymentIntentId,id)
  }
  for(const invoice of invoices){
   const {id,paymentIntentId,currency,subscriptionId}=invoice
   const prior=first.get(id)
   if(prior&&(prior.paymentId!==paymentIntentId||prior.invoice.subscriptionId!==subscriptionId||
      prior.invoice.currency!==currency||!invoice.subscriptionCycle))conflicts.add(prior.paymentId)
   if(!paymentIntentId)continue
   const payment=intents.get(paymentIntentId)
   if(payment&&(payment.currency!==currency||payment.invoiceId&&payment.invoiceId!==id))conflicts.add(paymentIntentId)
   if(prior||conflicts.has(paymentIntentId)||!invoice.subscriptionCycle||!subscriptionId||!cycles.has(subscriptionId+':'+currency)||
      invoice.status!=='open'||!invoice.attempted||!invoice.attemptCount||invoice.paidAt||invoice.amountPaidMinor||
      !payment?.failed||payment.status!=='requires_payment_method'||payment.amountReceivedMinor||
      payment.amountMinor!==invoice.amountRemainingMinor||!payment.amountMinor||
      payment.createdAt>row.observedAt||invoice.createdAt>row.observedAt)continue
   first.set(id,{invoice,row,paymentId:paymentIntentId})
  }
  // Require a single snapshot that proves each movement. A later unchanged
  // read must not move its evidence link or multiply the recovered cash.
  for(const receipt of providerRenewalCash([row]).receipts){
   const key=movementId(receipt),previous=sources.get(key)?.receipt
   if(!previous)sources.set(key,{receipt,id:row.id})
   else if(previous.paymentId!==receipt.paymentId||previous.currency!==receipt.currency||
           previous.at!==receipt.at||previous.minor!==receipt.minor){
    conflicts.add(previous.paymentId)
    conflicts.add(receipt.paymentId)
   }
  }
 }
 const invoices=new Map(latest.document.invoices.map(i=>[i.id,i]))
 const payments=new Map(latest.document.payments.map(p=>[p.id,p]))
 const failures=[]
 for(const [invoiceId,{invoice,row,paymentId}] of first){
  const day=row.observedAt.slice(0,10)
  if(day<from||day>=to)continue
  const current=invoices.get(invoiceId),payment=payments.get(paymentId)
  const base={accountId:row.accountId,invoiceId,paymentIntentId:paymentId,currency:invoice.currency,
   failedMinor:invoice.amountRemainingMinor,firstObservedAt:row.observedAt,failureId:row.id,latestId:latest.id,
   latestObservedAt:latest.observedAt,reduced:Boolean(latest.reduced)}
  const linked=byPayment.get(paymentId)??[]
  const paid=linked.find(r=>r.kind==='payment')
  const verified=!conflicts.has(paymentId)&&payment?.invoiceId===invoiceId&&current?.paymentIntentId===paymentId
  if(verified&&paid&&paid.at>row.observedAt&&current.status==='paid'&&payment.status==='succeeded'&&
     !current.amountRemainingMinor&&linked.every(r=>sources.has(movementId(r)))){
   const refunds=linked.filter(r=>r.kind==='refund').map(r=>({refundId:r.refundId!,at:r.at,minor:r.minor,sourceId:sources.get(movementId(r))!.id}))
   const refundedMinor=refunds.reduce((sum,r)=>sum+r.minor,0)
   failures.push({...base,status:'collected',paidAt:paid.at,paymentSourceId:sources.get(movementId(paid))!.id,
    collectedMinor:paid.minor,refundedMinor,netMinor:paid.minor-refundedMinor,refunds})
  }else{
   const open=verified&&!sources.has('payment:'+paymentId)&&current.status==='open'&&!current.paidAt&&!current.amountPaidMinor&&current.amountRemainingMinor>0&&
    payment.failed&&!payment.amountReceivedMinor&&payment.amountMinor===current.amountRemainingMinor
   failures.push({...base,status:open?'open':'unknown',paidAt:null,paymentSourceId:null,collectedMinor:null,refundedMinor:null,netMinor:null,refunds:[]})
  }
 }
 return failures
}
