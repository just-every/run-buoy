import type {Bindings} from '../../auth.server'
import type {JsonSchemaObject,ToolContext,ToolDefinition} from '../../modules/agent-door/index.ts'
import {STOP_CALLS,STOP_SCOPES} from '../outreach/company-stops'
import {readCompanyStops,takeStops} from '../outreach/stops'
import {nativeActor,nativeCall} from './native'
import {refusal} from './refusal'

type Args=Record<string,unknown>
/** Who said stop, carried between the company's tools. Taking a stop only ever holds mail back, so no person is asked. */
export function stopTools(env:Bindings):ToolDefinition[]{
 const admit=async(ctx:ToolContext,call:'read'|'take')=>{
  const {actor}=await nativeActor(env,ctx,STOP_SCOPES[call],call==='take')
  if(!['owner','admin'].includes(actor.role))throw refusal('native_authority_refused')
  return actor
 }
 const tool=(call:'read'|'take')=>{
  const {title,description,input,output}=STOP_CALLS[call]
  return {name:'buoy.stops.'+call,scope:STOP_SCOPES[call],title,description,classes:['standard' as const],clauses:['EMAIL-002','SURFACE-002'],untrusted:true,
   inputSchema:input as unknown as JsonSchemaObject,outputSchema:output as unknown as JsonSchemaObject,
   target:(_args:Args,ctx:ToolContext)=>nativeCall(async()=>{await admit(ctx,call);return {kind:'stops',id:'company'}}),
   classify:(_args:Args,ctx:ToolContext)=>nativeCall(async()=>{await admit(ctx,call);return [{class:'standard' as const,facts:{measure:1}}]})}
 }
 return [{...tool('read'),readOnly:true,
  run:(args,ctx)=>nativeCall(async()=>{await admit(ctx,'read');return {result:await readCompanyStops(env.DB,args.since as string|undefined)}}),
 },{...tool('take'),readOnly:false,
  // The addresses stay out of the approval and audit records.
  summary:args=>({target:{id:'company'},items:['Write no more to '+(args.stops as unknown[]).length+' people who said stop elsewhere']}),
  run:(args,ctx)=>nativeCall(async()=>({result:await takeStops(env,await admit(ctx,'take'),args as {stops:unknown[];since?:string})})),
 }]
}
