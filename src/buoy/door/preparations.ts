import type {Bindings} from '../../auth.server'
import type {ToolContext,ToolDefinition} from '../../modules/agent-door/index.ts'
import {permitted} from './account'
import {refusal} from './refusal'
import {prepare,createPrivateTask} from '../work'
import {flushNotifications} from '../notify-mail'
import {nativeActor,nativeCall} from './native'
import {visibleAccount} from './reads'
import {account} from '../accounts'
import {asOfferedSetting} from '../renewals/as-offered'
import {outcomeWords} from '../renewals/next-terms'
import {renewalPreparation} from '../renewals/outcomes'
import {describeTerms} from '../revenue/change'
import {confirmedContract} from '../revenue/model'
import {contractSchema,datesConfirmed,identifier,objectSchema,proposalOutput,string} from './schema'

export function preparationTools(env:Bindings):ToolDefinition[]{
 const proposals=(['playbook','renewal'] as const).map(kind=>{
 const command=`${kind}.prepare` as const
 const current=async(args:Record<string,unknown>,ctx:ToolContext)=>{
  await nativeActor(env,ctx,command,true)
  return visibleAccount(env,ctx,String(args.accountId),command)
 }
 return {
  name:`buoy.${command}`,title:kind==='playbook'?'Prepare a risk playbook':'Prepare renewal evidence',
  description:kind==='playbook'?'Prepare an inert native proposal from current evidence as the sponsor. An agent cannot approve the proposal, change pricing, confirm a customer outcome or send it.'
   :'Prepare the customer’s answer to a renewal as an inert outcome from current evidence. Pass renewalId and resultArrMinor so reports can count it. resultArrMinor is a yearly rate, like expectedArrMinor in the renewal resource: a customer who pays 42000 a month is 504000, also for a three-month term. A plain renewal or deferral keeps expectedArrMinor, a loss is 0. To finish a deferred contract, use renewalId and the corrected yearly rate arrMinor from its buoy.renewals.list worklist row. Compare the final answer with that rate. The earlier approval stays in history. When the customer also agreed the next term, pass it as nextContract, the same fields as buoy.account.contract, and leave resultArrMinor out. One approval then covers the outcome, those terms and the account’s new renewal date, and approval in the answer is what the person will read, with a comparison to the saved offer. The reason holds only what the customer said. Preparing again for the same renewal withdraws your earlier draft. Whether to offer another term is the owner’s own earlier decision, shown as offer there. Nothing is decided until a person approves it or buoy.renewal.record records it under its own consent and company policy. A subscription reported on the account must then show the new term before reports count the renewal.',
  scope:command,readOnly:false,classes:['standard'],clauses:kind==='playbook'?['PLAY-001','AGENT-001','SURFACE-002']:['RENEW-001','AGENT-003','SURFACE-003'],untrusted:true,
  inputSchema:objectSchema({accountId:identifier,payload:kind==='playbook'?objectSchema({title:{...string,maxLength:500},dueDate:{type:'string',pattern:'^\\d{4}-\\d{2}-\\d{2}$'}},['title','dueDate']):objectSchema({outcome:{enum:['renewed','churned','deferred','renewed-with-expansion','renewed-with-contraction']},reason:string,evidence:string,renewalId:identifier,resultArrMinor:{type:'integer',minimum:0},nextContract:{...contractSchema,description:'The next terms the customer agreed to, with their own first day. They start by themselves then, and the running terms stay in force until the day before.'},
   datesConfirmed,noticeDays:{type:'integer',minimum:0,maximum:3650,description:'Only with nextContract: the days of notice the signed next terms state. A period in months has other days each term: count them back from contractEnd. Leave it out when they state none, and the account keeps its own.'}},['outcome','reason','evidence'])},['accountId','payload']),
  outputSchema:proposalOutput,revisionType:'string',
  revision:(args,ctx)=>nativeCall(async()=>String((await current(args,ctx)).revision)),
  target:(args,ctx)=>nativeCall(async()=>({kind:'account',id:String((await current(args,ctx)).id)})),
  classify:(args,ctx,completed)=>nativeCall(async()=>{
   const record=await current(args,ctx),payload=args.payload as Record<string,unknown>
   // The door may hold this call for a person. A wrong year is asked about before that.
   if(!completed&&kind==='renewal'&&payload.nextContract&&payload.renewalId)await renewalPreparation(env.DB,String(record.id),payload)
   return [{class:'standard',facts:{measure:1}}]
  }),
  summary:(args,ctx)=>nativeCall(async()=>{const record=await current(args,ctx),payload=args.payload as Record<string,unknown>
   // Whoever approves this reads that the year of the next terms was asked about, and why.
   const asked=payload.nextContract&&payload.renewalId?(await renewalPreparation(env.DB,String(record.id),payload)).yearConfirmed:undefined
   return {target:{id:String(record.id),name:String(record.name??record.id)},items:[kind==='playbook'?String(payload.title):String(payload.outcome),...(kind==='renewal'?[String(payload.reason),String(payload.evidence),...(payload.renewalId?[String(payload.renewalId),...(payload.nextContract?['Next terms '+describeTerms(confirmedContract(payload.nextContract)),...(asked?[asked]:[])]:['Outcome ARR, a yearly rate in minor units, '+payload.resultArrMinor])]:[])]:[String(payload.dueDate)])]}}),
  run:(args,ctx)=>nativeCall(async()=>{
   const {actor}=await nativeActor(env,ctx,command,true)
   await current(args,ctx)
   const result=await prepare(env.DB,actor,{accountId:args.accountId,kind,payload:args.payload})
   // Papers signed exactly as offered may be recorded next without a yes. The hourly run mails only what still waits.
   if(kind==='playbook'||!await asOfferedSetting(env.DB))await flushNotifications(env)
   if(kind==='playbook')return {result}
   const record=await account(env.DB,result.accountId),words=await outcomeWords(env.DB,record,{accountRevision:record.revision,payload:result.payload})
   return {result:{...result,...(words?{approval:words}:{})}}
  }),
 } satisfies ToolDefinition
})
 return [...proposals,taskTool(env)]
}

function taskTool(env:Bindings):ToolDefinition{
 const admit=(args:Record<string,unknown>,ctx:ToolContext)=>permitted(env,ctx,'task.create',String(args.accountId))
 const title={...string,maxLength:500},dueDate={type:'string',format:'date'} as const
 return {
  name:'buoy.task.create',scope:'task.create',title:'Create a private follow-up task',
  description:'Create one internal task on an account with at-risk health or an open renewal recorded at-risk with a reason, or for the next step of any renewal by its renewalId, also after the decision, such as an unpaid invoice, or bring over one openWork item an import carried on the account by its openWorkId with the same title and due date, or supply the exact delegated playbook run and step details from account inspection. No proposal approval, customer confirmation or send.',
  readOnly:false,classes:['standard'],clauses:['PLAY-001','PLAY-002','AGENT-001','SURFACE-002'],untrusted:true,
  inputSchema:objectSchema({accountId:identifier,accountRevision:string,title,dueDate,openWorkId:identifier,renewalId:identifier,
   run:objectSchema({id:identifier,revision:string},['id','revision'])},['accountId','accountRevision','title','dueDate']),
  outputSchema:objectSchema({id:identifier,accountId:identifier,title,dueDate,ownerId:identifier,status:{const:'open'}},['id','accountId','title','dueDate','ownerId','status']),
  target:(args,ctx)=>nativeCall(async()=>({kind:'account',id:(await admit(args,ctx)).account.id})),
  classify:(args,ctx)=>nativeCall(async()=>{await admit(args,ctx);return [{class:'standard',facts:{measure:1}}]}),
  summary:args=>({target:{id:String(args.accountId)},items:['Private task',String(args.title),String(args.dueDate),String(args.accountRevision),...(args.openWorkId?['Open work '+args.openWorkId+' from the previous product']:[]),...(args.renewalId?['For renewal '+args.renewalId]:[]),...(args.run?['Run '+JSON.stringify(args.run)]:[])]}),
  run:(args,ctx)=>nativeCall(async()=>{
   const {actor,account}=await admit(args,ctx)
   if(args.accountRevision!==account.revision)throw refusal('revision_conflict')
   return {result:await createPrivateTask(env.DB,actor,account.id,account.revision,args,ctx.approvalBatch)}
  }),
 }
}
