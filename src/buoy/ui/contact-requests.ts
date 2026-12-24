import type {contactRequests,OwnRequest} from '../outreach/requests'
import {apiCall} from './actions'
import {button,clock,date,escape,form,hidden,pathId,section,textarea,valueOf} from './html'
import type {Api,Fields} from './types'

export const contactAnswered='contact-answered'
export const contactAnsweredMessage='Request marked as answered.'
type Page=Awaited<ReturnType<typeof contactRequests>>
const waiting=(count:number)=>count===1?'1 customer asked you to get in touch and is waiting.':count+' customers asked you to get in touch and are waiting.'
export const readContactRequests=(api:Api,request:Request,accountId?:string)=>
 apiCall<Page>(api,request,'/api/buoy/contact-requests'+(accountId===undefined?'':'?accountId='+encodeURIComponent(accountId)))

const ownerLine=({owner}:OwnRequest)=>owner===undefined?'':
 '<p>'+(!owner?'Nobody owns this account.':owner.active?'Account owner: '+escape(owner.name):'The account owner, '+escape(owner.name)+', is no longer active.')+'</p>'

/** Customers who asked for contact, on every account this person may work on or read, whoever owns it. */
export function contactRequestsPanel({requests,omitted}:Page,path:string,fields?:Fields,onAccount=false){
 if(!requests.length)return ''
 const rows=requests.map(row=>{
  const mine=fields?.action===contactAnswered&&fields.requestId===row.id?fields:undefined
  const answer=row.canAnswer
   ?form(contactAnswered+'-'+row.id,path,hidden('action',contactAnswered)+hidden('requestId',row.id)+hidden('askedAt',row.askedAt)
     +textarea('done','What you did',valueOf(mine,'done'),true,'maxlength="500"')+button('Mark as answered')).replace(' data-draft','')
   :'<p>The account’s owner, or an owner or administrator of Buoy, can mark this as answered.</p>'
  const name=onAccount?'':`<a href="/app/accounts/${pathId(row.accountId)}">${escape(row.accountName)}</a> · `
  return `<li class="record"><h3>${name}Asked ${date(row.askedAt)}, ${clock(row.askedAt)}</h3>
   <p>${row.contactName===undefined?'':row.contactName===null?'The contact is no longer linked to this account. ':escape(row.contactName)+'. '}Answered a ${row.message} message.</p>
   ${ownerLine(row)}${row.stopped?'<p><strong>No more messages:</strong> ' + (row.contactName==null?'Do not write. Ask the account team to review this request.':'Phone or meet them, do not write.')+'</p>':''}${answer}</li>`
 }).join('')
 return section('Customers who asked you to get in touch',`<p>Check that the request is still open and who made it before acting. If the name is missing, do not guess. Record what you did. Neither the request nor the mark gives permission to send a message.</p>
  <ul class="records">${rows}</ul>${omitted?'<p>'+omitted+' more are waiting. The longest wait comes first.</p>':''}`,'contact-requests')
}
/** One line on the first page, so a request on an account without an owner is not only found by chance. */
export const contactRequestsNotice=({requests,omitted}:Page)=>requests.length
 ?`<p class="notice"><a href="/app/notifications#contact-requests">${escape(waiting(requests.length+omitted))}</a></p>`:''
