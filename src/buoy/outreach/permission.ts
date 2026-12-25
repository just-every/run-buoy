import {insist,requirePerson,stmt,text,type Actor} from '../core'
import {addressKey,nameKey,plainAddress} from '../migrate/addresses'
import {savePerson} from '../people/records'
import {savePersonField,savePersonValues} from '../people/fields'
import {peopleImage} from '../people/snapshot'
import {accountStop} from './mail'
import {templates,type Template} from './receiver'
import {stopKeys,stopWords} from './stops'
import {messagesAbout,samePerson} from './turns'

const fields=[['email','Email address'],['renewal_outreach','Permitted renewal and template']] as const
const contactOf=async(db:D1Database,accountId:string,name:string,email:string)=>(await peopleImage(db)).value.records
 .find(person=>person.kind==='contact'&&person.accountIds.includes(accountId)&&(person.manual?.email===email||person.name===name&&!person.manual?.email))

/** Who may get which text, once every reason against it is answered. It records nothing. */
export async function messagePermission(db:D1Database,renewalId:string,input:Record<string,unknown>){
 insist(Object.keys(input).every(key=>['name','email','template','source'].includes(key)),'Give the name, the address, the text and how you know.')
 const name=text(input.name,'Contact name',200),source=text(input.source,'How you know that this person wants the message',1000)
 const email=plainAddress(input.email),template=input.template as Template
 insist(email,'Enter one email address, with nothing else.')
 insist(templates.includes(template),'Choose the check-in or the review text.')
 const renewal=await stmt(db,"SELECT account_id AS accountId,json_extract(document,'$.outcome') AS outcome FROM buoy_renewals WHERE id=?",renewalId).first<{accountId:string;outcome:string|null}>()
 insist(renewal,'Renewal not found.',404)
 insist(!renewal.outcome,'The customer’s answer is already recorded.',409)
 const {accountId}=renewal,{turn,other,used}=await messagesAbout(db,renewalId),known=await contactOf(db,accountId,name,email)
 const instead=used.some(message=>message.response==='stop')
  ?'A customer opted out on this renewal. Do not write or act on a withdrawn request.'
  :'Phone only if the person still wants a call. Check current requests and stops on the account.'
 const went=used.map(message=>message.requestedAt.slice(0,10)+(message.contact?' to '+message.contact:'')).join(' and on ')
 insist(turn,`${used.length>2?'More than two':'Two'} messages about this renewal went out, on ${went}. Buoy sends no third. ${instead}`,409)
 if(other){
  insist(other.contactId,`A message about this renewal went out on ${went}, and the record of the person who had it is gone. Buoy cannot tell whether that was ${name}. ${instead}`,409)
  insist(!samePerson(accountId,other,{contactId:known?.id,name,addressHash:addressKey(email)}),
   `The message about this renewal went out on ${went}. Nobody gets two: a second one can only go to another person there. ${instead}`,409)
 }
 // The record may hold another name than the one given here. A stop under either is theirs.
 const said=await stopWords(db,[...stopKeys(email),nameKey(accountId,name),...(known?[nameKey(accountId,known.name)]:[])],known?.id)
 insist(!said,name+' asked for no mail. Do not write. Check the account for any separate request for contact. '+said,409)
 // One stop as an answer to a message holds every message to the customer, so this permission could never be used.
 const held=await accountStop(db,accountId)
 insist(!held,'Nobody at this customer can get this message. '+held,409)
 // Saving values names one account as the source of all of them.
 insist(!known||known.accountIds.length===1,'This person belongs to several customers. Record the permission under Customer contacts and users.',409)
 // A contact who is there already keeps the name on record, and the message uses it.
 return {accountId,name:known?.name??name,email,template,source,other}
}

/** One named customer contact may get one renewal text, and after it one other person may get
 * the second. It records the same contact, address and permission values as Customer contacts
 * and users, and sends nothing. */
export async function permitRenewalMessage(db:D1Database,actor:Actor,renewalId:string,input:Record<string,unknown>){
 requirePerson(actor)
 const {accountId,name,email,template,source,other}=await messagePermission(db,renewalId,input)
 // Each step can be repeated: a definition or contact that is there already is kept.
 const {definitions}=(await peopleImage(db)).value
 for(const [key,label] of fields)if(!definitions.some(field=>field.key===key))await savePersonField(db,actor,{key,label,type:'text'})
 if(!await contactOf(db,accountId,name,email))await savePerson(db,actor,{kind:'contact',name,accountIds:[accountId],source})
 let person=(await contactOf(db,accountId,name,email))!
 const permission=renewalId+':'+template
 // A permission from before the first message does not cover a second one. Saying it again has to leave its own mark.
 if(other&&person.manual?.renewal_outreach===permission){
  const {renewal_outreach:_older,...rest}=person.manual
  await savePersonValues(db,actor,person.id,{revision:person.revision,sourceAccountId:accountId,source,values:{...rest,email}})
  person=(await contactOf(db,accountId,name,email))!
 }
 await savePersonValues(db,actor,person.id,{revision:person.revision,sourceAccountId:accountId,source,
  values:{...person.manual,email,renewal_outreach:permission}})
 return {contactId:person.id,name:person.name,email,template}
}
