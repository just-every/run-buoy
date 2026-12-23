import {majorAmount} from '../currencies'
import {quantityText,type SavedOffer} from '../renewals/offer-match'
import {offerHref} from '../renewals/judged'
import type {LetterAnswer,OfferLetter} from '../outreach/offer-letter'
import {ApiError,apiCall} from './actions'
import {button,date,disclosure,escape,form,hidden,money,section} from './html'
import {offerInputs,typedOffer} from './offer-inputs'
import {messageInputs,permissionInput} from './renewal-permission'
import {termText,type RenewalPage} from './renewals'
import {canManage,type Api,type Fields,type State} from './types'

export const letterPath='/app/renewals/letter'
const given=['renewal','amount','frequency','months','firstDay','quantities','reference','person','name','email','template','source']

/** The answers of one letter as the record takes them. The same words are read before and sent after the answer. */
const letterInput=(fields:Fields)=>({offer:typedOffer(fields),reference:fields.reference,...permissionInput(fields)})
export async function answerLetter(send:<T>(url:string,body:unknown)=>Promise<T>,fields:Fields){
 const {to,status,reason,next}=await send<LetterAnswer>('/api/buoy/renewals/'+encodeURIComponent(fields.renewal??'')+'/letter',{...letterInput(fields),seal:fields.seal})
 const told={accepted:`Offer saved, and the message to ${to.name} was handed to the mail service. ${next??''}`,
  unconfirmed:`Offer saved. Nobody can say whether the message to ${to.name} left, and Buoy does not repeat it. ${next??''}`,
  refused:`Offer saved, but the mail service refused the message to ${to.name}. ${next??reason??''}`,
  'not-sent':`Offer saved, but nothing was sent to ${to.name}. ${reason}`}[status as 'accepted'|'unconfirmed'|'refused'|'not-sent']
 return {redirect:offerHref(fields.renewal??''),message:told.trim()}
}

const months=(count:number)=>count+(count===1?' month':' months')
type Shown=Pick<SavedOffer,'amountMinor'|'frequency'|'months'|'currency'|'firstDay'|'quantities'>&{termMinor?:number;arrMinor?:number}
const offered=(offer:Shown)=>`<strong>${money(offer.termMinor!,offer.currency)} for ${months(offer.months)}</strong>`
 +(offer.frequency==='monthly'?`, at ${money(offer.amountMinor,offer.currency)} per month`:'')
 +`. The yearly rate is ${money(offer.arrMinor!,offer.currency)}.${offer.quantities?`<br>For ${escape(quantityText(offer.quantities))}`:''}${offer.firstDay?`<br>From ${date(offer.firstDay)}`:''}`

function letterView({letter,seal}:OfferLetter,renewal:RenewalPage['records'][number],fields:Fields){
 const {offer,person,first,replaces}=letter,saved=replaces?.decision==='offer'?offered(replaces as Shown):replaces?'Do not offer another term':''
 return section('Offer to '+letter.account,`<p>Read this once and answer once. Nothing is saved or sent yet.</p><dl>
  <dt>What you offer</dt><dd>${offered(offer)}<br>${escape(offer.reference)}</dd>
  <dt>Today</dt><dd>${escape(termText(renewal))}. Last covered day ${date(renewal.renewalDate)}${renewal.noticeDeadline?`, last day to give notice ${date(renewal.noticeDeadline)}`:''}.</dd>
  ${saved?`<dt>Replaces your saved decision</dt><dd>${saved}<br>${escape(replaces!.reference)}</dd>`:''}
  <dt>Who gets it</dt><dd><strong>${escape(person.name)}</strong> · ${escape(person.email)}${first?`<br>The first message about this renewal went to ${escape(first.contact??'somebody else')} on ${date(first.day)}. This is the second and last one.`:''}</dd>
  <dt>How you know they want it</dt><dd>${escape(letter.source)}</dd>
  <dt>Sent from</dt><dd>${escape(letter.sender??'Not set')}</dd></dl>
  <h3>Every word they read</h3><blockquote>${escape(letter.words).replaceAll('\n','<br>')}</blockquote>`
  +form('offer-letter',letterPath,hidden('action','offer-letter')+given.filter(name=>fields[name]).map(name=>hidden(name,fields[name])).join('')+hidden('currency',offer.currency)+hidden('seal',seal)
   +button('Save this offer and send this message')).replace(' data-draft','')
  +'<p>Your answer saves the offer, records that this person may get this message, and sends it once. The customer has agreed to nothing by it. Their answer is recorded separately.</p>','offer-letter')
}

/** One page on which the owner reads the offer, the person, the words and the sum, and answers once. An agent fills in the link. */
export async function offerLetterPage(api:Api,request:Request,state:State,posted?:Fields){
 if(!canManage(state))return section('Offer to a customer','<p>Only the owner or an administrator can offer another term.</p>')
 const asked:Fields=posted??Object.fromEntries(new URL(request.url).searchParams)
 const renewal=(await apiCall<RenewalPage>(api,request,'/api/buoy/renewals')).records.find(record=>record.id===asked.renewal)
 if(!renewal||renewal.outcome)return section('Offer to a customer','<p>This renewal is not open. <a href="/app/renewals">Open the renewal pipeline</a></p>')
 const {currency}=renewal,saved=renewal.offer?.decision==='offer'?renewal.offer:undefined,minor=/^\d{1,15}$/.test(asked.amountMinor??'')?majorAmount(Number(asked.amountMinor),currency):undefined
 const fields:Fields={...asked,currency,...(asked.amount===undefined&&minor!==undefined?{amount:String(minor)}:{})}
 const complete=['amount','frequency','months','reference','template','source'].every(name=>fields[name]?.trim())&&!!(fields.person||fields.name?.trim()&&fields.email?.trim())
 let body='',reason=''
 if(complete)try{
  body=letterView(await apiCall<OfferLetter>(api,request,'/api/buoy/renewals/'+encodeURIComponent(renewal.id)+'/letter?letter='+encodeURIComponent(JSON.stringify(letterInput(fields)))),renewal,fields)
 }catch(caught){
  if(caught instanceof ApiError&&caught.status>=500)throw caught
  reason=caught instanceof Error?caught.message:''
 }
 const account=state.accounts.find(a=>a.id===renewal.accountId)
 if(!body)body=section('Offer to '+(account?.name??renewal.name),reason?`<p role="alert">This cannot be sent as it stands. ${escape(reason)}</p><p>You can still <a href="${escape(offerHref(renewal.id))}">save the offer alone</a>.</p>`
  :'<p>Fill in the offer, the person and the text. The next page shows everything together, with every word. Nothing is saved or sent before you answer there.</p>','offer-letter')
 return body+disclosure(complete?'Change something first':'The offer and the person','Showing it again saves nothing and sends nothing.',
  `<form id="offer-letter-edit" method="get" action="${letterPath}">${hidden('renewal',renewal.id)}${offerInputs(fields,saved,renewal,saved?.reference,true)}${messageInputs(account,fields)}${button('Show me the whole message')}</form>`,'offer-letter-editor',!complete||!!reason)
}
