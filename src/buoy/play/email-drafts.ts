import {insist,object,text} from '../core'
import type {PersonRow} from '../people/snapshot'
import type {Image} from '../segments/snapshot'

export interface EmailTemplate {subject:string;body:string}

const placeholder=/\{\{\s*([\w.]+)\s*\}\}/g
const fields=['account.name','account.renewalDate','contact.name']

/** Some messages can say more than a playbook draft, such as the offer of their renewal. */
export function emailTemplate(input:unknown,more:readonly string[]=[]):EmailTemplate {
 const template=object(input)
 insist(Object.keys(template).every(key=>key==='subject'||key==='body'),'Use subject and body for the email draft template.')
 const subject=text(template.subject,'Email draft subject template',300),body=text(template.body,'Email draft body template',4000)
 insist(!/[\r\n]/.test(subject),'Use a single line for the email draft subject template.')
 for(const value of [subject,body]){
  const literal=value.replace(placeholder,(_,field)=>{
   insist(fields.includes(field)||more.includes(field),'Choose an available email draft merge field.')
   return ''
  })
  insist(!/\{\{|\}\}/.test(literal),'Use matching double braces around email draft merge fields.')
 }
 return {subject,body}
}

export function draftContacts(image:Image,accountId:string):PersonRow[] {
 return image.people.records.filter(person=>person.kind==='contact'&&person.accountIds.includes(accountId))
}

export function fillEmailDraft(template:EmailTemplate,account:{name:string;renewalDate:string},contact:{name:string},more:Record<string,string>={}):EmailTemplate {
 const values:Record<string,string>={...more,'account.name':account.name,'account.renewalDate':account.renewalDate,'contact.name':contact.name}
 const fill=(value:string)=>value.replace(placeholder,(_,field)=>values[field])
 return {subject:fill(template.subject).replace(/[\r\n]+/g,' '),body:fill(template.body)}
}
