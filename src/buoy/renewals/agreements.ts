import {spokenAmount} from '../currencies'
import {annualTotals,termMonths} from '../revenue/model'
import {sharedDays} from '../revenue/terms'
import type {ConfirmedContract} from '../revenue/types'

/** What an owner or administrator said, once, about a subscription and the recorded contract of one customer. */
export const ANSWERS={
 contract:'One agreement. The sum in the recorded contract is right.',
 stripe:'One agreement. The sum that Stripe bills is right.',
 two:'Two agreements. Both count.',
} as const
export type Answer=keyof typeof ANSWERS
export interface Answered {answer:Answer;by:string;at:string}
/** `until` is the last covered day of a contract, and the day a billing period ends. */
export interface Side {arrMinor:number;currency:string;from:string;until:string}
export interface Billed extends Side {key:string;customerId:string;subscriptionId:string;/** Shown by the last billing read. */live:boolean}
type Why='sum'|'currency'|'days'|'several'
export interface AgreementQuestion {subscriptionId:string;why:Why;billed:Side;contract:Side}
export interface Agreement {sum:'contract'|'stripe';customerId:string;subscriptions:{id:string;arrMinor:number;currency:string}[];contractArrMinor:number;contractCurrency:string;answered?:{by:string;at:string}}
/** Why a renewal read from billing is kept and does not count: nobody knows yet, the contract's renewal counts, or a later period does. */
export type Apart='question'|'same'|'rolled-over'
export interface Pairing {agreement?:Agreement;questions?:AgreementQuestion[];apart?:Apart;separate?:{by:string;at:string}}

interface Term {id:string;contract:ConfirmedContract}
export interface Link {version:string;contract:ConfirmedContract;billed:Billed;why?:Why;answered?:Answered}

const day=(from:string,days:number)=>new Date(Date.parse(from)+days*86400000).toISOString().slice(0,10)
function addMonths(from:string,count:number){
 const first=new Date(from),year=first.getUTCFullYear(),month=first.getUTCMonth()+count
 return new Date(Date.UTC(year,month,Math.min(first.getUTCDate(),new Date(Date.UTC(year,month+1,0)).getUTCDate()))).toISOString().slice(0,10)
}
/** A billing period ends on the day after the last covered one. A contract is sometimes typed with that day. */
export const endsTogether=(contract:{contractEnd:string},until:string)=>until===contract.contractEnd||until===day(contract.contractEnd,1)
/** The contract ends where a billing period does, now or some periods on. */
function linesUp(contract:ConfirmedContract,{from,until}:Side){
 if(endsTogether(contract,until))return true
 const step=termMonths(from,day(until,-1))
 if(step===null)return false
 let count=step
 while(addMonths(from,count)<contract.contractEnd)count+=step
 return endsTogether(contract,addMonths(from,count))
}
function doubt(contract:ConfirmedContract,billed:Billed):Why|undefined{
 if(contract.currency!==billed.currency)return 'currency'
 if(annualTotals(contract).arrMinor!==billed.arrMinor)return 'sum'
 return linesUp(contract,billed)?undefined:'days'
}
const covered=({contract}:Term,{from,until}:Side)=>sharedDays(contract,{contractStart:from,contractEnd:day(until,-1)})

/**
 * Which recorded terms each billed period belongs to. The same currency, the same
 * yearly sum to the cent and days that line up are one agreement. Anything else
 * on the same days is a question, until its lasting answer is given.
 */
export function agreementLinks(terms:readonly Term[],billed:readonly Billed[],answers:ReadonlyMap<string,Answered>){
 const links=new Map<string,Link>(),latest=new Map<string,Billed>()
 const after=(a:Billed,b:Billed)=>a.live===b.live?a.until>b.until:a.live
 for(const row of billed){const known=latest.get(row.subscriptionId);if(!known||after(row,known))latest.set(row.subscriptionId,row)}
 for(const row of billed){
  // One shared day is only another way to write the last one.
  const near=terms.filter(term=>covered(term,row)>1).sort((a,b)=>covered(b,row)-covered(a,row)),answered=answers.get(row.subscriptionId)
  if(!near.length||!row.arrMinor||answered?.answer==='two')continue
  const {id,contract}=near.find(term=>!doubt(term.contract,row))??near[0],why=answered?undefined:doubt(contract,row)
  // Only the period read last asks anything. An earlier one is over.
  if(why&&after(latest.get(row.subscriptionId)!,row))continue
  links.set(row.key,{version:id,contract,billed:row,...(answered?{answered}:{why})})
 }
 // Two subscriptions can each look like the one contract.
 const plain=[...links.values()].filter(link=>!link.why&&link.billed.live)
 for(const link of plain)if(!link.answered&&plain.some(other=>other.version===link.version&&other.billed.subscriptionId!==link.billed.subscriptionId))link.why='several'
 return links
}

const contractSide=(contract:ConfirmedContract):Side=>({arrMinor:annualTotals(contract).arrMinor,currency:contract.currency,from:contract.contractStart,until:contract.contractEnd})
export const questionOf=({billed:{subscriptionId,arrMinor,currency,from,until},contract,why}:Link):AgreementQuestion=>({subscriptionId,why:why!,billed:{arrMinor,currency,from,until},contract:contractSide(contract)})

type Stated=Pairing & {expectedArrMinor:number;currency:string}
/** What the renewal of recorded terms says about billing: the sum it goes by, where that comes from, and what is still asked. */
export function contractPairing(contract:ConfirmedContract,links:readonly Link[],answers:ReadonlyMap<string,Answered>,previous?:Stated|null):Stated{
 // One subscription can have several periods inside the terms. The last one read speaks for it.
 const last=[...new Map([...links].sort((a,b)=>Number(a.billed.live)-Number(b.billed.live)||a.billed.until.localeCompare(b.billed.until)).map(link=>[link.billed.subscriptionId,link])).values()]
  .sort((a,b)=>a.billed.subscriptionId.localeCompare(b.billed.subscriptionId))
 const same=last.filter(link=>!link.why),asked=last.filter(link=>link.why),stripe=same.filter(link=>link.answered?.answer==='stripe')
 const {arrMinor:contractArrMinor,currency:contractCurrency}=contractSide(contract),questions=asked.length?asked.map(questionOf):undefined
 const held=previous?.agreement
 // A subscription that billing no longer shows keeps the sum it was last read with.
 if(!stripe.length&&held?.sum==='stripe'&&held.subscriptions.every(({id})=>answers.get(id)?.answer==='stripe'))
  return {expectedArrMinor:previous!.expectedArrMinor,currency:previous!.currency,agreement:{...held,contractArrMinor,contractCurrency},questions}
 if(!same.length)return {expectedArrMinor:contractArrMinor,currency:contractCurrency,agreement:undefined,questions}
 const billed=stripe.length>0&&stripe.every(link=>link.billed.currency===stripe[0].billed.currency),said=same.find(link=>link.answered)?.answered
 return {...(billed?{expectedArrMinor:stripe.reduce((sum,link)=>sum+link.billed.arrMinor,0),currency:stripe[0].billed.currency}:{expectedArrMinor:contractArrMinor,currency:contractCurrency}),questions,
  agreement:{sum:billed?'stripe':'contract',customerId:same[0].billed.customerId,subscriptions:same.map(({billed})=>({id:billed.subscriptionId,arrMinor:billed.arrMinor,currency:billed.currency})),
   contractArrMinor,contractCurrency,...(said?{answered:{by:said.by,at:said.at}}:{})}}
}

const reasons:Record<Why,string>={sum:'The sums differ.',currency:'The currencies differ.',days:'The sums agree and the days do not line up.',several:'More than one subscription bills this sum for these days.'}
const yearly=({arrMinor,currency}:{arrMinor:number;currency:string})=>spokenAmount(arrMinor,currency)+' a year'
export const questionWords=({subscriptionId,why,billed,contract}:AgreementQuestion)=>`One agreement or two? The recorded contract states ${yearly(contract)}, ${contract.from} through ${contract.until}. Stripe subscription ${subscriptionId} bills ${yearly(billed)}, now ${billed.from} to ${billed.until}. ${reasons[why]} Until an owner or administrator answers, the forecast leaves ${yearly(billed)} out, as a sum in doubt.`

type Shown=Pairing & {sourceKind?:string;sourceSubscriptionId?:string}
const aside:Record<Apart,string>={
 question:'Not counted while a question is open.',
 same:'Not counted: it is the same agreement as the recorded contract, which is where it counts.',
 'rolled-over':'Not counted: this billing period is over and a later one of the same subscription counts.',
}
/** Where the sum and the day of a renewal come from, whether it counts, and what is still asked about it. */
export function renewalBasis({sourceKind,sourceSubscriptionId,agreement,questions=[],apart,separate}:Shown){
 const sumFrom=sourceKind?'stripe' as const:agreement?.sum??'contract',dayFrom=sourceKind?'stripe' as const:'contract' as const
 const names=agreement?.subscriptions.map(({id})=>id).join(', '),said=agreement?.answered??separate
 const words=[
  sourceKind?`The sum and the day come from Stripe subscription ${sourceSubscriptionId}.`
   :!agreement?'The sum and the day come from the recorded contract.'
   :`One agreement with Stripe subscription ${names}, counted once. `+(agreement.sum==='stripe'
    ?`The sum comes from Stripe and the day from the recorded contract, which states ${yearly({arrMinor:agreement.contractArrMinor,currency:agreement.contractCurrency})}.`
    :'The sum and the day come from the recorded contract.'+(agreement.answered?` Stripe bills ${agreement.subscriptions.map(yearly).join(' and ')}.`:' Stripe bills the same sum.')),
  ...(separate?['A second agreement beside the recorded contract.']:[]),...(said?[`${said.by} said so on ${said.at.slice(0,10)}.`]:[]),
  ...(apart?[aside[apart]]:[]),
 ]
 return {counted:!apart,sumFrom,dayFrom,basis:words.join(' '),questions:questions.map(question=>({...question,words:questionWords(question)}))}
}
