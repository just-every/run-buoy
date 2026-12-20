import type {Bindings} from '../../auth.server'
import type {ToolContext,ToolDefinition} from '../../modules/agent-door/index.ts'
import {completePrivateTask,privateTask} from '../task-completion'
import {permitted} from './account'
import {nativeCall} from './native'
import {refusal} from './refusal'
import {identifier,objectSchema,string} from './schema'

export function taskCompletionTool(env:Bindings):ToolDefinition{
 const db=env.DB,scope='task.complete'
 const admit=async(args:Record<string,unknown>,ctx:ToolContext,replay=false)=>{
  const {actor,account}=await permitted(env,ctx,scope,String(args.accountId))
  // A successful replay reads a receipt after the write consumed the open
  // task and revision. Still require live rights and the same retained source.
  if(!replay&&account.revision!==args.accountRevision)throw refusal('revision_conflict')
  return {actor,account}
 }
 const target=async(args:Record<string,unknown>,ctx:ToolContext,replay=false)=>{
  const {actor,account}=await admit(args,ctx,replay)
  const task=await privateTask(db,actor,account.id,String(args.taskId),replay)
  return {kind:'task',id:task.id}
 }
 const fields={accountId:identifier,accountRevision:string,taskId:identifier,outcome:{...string,maxLength:500,pattern:'\\S'},evidence:{...string,pattern:'\\S'}}
 return {
  name:'buoy.task.complete',scope,title:'Complete your private follow-up',
  description:'Record an internal outcome and evidence for one private task you created. Inspect the current account revision and completableTaskIds first. No approval, outreach, renewal or ARR change.',
  readOnly:false,classes:['standard'],clauses:['PLAY-002','AGENT-001','SURFACE-002'],untrusted:true,
  inputSchema:objectSchema(fields,Object.keys(fields)),
  outputSchema:objectSchema({id:identifier,accountId:identifier,status:{const:'completed'},completedAt:string},['id','accountId','status','completedAt']),
  target:(args,ctx)=>nativeCall(()=>target(args,ctx)),
  classify:(args,ctx,completed)=>nativeCall(async()=>{
   await target(args,ctx,!!completed)
   return [{class:'standard',facts:{measure:1}}]
  }),
  summary:args=>({target:{id:String(args.taskId)},items:['Complete private task','Account '+args.accountId,
   'Revision '+args.accountRevision,'Outcome '+args.outcome,'Evidence '+args.evidence]}),
  run:(args,ctx)=>nativeCall(async()=>{
   const {actor,account}=await admit(args,ctx)
   return {result:await completePrivateTask(db,actor,account.id,account.revision,String(args.taskId),args)}
  }),
 }
}
