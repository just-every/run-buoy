import type {Bindings} from '../../auth.server'
import {digest} from '../access'
import {insist,isConflict,now,object,Problem,requirePerson,stmt,type Actor} from '../core'
import {fillEmailDraft} from '../play/email-drafts'
import type {Renewal} from '../renewals'
import {offerBasis,type SavedOffer} from '../renewals/offer-match'
import {saveRenewalPaperwork} from '../renewals/paperwork'
import {offerView,offerWorth,renewalOffer} from '../revenue/model'
import type {RenewalPaperwork} from '../revenue/types'
import {namesOffer,offerValues} from './offer-fields'
import {outreachRoute,shownMessage} from './mail'
import {messagePermission,permitRenewalMessage} from './permission'
import {nextStepFor,OutcomeUnsaved} from './refusals'
import {movedSinceOffer,outreachPreview,sendOutreach,stillOpen} from './send'

const REVIEW='The approved text does not name the offer, so this message would not carry it. The owner can put {{offer.price}}, {{offer.quantities}}, {{offer.start}} and {{offer.end}} into it under Customer messages.'
const RECEIVER='Your company’s receiver writes its own words, and Buoy cannot show them here. Save the offer and record the permission on the renewal itself.'

export const renewalRecord=async(db:D1Database,renewalId:string)=>{
 const row=await stmt(db,`SELECT r.account_id AS accountId,r.revision,r.document,r.paperwork,json_extract(a.document,'$.name') AS account,
  a.revision AS accountRevision,json_extract(a.document,'$.noticeDays') AS noticeDays,${movedSinceOffer} AS moved
  FROM buoy_renewals r JOIN buoy_accounts a ON a.id=r.account_id WHERE r.id=?`,renewalId)
  .first<{accountId:string;revision:string;document:string;paperwork:string|null;account:string;accountRevision:string;noticeDays:number|null;moved:number}>()
 insist(row,'Renewal not found.',404)
 return {...row,document:JSON.parse(row.document) as Renewal,paperwork:(row.paperwork?JSON.parse(row.paperwork):{}) as RenewalPaperwork}
}

/** The letter to read, as the address of the page gives it. Opening a page is no write and carries no body. */
export function letterAsked(query:string|undefined){
 try{return object(JSON.parse(query??''))}catch{throw new Problem(400,'Give the letter as a JSON object.')}
}

/** Everything one answer would agree to: the offer, the person and every word. It saves nothing, and refuses what could not be sent.
 * The seal stands for all of it, so an answer to anything else is no answer. */
export async function readOfferLetter(env:Bindings,actor:Actor,renewalId:string,input:Record<string,unknown>){
 requirePerson(actor,true)
 insist(Object.keys(input).every(key=>['offer','reference','name','email','template','source'].includes(key)),'Give the offer, its reason, the person, the text and how you know they want it.')
 const db=env.DB,row=await renewalRecord(db,renewalId),{document}=row
 const offer=renewalOffer(input.offer,input.reference,document.currency,await offerBasis(db,document))
 insist(offer.decision==='offer','This page only offers another term.')
 insist(await stmt(db,stillOpen,renewalId,row.revision,now().slice(0,10)).first(),'This renewal is closed, or this customer asked for no more messages.',409)
 const {name,email,template,source,other}=await messagePermission(db,renewalId,{name:input.name,email:input.email,template:input.template,source:input.source})
 const route=await outreachRoute(env,'renewals')
 insist(route.ready,route.reason??'',409)
 insist(route.route==='mail',RECEIVER,409)
 const text=route.templates[template]
 insist(text,'The owner has not approved the '+template+' text.',409)
 insist(namesOffer(text),REVIEW,409)
 const given=offerValues(text,offer,document)
 if('missing' in given)throw new Problem(409,given.missing)
 const content=fillEmailDraft(text,{name:row.account,renewalDate:document.renewalDate},{name},given.values)
 const letter={account:row.account,offer:{...offer,...offerWorth(offer)!},replaces:offerView(row.paperwork),
  person:{name,email},source,template,templateRevision:text.revision,words:shownMessage(content,true),sender:env.MAIL_FROM??null,
  first:other?{contact:other.contact,day:other.requestedAt.slice(0,10)}:null}
 return {letter,revision:row.revision,seal:await digest(JSON.stringify([renewalId,row.revision,letter]))}
}
export type OfferLetter=Awaited<ReturnType<typeof readOfferLetter>>

export const sameOffer=(saved:RenewalPaperwork['offer'],offer:Omit<OfferLetter['letter']['offer'],'arrMinor'|'termMinor'>):saved is SavedOffer=>saved?.decision==='offer'
 &&(['currency','amountMinor','frequency','months','firstDay','reference'] as const).every(key=>saved[key]===offer[key])&&JSON.stringify(saved.quantities)===JSON.stringify(offer.quantities)

/** One answer to one letter: the offer is saved, this person may get this message, and it goes out as it was read. */
export async function sendOfferLetter(env:Bindings,actor:Actor,renewalId:string,{seal,...input}:Record<string,unknown>){
 const db=env.DB,{letter,revision,seal:current}=await readOfferLetter(env,actor,renewalId,input),{person,template}=letter
 insist(seal===current,'Something here changed since you opened this page. Nothing was saved or sent. Read it again below, then answer.',409)
 const before=await renewalRecord(db,renewalId)
 // An offer saved before the dates were corrected counts as none, so the same words are saved again for the new dates.
 if(before.moved||!sameOffer(before.paperwork.offer,letter.offer))
  await saveRenewalPaperwork(db,actor,renewalId,{revision,item:'offer',value:input.offer,reference:input.reference})
 let result
 try{
  const {contactId}=await permitRenewalMessage(db,actor,renewalId,{...person,template,source:letter.source})
  const saved=await renewalRecord(db,renewalId),contact=await stmt(db,'SELECT revision FROM buoy_customer_people WHERE id=?',contactId).first<string>('revision')
  const message=[env,renewalId,saved.revision,contact!,template,letter.templateRevision] as const
  // The last look at what leaves. It is the text that was read, or nothing.
  const {mail}=await outreachPreview(...message)
  insist(mail?.text===letter.words&&mail.to===person.email,'The message is no longer the one you read.',409)
  result=(await sendOutreach(env,actor,...message.slice(1) as [string,string,string,typeof template,string])).result
 }catch(error){
  // The message was handed over. Only its outcome is missing from the record.
  if(error instanceof OutcomeUnsaved){
   console.error('Offer message outcome not saved',error.name)
   return {to:person,status:'unconfirmed' as const,reason:null,next:nextStepFor('unconfirmed','mail',null)}
  }
  // The offer stands by now. Say so, instead of a refusal that reads as if nothing had happened.
  if(isConflict(error))return {to:person,status:'not-sent' as const,reason:error instanceof Problem?error.message:'The renewal changed at the same moment. Open this page again.',next:null}
  throw error
 }
 const next=result.status!=='accepted'?'next' in result?result.next:null
  :await recordSent(db,actor,renewalId,result.deliveryId)?null:'Buoy could not note on the renewal that the offer went out, so record that there yourself. Do not send it again.'
 return {to:person,status:result.status,reason:'reason' in result?result.reason:null,next}
}

/** The accepted message is the evidence that the offer went out. A second one leaves the first day as it stands.
 * The message has left by now, so no failure here may read as one that was never sent. */
async function recordSent(db:D1Database,actor:Actor,renewalId:string,deliveryId:string){
 try{
  const {revision,paperwork:{offer}}=await renewalRecord(db,renewalId)
  if(offer?.decision==='offer'&&offer.sent)return true
  await saveRenewalPaperwork(db,actor,renewalId,{revision,item:'offerSent',value:now().slice(0,10),reference:'Message '+deliveryId})
  return true
 }catch(error){
  if(!isConflict(error))console.error('Sent offer not noted on the renewal',error instanceof Error?error.name:'Error')
  return false
 }
}
export type LetterAnswer=Awaited<ReturnType<typeof sendOfferLetter>>
/** What one answer did, for the person who pressed. */
export const letterTold=({to,status,reason,next}:LetterAnswer)=>({accepted:`Offer saved, and the message to ${to.name} was handed to the mail service. ${next??''}`,
 unconfirmed:`Offer saved. Nobody can say whether the message to ${to.name} left, and Buoy does not repeat it. ${next??''}`,
 refused:`Offer saved, but the mail service refused the message to ${to.name}. ${next??reason??''}`,
 'not-sent':`Offer saved, but nothing was sent to ${to.name}. ${reason}`}[status as 'accepted'|'unconfirmed'|'refused'|'not-sent']).trim()
