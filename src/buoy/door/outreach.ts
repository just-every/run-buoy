import {refusal} from './refusal'
import type {Bindings} from '../../auth.server'
import {type ToolContext,type ToolDefinition} from '../../modules/agent-door/index.ts'
import {templates,type Template} from '../outreach/receiver'
import {outreachPreview,sendOutreach} from '../outreach/send'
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
  description:'Send one approved check-in to a permitted contact on a current at-risk contract renewal. Read outreach in its renewal resource first: route says whether this installation’s mail service or the company’s receiver carries it, and why it is not ready. Copy the revision, contactRevision and template, and on the mail route templateRevision. The subject and body there are the exact words the contact would read. Accepted means taken for delivery, not arrived or read. Any other status comes with next: do what it says. Never repeat an unconfirmed request, and never write again to someone who asked for no more. Read the resource again for a response and approved decision.',
  inputSchema:objectSchema({renewalId:identifier,renewalRevision:identifier,contactRevision:identifier,template,templateRevision:identifier},['renewalId','renewalRevision','contactRevision','template']),
  outputSchema:objectSchema({deliveryId:identifier,renewalId:identifier,template,status:{enum:['accepted','refused','http-error','unconfirmed']},route:{enum:['mail','receiver']},reason:string,next:string},['deliveryId','renewalId','template','status']),
  classify:(_args,ctx)=>nativeCall(async()=>{await operator(ctx);return [{class:'external',facts:{measure:1,counterparty:'known'}}]}),
  target:args=>({kind:'renewal',id:String(args.renewalId)}),
  // An approval on the mail route shows and binds the contact and
  // the exact words they would read. Erasure finds the contact in the fourth line.
  summary:args=>nativeCall(async()=>{
   const mail=await outreachPreview(env,String(args.renewalId),String(args.renewalRevision),String(args.contactRevision),args.template as Template,args.templateRevision)
   return {target:{id:String(args.renewalId)},items:['One renewal '+args.template,'Revision '+args.renewalRevision,'Contact revision '+args.contactRevision,
    ...(mail?['Recipient '+mail.contactId,'Sent by this installation’s mail service with an opt-out link',mail.subject,mail.body]:[])]}
  }),
  run:(args,ctx)=>nativeCall(async()=>({result:await sendOutreach(env,await operator(ctx),String(args.renewalId),String(args.renewalRevision),String(args.contactRevision),args.template as Template,args.templateRevision)})),
 }
}
