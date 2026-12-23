import type {Bindings} from '../../auth.server'
import type {ToolContext,ToolDefinition} from '../../modules/agent-door/index.ts'
import {checkPipelineUpdate,forecasts,pipelineScope} from '../renewals/pipeline'
import {nativeActor,nativeCall} from './native'
import {refusal} from './refusal'
import {renewalUri} from './resources'
import {identifier,objectSchema,string} from './schema'

const changes={
 stage:{...string,maxLength:100},forecast:{enum:forecasts},
 riskReasons:{type:'array',maxItems:20,items:{...string,pattern:'\\S'}},
}
const receipt={renewalId:identifier,renewalRevision:string,accountRevision:string}
const fields={...receipt,accountId:identifier,sourceVersionId:identifier,settingsRevision:string,
 pipeline:objectSchema(changes,Object.keys(changes))}
const sent={sentOn:{...string,pattern:'^\\d{4}-\\d{2}-\\d{2}$'},reference:{...string,maxLength:1000,pattern:'\\S'}}

export function pipelineTool(env:Bindings):ToolDefinition{
 const admit=(args:Record<string,unknown>,ctx:ToolContext,replay=false)=>nativeCall(async()=>{
  if(ctx.door!=='mcp'||!ctx.consent||!ctx.idempotencyKey)throw refusal('insufficient_scope')
  const {actor}=await nativeActor(env,ctx,pipelineScope,true)
  return checkPipelineUpdate(env.DB,actor,args,replay?ctx.idempotencyKey:undefined)
 })
 return {
  name:'buoy.'+pipelineScope,scope:pipelineScope,title:'Update an assigned renewal pipeline',
  description:'Use renewals.list and read the renewal resource for pipelineUpdate, source and revisions. Replace the configured stage, forecast and risk reasons on one open renewal assigned with its account to the sponsoring owner or administrator. When nobody owns the account or renewal yet, buoy.account.save with owner set to sponsor assigns both. Keep not-judged until there is evidence for a forecast. At-risk requires a reason. Once the owner’s saved offer went to the customer, add offerSent with the day and what shows it, such as the message ID. It sends nothing, and until an answer is recorded everyone reads that there is none yet. No reassignment, outcome, terms, billing or contact.',
  readOnly:false,classes:['standard'],clauses:['RENEW-001','AGENT-003','SURFACE-002'],untrusted:true,
  inputSchema:objectSchema({...fields,offerSent:objectSchema(sent,Object.keys(sent))},Object.keys(fields)),outputSchema:objectSchema(receipt,Object.keys(receipt)),
  target:async(args,ctx)=>(await admit(args,ctx)).target,
  classify:async(args,ctx,completed)=>{
   await admit(args,ctx,!!completed)
   return [{class:'standard',facts:{measure:1}}]
  },
  summary:async(args,ctx)=>{
   const {target,changes,sent}=await admit(args,ctx)
   return {target:{id:target.id},items:['Internal renewal pipeline only','Account '+args.accountId,
    'Account revision '+args.accountRevision,'Renewal revision '+args.renewalRevision,
    'Source '+args.sourceVersionId,'Settings '+args.settingsRevision,'Stage '+changes.stage,'Forecast '+changes.forecast,
    ...changes.riskReasons.map(reason=>'Risk reason '+reason),...(sent?[`Offer sent to the customer on ${sent.sentOn}: ${sent.reference}`]:[])]}
  },
  run:(args,ctx)=>nativeCall(async()=>{
   const checked=await admit(args,ctx)
   const result=await checked.save()
   const resources=ctx.scopes.includes('renewals.list')?[{uri:renewalUri(result.renewalId),name:'Renewal evidence'}]:[]
   return {result,resources}
  }),
 }
}
