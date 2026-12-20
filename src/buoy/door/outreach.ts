import {refusal} from './refusal'
import type {Bindings} from '../../auth.server'
import {type ToolContext,type ToolDefinition} from '../../modules/agent-door/index.ts'
import {templates,type Template} from '../outreach/receiver'
import {sendOutreach} from '../outreach/send'
import {nativeActor,nativeCall} from './native'
import {identifier,objectSchema} from './schema'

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
  description:'Request one consented template through the configured receiver for a current at-risk contract renewal. Use the revision and permitted template from its renewal resource. Acceptance is a handoff. Read the resource again for a response and approved decision.',
  inputSchema:objectSchema({renewalId:identifier,renewalRevision:identifier,contactRevision:identifier,template},['renewalId','renewalRevision','contactRevision','template']),
  outputSchema:objectSchema({deliveryId:identifier,renewalId:identifier,template,status:{enum:['accepted','http-error','unconfirmed']}},['deliveryId','renewalId','template','status']),
  classify:(_args,ctx)=>nativeCall(async()=>{await operator(ctx);return [{class:'external',facts:{measure:1,counterparty:'known'}}]}),
  target:args=>({kind:'renewal',id:String(args.renewalId)}),
  summary:args=>({target:{id:String(args.renewalId)},items:['One renewal '+args.template,'Revision '+args.renewalRevision,'Contact revision '+args.contactRevision]}),
  run:(args,ctx)=>nativeCall(async()=>({result:await sendOutreach(env,await operator(ctx),String(args.renewalId),String(args.renewalRevision),String(args.contactRevision),args.template as Template)})),
 }
}
