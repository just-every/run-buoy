import {addresses} from '../migrate/addresses'
import {button,disclosure,escape,field,form,hidden,valueOf} from './html'
import type {Fields,State} from './types'

const action='renewal-permission'
/** The person, the text and how you know: the same questions for a permission alone and for an offer that goes out at once. */
export function messageInputs(account:State['accounts'][number]|undefined,mine?:Fields){
 const contacts=(account?.moveIn?.contacts??[]).filter(contact=>contact.email),free=contacts.filter(contact=>contact.mail!=='stopped')
 const stopped=contacts.filter(contact=>contact.mail==='stopped').map(contact=>contact.name)
 // A contact can come over with several addresses. A message goes to one of them.
 const choices=free.flatMap(({name,email})=>addresses(email).map(address=>[name,address]))
 const who=(choices.length
  ?`<label>Person<select name="person"><option value="">Someone else, named below</option>${choices.map(choice=>{
    const value=JSON.stringify(choice)
    return `<option value="${escape(value)}"${mine?.person===value?' selected':''}>${escape(choice[0])} · ${escape(choice[1])}</option>`}).join('')}</select></label>`:'')
  +field('name','Name',valueOf(mine,'name'),'text',!choices.length,'maxlength="200"')+field('email','Email address',valueOf(mine,'email'),'email',!choices.length,'maxlength="254" autocomplete="off"')
 return (stopped.length?`<p>${escape(stopped.join(', '))} asked for no mail and cannot be chosen.</p>`:'')+who
  +`<label>Text<select name="template" required><option value="check-in">Check-in text</option><option value="review"${mine?.template==='review'?' selected':''}>Review text</option></select></label>`
  +field('source','How you know they want it',valueOf(mine,'source'),'text',true,'maxlength="1000"')
}
/** Who may get the message about one renewal, in the words of the people who know the customer. */
export function permissionPanel(path:string,renewalId:string,account:State['accounts'][number]|undefined,fields?:Fields){
 const mine=fields?.action===action?fields:undefined
 return disclosure('Let Buoy write to someone about this renewal','Say who wants the message and how you know. This sends nothing.',
  form(action,path,hidden('action',action)+hidden('renewalId',renewalId)+messageInputs(account,mine)+button('Record permission')).replace(' data-draft','')
  +`<p>The texts and the switch are under <a href="${path}#customer-messages">Customer messages</a>. Your agent sends one message, under your policy, once this renewal is at risk or has a saved offer. If someone else there takes over, record them here after it went out: one second message can go to them. Nobody gets two, and there is no third.</p>`,action,!!mine)
}

export function permissionInput(fields:Fields){
 const [name,email]=fields.person?JSON.parse(fields.person) as string[]:[fields.name,fields.email]
 return {name,email,template:fields.template,source:fields.source}
}
