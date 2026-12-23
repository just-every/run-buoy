import {refusal} from './refusal'
import type {Bindings} from '../../auth.server'
import {ToolRefusal,type ToolContext,type ToolDefinition} from '../../modules/agent-door/index.ts'
import {templates,type Template} from '../outreach/receiver'
import {kinds,outreachKind,outreachPreview,sendOutreach} from '../outreach/send'
import {nativeActor,nativeCall} from './native'
import {identifier,objectSchema,string} from './schema'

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
  description:'Send one approved check-in to a permitted contact on a current contract renewal that is at risk or has a saved offer. Read outreach in its renewal resource first: route says whether this installation’s mail service or the company’s receiver carries it, and why it is not ready. Copy the revision, contactRevision and template, and on the mail route templateRevision. The subject and body there are the exact words the contact would read. Accepted means taken for delivery, not arrived or read. When next comes with the result, do what it says. Never repeat an unconfirmed request, and never write again to someone who asked for no more. A renewal gets one message, and at most a second one to another person there whose permission staff recorded after the first. Take that person’s entry in permissions: blocked says when it does not count. Read the resource again for a response and approved decision.',
  inputSchema:objectSchema({renewalId:identifier,renewalRevision:identifier,contactRevision:identifier,template,templateRevision:identifier},['renewalId','renewalRevision','contactRevision','template']),
  outputSchema:objectSchema({deliveryId:identifier,renewalId:identifier,template,status:{enum:['accepted','refused','http-error','unconfirmed']},route:{enum:['mail','receiver']},reason:string,next:string},['deliveryId','renewalId','template','status']),
  classify:(_args,ctx)=>nativeCall(async()=>{await operator(ctx);return [{class:'external',facts:{measure:1,counterparty:'known'}}]}),
  target:args=>({kind:'renewal',id:String(args.renewalId)}),
  // The owner's own route setting names the kind. A yes to words read here does not cover
  // words that only the company's receiver knows, and a yes to first messages covers no second one.
  standing:{
   words:{
    [kinds.mail.first]:'Agents may send the renewal check-in and review texts you approved under Customer messages through this installation’s mail service, once per renewal, to a contact your staff recorded permission for.',
    [kinds.receiver.first]:'Agents may have your company’s own receiver send its renewal check-in or review, once per renewal, to a contact your staff recorded permission for. Buoy cannot show the receiver’s words.',
    [kinds.mail.second]:'Agents may send a second message about a renewal through this installation’s mail service, in the texts you approved under Customer messages. It goes only to another person at that customer for whom your staff recorded permission after the first message. Nobody gets two, and there is no third.',
    [kinds.receiver.second]:'Agents may have your company’s own receiver send a second message about a renewal. It goes only to another person at that customer for whom your staff recorded permission after the first message. Nobody gets two, and there is no third. Buoy cannot show the receiver’s words.',
   },
   kind:args=>nativeCall(()=>outreachKind(env,String(args.renewalId))),
  },
  // A person reads whom the message is for and, on the mail route, the address
  // and every word that leaves. Erasure finds the contact by the ID in the first item, and
  // who had the first message by the ID in the third.
  summary:args=>nativeCall(async()=>{
   const {account,contact,contactId,mail,first}=await outreachPreview(env,String(args.renewalId),String(args.renewalRevision),String(args.contactRevision),args.template as Template,args.templateRevision)
   return {target:{id:String(args.renewalId),name:contact+' at '+account},...(mail?{recipients:[mail.to],text:mail.text}:{}),
    items:['One renewal '+args.template+' ('+contactId+')',mail?'Sent by this installation’s mail service':'Your company’s receiver looks up the address and writes the words. Buoy cannot show them.',
     ...(first?['This is the second message about this renewal. The first was '+first.status+' on '+first.day+' for '+first.contact+' ('+first.contactId+')']:[])]}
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
