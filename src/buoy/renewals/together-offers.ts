import type {Bindings} from '../../auth.server'
import {digest} from '../access'
import {insist,Problem,stmt,text,type Actor} from '../core'
import {noticeDate,type Account} from '../health'
import {plainAddress} from '../migrate/addresses'
import {outcomeName} from '../outreach/mail'
import {lastDay} from '../outreach/offer-fields'
import {letterTold,readOfferLetter,renewalRecord,sameOffer,sendOfferLetter} from '../outreach/offer-letter'
import {messagesAbout} from '../outreach/turns'
import {offerWorth,renewalOffer} from '../revenue/model'
import {offerBasis,offerTerms,quantityText} from './offer-match'
import {saveRenewalPaperwork,UNANSWERED} from './paperwork'
import {runningPrice,type Price} from './together-outcomes'
import {CHANGED,settle,type Told} from './together-said'

const person=['name','email','template','source'] as const,known=['renewalId','revision','offer','reference',...person]
/** One offer as the filled-in link gives it. With a person or a text it is a letter too. */
export type AskedOffer=Record<string,unknown>
export const isLetter=(asked:AskedOffer)=>person.some(key=>asked[key]!==undefined)
const letterOf=({offer,reference,name,email,template,source}:AskedOffer)=>({offer,reference,name,email,template,source})

/** The offer against the record, and whether this very offer, with its message, is there already. */
async function facts(env:Bindings,asked:AskedOffer){
 insist(Object.keys(asked).every(key=>known.includes(key)),'Unsupported property of an offer.')
 const db=env.DB,renewalId=text(asked.renewalId,'Renewal',100),record=await renewalRecord(db,renewalId),{document,paperwork}=record
 const offer=renewalOffer(asked.offer,asked.reference,document.currency,await offerBasis(db,document))
 insist(offer.decision==='offer','This page only offers another term.')
 const saved=!record.moved&&sameOffer(paperwork.offer,offer)?paperwork.offer:null
 let settled=saved&&!isLetter(asked)?'This offer is already saved.':null
 if(saved&&!settled){
  const email=plainAddress(asked.email),sent=(await messagesAbout(db,renewalId)).used.find(message=>message.requestedAt>=saved.confirmedAt&&(message.contact===asked.name||!!email&&message.email===email))
  if(sent)settled='This offer is already saved, and '+(outcomeName(sent.status,sent.route)==='accepted'?`its message was handed to the mail service on ${sent.requestedAt.slice(0,10)}.`
   :`nobody can say whether its message of ${sent.requestedAt.slice(0,10)} left. Buoy does not repeat it.`)
 }
 return {renewalId,record,offer,saved,settled}
}

async function offerRow(env:Bindings,actor:Actor,asked:AskedOffer){
 const db=env.DB,{renewalId,record,offer,settled}=await facts(env,asked),{document,paperwork}=record
 const account=JSON.parse((await stmt(db,'SELECT document FROM buoy_accounts WHERE id=?',record.accountId).first<string>('document'))!) as Account
 const noticeDays=paperwork.noticeDays?.value??account.noticeDays,ends=lastDay(offer.firstDay,offer.months),replaces=paperwork.offer
 const row={kind:'offer' as const,renewalId,account:record.account,what:isLetter(asked)?'offer and message':'offer',
  price:{currency:offer.currency,...offerWorth(offer)!,months:offer.months} as Price,rate:{amountMinor:offer.amountMinor,frequency:offer.frequency},before:runningPrice(document),firstDay:offer.firstDay,lastDay:ends,runningTo:document.renewalDate,
  noticeDay:noticeDate({renewalDate:ends,noticeDays}),runningNoticeDay:document.noticeDeadline,noticeDays,
  quantities:offer.quantities?.length?quantityText(offer.quantities):null,reference:offer.reference,
  replaces:settled||!replaces?null:replaces.decision==='offer'?offerTerms(replaces):'not to offer another term',
  settled,problem:null as string|null,message:null as {name:string;email:string;source:string;sender:string|null;words:string;first:{contact:string|null;day:string}|null}|null}
 let letterSeal:string|null=null
 if(!settled)try{
  insist(asked.revision===undefined||asked.revision===record.revision,'This offer was filled in before the renewal changed. Ask for it again.',409)
  insist((!document.outcome||document.outcome==='deferred')&&(await stmt(db,`SELECT ${UNANSWERED} AS open`,record.accountId,document.renewalDate).first<{open:number}>())!.open,'The customer’s answer is already recorded.',409)
  if(isLetter(asked)){
   const {letter,seal}=await readOfferLetter(env,actor,renewalId,letterOf(asked))
   letterSeal=seal;row.message={...letter.person,source:letter.source,sender:letter.sender,words:letter.words,first:letter.first}
  }
 }catch(error){row.problem=reason(error)}
 return {...row,asked,letterSeal,revision:record.revision,seal:settled||row.problem?null:await digest(JSON.stringify([row,letterSeal,record.revision]))}
}
const reason=(error:unknown)=>{if(error instanceof Problem&&error.status<500)return error.message;throw error}
export type OfferRow=Awaited<ReturnType<typeof offerRow>>|{kind:'unusable';renewalId:string|null;account:string;problem:string;asked:AskedOffer}

/** Every offer of the link, also one that cannot be saved, with the reason. */
export async function askedOffers(env:Bindings,actor:Actor,asked:AskedOffer[]):Promise<OfferRow[]>{
 return Promise.all(asked.map(async(one,index)=>{
  const {renewalId}=one,unusable=async(problem:string)=>({kind:'unusable' as const,renewalId:typeof renewalId==='string'?renewalId:null,problem,asked:one,
   account:await stmt(env.DB,"SELECT json_extract(a.document,'$.name') AS name FROM buoy_renewals r JOIN buoy_accounts a ON a.id=r.account_id WHERE r.id=?",String(renewalId)).first<string>('name')??'Unknown renewal'})
  if(asked.findIndex(other=>other.renewalId===renewalId)<index)return unusable('This renewal is in the link twice. Only the first offer can be approved here.')
  try{return await offerRow(env,actor,one)}catch(error){return unusable(reason(error))}
 }))
}

const NOTHING=' Nothing was saved for this one.',ONCE=' Nothing was done twice.'
/** One person's yes to one offer they read, by the same doors as the renewal's own form and letter page. */
export async function yesToOffer(env:Bindings,actor:Actor,{asked,seal}:{asked:AskedOffer;seal:string}):Promise<Told>{
 let row:Awaited<ReturnType<typeof offerRow>>
 try{row=await offerRow(env,actor,asked)}catch(error){return {status:'changed',message:reason(error)+NOTHING}}
 if(row.settled)return {status:'already',message:row.settled+ONCE}
 if(row.seal!==seal)return {status:'changed',message:row.problem?row.problem+NOTHING:CHANGED}
 return settle(async()=>{
  if(!row.letterSeal){
   await saveRenewalPaperwork(env.DB,actor,row.renewalId,{revision:row.revision,item:'offer',value:asked.offer,reference:asked.reference})
   return {status:'done',message:'Offer saved. Nothing was sent to the customer.'}
  }
  const answer=await sendOfferLetter(env,actor,row.renewalId,{...letterOf(asked),seal:row.letterSeal})
  return {status:answer.status==='accepted'&&!answer.next?'done':'partly',message:letterTold(answer)}
 },async refused=>{
  const {saved,settled}=await facts(env,asked)
  if(settled)return {status:'already',message:settled+ONCE}
  return saved?{status:'partly',message:'The offer is saved. '+(refused?'This press sent no message.':'Nobody can say whether its message left.')+' Open the renewal and look before you write again.'}:null
 },!row.letterSeal)
}
