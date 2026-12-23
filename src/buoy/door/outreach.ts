import {refusal} from './refusal'
import type {Bindings} from '../../auth.server'
import {ToolRefusal,type ToolContext,type ToolDefinition} from '../../modules/agent-door/index.ts'
import {outreachRoute} from '../outreach/mail'
import {templates,type Template} from '../outreach/receiver'
import {outreachPreview,sendOutreach} from '../outreach/send'
import {nativeActor,nativeCall} from './native'
import {identifier,objectSchema,string} from './schema'

// The owner's own route setting names the kind. A yes to words read here
// does not cover words that only the company's receiver knows.
const kinds={mail:'buoy.outreach.mail',receiver:'buoy.outreach.receiver',none:null} as const

export function outreachTool(env:Bindings):ToolDefinition{
 const scope='outreach.send'
 const operator=async(ctx:ToolContext)=>{
  const {actor}=await nativeActor(env,ctx,scope,true)
  if(!['owner','admin'].includes(actor.role))throw refusal('native_authority_refused')
  return actor
 }
 const template={enum:[...templates]}
 return {
  name:'buoy.outreach.send',title:'Send a renewal check-in',scope,readOnly:false,classes:['external'],clauses:['AGENT-003','EMAIL-002','SURFACE-002'],
  description:'Send one approved check-in to a permitted contact on a current contract renewal that is at risk or has a saved offer. Read outreach in its renewal resource first: route says whether this installation’s mail service or the company’s receiver carries it, and why it is not ready. Copy the revision, contactRevision and template, and on the mail route templateRevision. The subject and body there are the exact words the contact would read. Accepted means taken for delivery, not arrived or read. Any other status comes with next: do what it says. Never repeat an unconfirmed request, and never write again to someone who asked for no more. Read the resource again for a response and approved decision.',
  inputSchema:objectSchema({renewalId:identifier,renewalRevision:identifier,contactRevision:identifier,template,templateRevision:identifier},['renewalId','renewalRevision','contactRevision','template']),
  outputSchema:objectSchema({deliveryId:identifier,renewalId:identifier,template,status:{enum:['accepted','refused','http-error','unconfirmed']},route:{enum:['mail','receiver']},reason:string,next:string},['deliveryId','renewalId','template','status']),
  classify:(_args,ctx)=>nativeCall(async()=>{await operator(ctx);return [{class:'external',facts:{measure:1,counterparty:'known'}}]}),
  target:args=>({kind:'renewal',id:String(args.renewalId)}),
  standing:{
   words:{
    'buoy.outreach.mail':'Agents may send the renewal check-in and review texts you approved under Customer messages through this installation’s mail service, once per renewal, to a contact your staff recorded permission for.',
    'buoy.outreach.receiver':'Agents may have your company’s own receiver send its renewal check-in or review, once per renewal, to a contact your staff recorded permission for. Buoy cannot show the receiver’s words.',
   },
   kind:()=>nativeCall(async()=>kinds[(await outreachRoute(env,'renewals')).route]),
  },
  // A person reads whom the message is for and, on the mail route, the address
  // and every word that leaves. Erasure finds the contact by the ID in the first item.
  summary:args=>nativeCall(async()=>{
   const {account,contact,contactId,mail}=await outreachPreview(env,String(args.renewalId),String(args.renewalRevision),String(args.contactRevision),args.template as Template,args.templateRevision)
   return {target:{id:String(args.renewalId),name:contact+' at '+account},...(mail?{recipients:[mail.to],text:mail.text}:{}),
    items:['One renewal '+args.template+' ('+contactId+')',mail?'Sent by this installation’s mail service':'Your company’s receiver looks up the address and writes the words. Buoy cannot show them.']}
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const {result,refused}=await sendOutreach(env,await operator(ctx),String(args.renewalId),String(args.renewalRevision),String(args.contactRevision),args.template as Template,args.templateRevision,ctx.standing)
   // The mail service proved that nothing left. A request a person approved ends
   // as refused, so no lasting yes begins with a message that never went. A used-up
   // sending limit ends by itself: the yes stays, and next says when to send again.
   if(refused&&ctx.approvers.length)throw new ToolRefusal('message_refused','The mail service refused this message.',{deliveryId:result.deliveryId,reason:result.reason,next:result.next})
   return {result}
  }),
 }
}
