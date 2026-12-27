import {date,id,insist,object,text} from '../core'
import {isCurrency} from '../currencies'
import type {ConfirmedContract,OfferedQuantity,PaperworkConfirmation,RecurringLine,RenewalOffer,RenewalPaperwork,RenewalTermValues,Revenue,RevenueSourceKind,RevenueValues} from './types'

const keys=(row:Record<string,unknown>,allowed:string[])=>insist(Object.keys(row).every(key=>allowed.includes(key)),'Unsupported recurring contract property.')
function integer(value:unknown,label:string,min=0){
 insist(typeof value==='number'&&Number.isSafeInteger(value)&&value>=min,`${label} must be a safe whole number of at least ${min}.`)
 return value
}
function shortText(value:unknown,label:string,max:number){
 const result=text(value,label,max)
 insist(!/[\u0000-\u001f]/.test(result),`${label} cannot contain control characters.`)
 return result
}
function line(value:unknown):RecurringLine {
 const row=object(value);keys(row,['id','product','quantity','amountMinor','frequency','entitlements'])
 insist(row.frequency==='monthly'||row.frequency==='annual','Recurring frequency must be monthly or annual.')
 insist(typeof row.entitlements==='string'&&row.entitlements.length<=2000,'Entitlements must be text of at most 2000 characters.')
 return {id:row.id===undefined?id():shortText(row.id,'Line ID',100),product:shortText(row.product,'Product',200),quantity:integer(row.quantity,'Quantity',1),amountMinor:integer(row.amountMinor,'Period total in minor units'),frequency:row.frequency,entitlements:row.entitlements}
}
export type PricedLine=Pick<RecurringLine,'amountMinor'|'frequency'|'quantity'>
export function annualTotals(contract:{lines:PricedLine[]}){
 let arr=0n,seats=0n
 for(const item of contract.lines){arr+=BigInt(item.amountMinor)*(item.frequency==='monthly'?12n:1n);seats+=BigInt(item.quantity)}
 insist(arr<=BigInt(Number.MAX_SAFE_INTEGER),'Annual recurring total exceeds safe integer minor units.')
 insist(seats<=BigInt(Number.MAX_SAFE_INTEGER),'Purchased quantity total exceeds a safe integer.')
 return {arrMinor:Number(arr),seats:Number(seats)}
}
/** An agent's terms share the stored kind with a person's. recorded_by has always named the agent, so earlier records read right without a rewrite. */
export const statedBy=<Kind extends string|null>(kind:Kind,recordedBy:string|null)=>kind==='person-confirmed'&&recordedBy?.startsWith('agent:')?'agent-recorded' as const:kind
/** Whole months from the first day through the last covered day, or null. A last day one too late is null. */
export function termMonths(start:string,end:string){
 const first=new Date(start),next=new Date(Date.parse(end)+86400000)
 const months=(next.getUTCFullYear()-first.getUTCFullYear())*12+next.getUTCMonth()-first.getUTCMonth()
 const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+months+1,0)).getUTCDate()
 return months>0&&next.getUTCDate()===Math.min(first.getUTCDate(),last)?months:null
}
/** ARR is a yearly rate. A term is worth that rate for its own months, half up to a minor unit. */
export const termWorth=(arrMinor:number,months:number)=>Number((BigInt(arrMinor)*BigInt(months)*2n+12n)/24n)
export interface SignedTerm {termMonths:number|null;termMinor:number|null}
export function signedTerm({contractStart,renewalDate,expectedArrMinor,sourceKind}:{contractStart:string;renewalDate:string;expectedArrMinor:number;sourceKind?:string}):SignedTerm {
 // Stripe reports a billing period, which says nothing about the signed term.
 const months=sourceKind==='stripe-test'?null:termMonths(contractStart,renewalDate)
 return {termMonths:months,termMinor:months===null?null:termWorth(expectedArrMinor,months)}
}
export const TERM_MEANING='arrMinor is a yearly rate, not what the customer signed for. termMinor is what the whole signed term of termMonths brings, and what renewing on the same terms for the same length would bring again. Both are null for a period read from billing, and when a contract term is not a whole number of months: check then that contractEnd is the last covered day, not the day after.'
export function confirmedContract(value:unknown,on=new Date().toISOString().slice(0,10)):ConfirmedContract {
 const row=object(value);keys(row,['currency','contractStart','contractEnd','lines','source','corrects'])
 const currency=shortText(row.currency,'Currency',3);insist(isCurrency(currency),'Currency must be an ISO 4217 code with minor units.')
 const contractStart=date(row.contractStart,'Contract start'),contractEnd=date(row.contractEnd,'Contract end')
 insist(contractStart<=contractEnd,'Contract end must be on or after contract start.')
 insist(Array.isArray(row.lines)&&row.lines.length<=100,'Recurring lines must be an explicit array of at most 100 lines; an empty array confirms zero recurring revenue.')
 const lines=row.lines.map(line);insist(new Set(lines.map(item=>item.id)).size===lines.length,'Recurring line IDs must be unique.')
 const source=object(row.source);keys(source,['reference','confirmedOn'])
 const confirmedOn=date(source.confirmedOn,'Confirmation date');insist(confirmedOn<=on,'Confirmation date cannot be in the future.')
 const contract={currency,contractStart,contractEnd,lines,source:{reference:shortText(source.reference,'Confirmation reference',1000),confirmedOn},
  ...(row.corrects===undefined?{}:{corrects:date(row.corrects,'First day of the corrected terms')})}
 annualTotals(contract)
 return contract
}
export function confirmedRenewalTerm(item:keyof RenewalTermValues,value:unknown,source:unknown,confirmation:PaperworkConfirmation):RenewalPaperwork {
 const reference=shortText(source,'Term evidence reference',1000)
 switch(item){
 case 'noticeDays': {
  const days=integer(value,'Notice period')
  insist(days<=3650,'Notice period must be at most 3650 days.')
  return {noticeDays:{...confirmation,value:days,reference}}
 }
 case 'autoRenew':
  insist(typeof value==='boolean','Choose whether the contract renews automatically.')
  return {autoRenew:{...confirmation,value,reference}}
 case 'priceUplift':
  return {priceUplift:{...confirmation,value:shortText(value,'Price uplift terms',1000),reference}}
 case 'terminationRights':
  return {terminationRights:{...confirmation,value:text(value,'Termination rights',2000),reference}}
 }
}
/** How much of each product, in one order, so an offer and a signed paper compare however their lines are split. */
export function quantities(lines:OfferedQuantity[]):OfferedQuantity[]{
 const totals=new Map<string,number>()
 for(const {product,quantity} of lines)totals.set(product,(totals.get(product)??0)+quantity)
 return [...totals].map(([product,quantity])=>({product,quantity})).sort((a,b)=>a.product<b.product?-1:1)
}
function offeredQuantities(value:unknown){
 insist(Array.isArray(value)&&value.length>0&&value.length<=100,'List 1 to 100 offered products with their quantity.')
 return quantities(value.map(item=>{
  const row=object(item);keys(row,['product','quantity'])
  return {product:shortText(row.product,'Product',200),quantity:integer(row.quantity,'Quantity',1)}
 }))
}
/** An offer that names no first day or quantities follows on from the renewed term with the same products. */
export function renewalOffer(value:unknown,source:unknown,currency:string,basis:{firstDay:string;contractStart:string;quantities?:OfferedQuantity[]}){
 const row=object(value),reference=shortText(source,'Offer reason or reference',1000)
 if(row.decision==='do-not-offer'){keys(row,['decision']);return {decision:row.decision,reference} as const}
 insist(row.decision==='offer','Choose to offer another term or not to offer one.')
 keys(row,['decision','amountMinor','frequency','months','quantities','firstDay'])
 insist(row.frequency==='monthly'||row.frequency==='annual'||row.frequency==='term','Offered price must be per month, per year or for the whole term.')
 const months=integer(row.months,'Offered term in months',1),amountMinor=integer(row.amountMinor,'Offered price in minor units')
 insist(months<=120,'Offered term must be at most 120 months.')
 insist(amountMinor<=Number.MAX_SAFE_INTEGER/120,'Offered price is too large.')
 const firstDay=row.firstDay===undefined?basis.firstDay:date(row.firstDay,'First day of the offered term')
 insist(firstDay>basis.contractStart,`The offered term must start after ${basis.contractStart}, the first day of the term it renews.`)
 const offered=row.quantities===undefined?basis.quantities:offeredQuantities(row.quantities)
 return {decision:row.decision,currency,amountMinor,frequency:row.frequency,months,firstDay,...(offered?{quantities:offered}:{}),reference} as const
}
export function offerWorth(offer:RenewalOffer){
 if(offer.decision!=='offer')return null
 // A price for the whole term is exact. Its yearly rate is rounded half up to a minor unit.
 if(offer.frequency==='term')return {arrMinor:Number((BigInt(offer.amountMinor)*24n+BigInt(offer.months))/(2n*BigInt(offer.months))),termMinor:offer.amountMinor}
 const arrMinor=offer.amountMinor*(offer.frequency==='monthly'?12:1)
 return {arrMinor,termMinor:termWorth(arrMinor,offer.months)}
}
/** The company's own decision, with what it would bring. Null until somebody has made it. */
export function offerView(paperwork:RenewalPaperwork){
 if(!paperwork.offer)return null
 const {confirmedBy:decidedBy,confirmedAt:decidedAt,confirmedByName:_name,sent,...offer}=paperwork.offer
 return {...offer,...offerWorth(offer),decidedBy,decidedAt,sent:sent?{sentOn:sent.sentOn,reference:sent.reference,recordedBy:sent.confirmedBy,recordedAt:sent.confirmedAt}:null}
}
/** The saved offer with the day it was sent and the evidence. It says nothing about delivery or an answer. */
export function offerSent(offer:RenewalPaperwork['offer'],sentOn:unknown,source:unknown,confirmation:PaperworkConfirmation):RenewalPaperwork {
 insist(offer?.decision==='offer','Save the offer before recording that it was sent.',409)
 const day=date(sentOn,'Sent date')
 insist(day<=confirmation.confirmedAt.slice(0,10),'Sent date cannot be in the future.')
 return {offer:{...offer,sent:{...confirmation,sentOn:day,reference:shortText(source,'Evidence that it was sent',1000)}}}
}
export function signedRenewalDocument(value:unknown,on:string){
 const row=object(value)
 insist(Object.keys(row).every(key=>['signedOn','documentUrl'].includes(key)),'Unsupported signed document property.')
 const signedOn=date(row.signedOn,'Signing date')
 insist(signedOn<=on,'Signing date cannot be in the future.')
 const link=shortText(row.documentUrl,'Signed document link',2000),url=URL.canParse(link)?new URL(link):null
 insist(url&&/^https:\/\//i.test(link)&&!url.username&&!url.password,'Enter an HTTPS document link without embedded credentials.')
 return {signedOn,documentUrl:url.href}
}
export function calculateRevenue(contract:ConfirmedContract|null,on:string,sourceKind:RevenueSourceKind|null=contract?'person-confirmed':null):Revenue {
 const day=date(on,'Revenue measurement date')
 const status=!contract?'missing':day<contract.contractStart?'scheduled':day>contract.contractEnd?'expired':'active'
 const totals=contract?annualTotals(contract):null,arrMinor=totals?(status==='active'?totals.arrMinor:0):null
 // BigInt avoids losing the half-up boundary near MAX_SAFE_INTEGER.
 const mrrMinor=arrMinor===null?null:Number((BigInt(arrMinor)+6n)/12n)
 return {arrMinor,mrrMinor,currency:contract?.currency??null,mrrExact:arrMinor===null?null:{numeratorMinor:arrMinor,denominator:12},mrrRounding:'half-up to whole native minor unit',
  products:contract?[...new Set(contract.lines.map(item=>item.product))]:null,seats:totals?(status==='active'?totals.seats:0):null,
  contractStart:contract?.contractStart??null,contractEnd:contract?.contractEnd??null,sourceKind,reference:contract?.source.reference??null,confirmedOn:contract?.source.confirmedOn??null,status,
  freshness:!contract?'missing':Date.parse(day)-Date.parse(contract.source.confirmedOn)>30*86400000?'stale':'current',staleAfterDays:30,
  amountMeaning:'Line amountMinor is the total for its billing period, not a unit price'}
}
export function revenueValues(revenue:Revenue):RevenueValues {
 if(revenue.sourceKind==='billing'&&revenue.freshness!=='current')revenue={...revenue,arrMinor:null,mrrMinor:null,reporting:revenue.reporting?{...revenue.reporting,arrMinor:null,mrrMinor:null}:undefined}
 return {'revenue.usdArrMinor':revenue.reporting?.arrMinor??null,'revenue.usdMrrMinor':revenue.reporting?.mrrMinor??null,'revenue.reportingCurrency':'USD','revenue.rateTableRevision':revenue.reporting?.rate?.tableRevision??null,'revenue.usdPerUnit':revenue.reporting?.rate?.usdPerUnit??null,'revenue.arrMinor':revenue.arrMinor,'revenue.mrrMinor':revenue.mrrMinor,'revenue.currency':revenue.currency,
  'revenue.products':revenue.products?.join('\n')??null,'revenue.seats':revenue.seats,'revenue.contractStart':revenue.contractStart,'revenue.contractEnd':revenue.contractEnd,
  'revenue.sourceKind':revenue.sourceKind,'revenue.reference':revenue.reference,'revenue.confirmedOn':revenue.confirmedOn,'revenue.status':revenue.status}
}
export const REVENUE_FIELDS:Record<string,'text'|'number'>={
 'revenue.usdArrMinor':'number','revenue.usdMrrMinor':'number','revenue.reportingCurrency':'text','revenue.rateTableRevision':'text','revenue.usdPerUnit':'text',
 'revenue.arrMinor':'number','revenue.mrrMinor':'number','revenue.currency':'text','revenue.products':'text','revenue.seats':'number',
 'revenue.contractStart':'text','revenue.contractEnd':'text','revenue.sourceKind':'text','revenue.reference':'text','revenue.confirmedOn':'text','revenue.status':'text'
}
