import type {Bindings} from '../../auth.server'
import type {ClassAndFacts,JsonSchema,ToolContext,ToolDefinition} from '../../modules/agent-door/index.ts'
import {insist,stmt} from '../core'
import {shownMessage} from '../outreach/mail'
import {evidence,ownRun,playAccess,runPageSize,type Access} from '../play/access'
import {choices,enrollPlay,listPlays} from '../play/audience'
import {dispatchDraft} from '../play/dispatch'
import {advanceStep,ended,nextStep,progress,runTarget} from '../play/progress'
import {privatePublication,reentrySummary,replayPublication} from '../play/private-publication'
import {stopRun} from '../play/stop'
import type {PlayScope} from './authority'
import {nativeActor,nativeCall} from './native'
import {refusal} from './refusal'
import {identifier,objectSchema,string} from './schema'

const account={accountId:identifier},run={...account,runId:identifier},version={accountRevision:identifier,versionId:identifier}
const enrollment={...account,...version,playbookId:identifier,selection:identifier}
const stop={...run,...version,runRevision:identifier},step={...stop,proof:identifier}
const receipt={runId:identifier}
const schema=(fields:Record<string,JsonSchema>)=>objectSchema(fields,Object.keys(fields))
const nullable=(value:object)=>({anyOf:[value,{type:'null'}]})
const rows={type:'array',items:{type:'object'}}
const number=nullable({type:'number'})
const context=schema({on:string,tier:nullable(string),score:number,urgentTickets:number,supportObservedAt:nullable(string),
 events:number,weeklyActive:number,priorWeeklyActive:number,weeklyChange:number})
const signals={context,health:string,stage:nullable(string),daysToRenewal:{type:'number'}}
const reentryDays={type:'integer',minimum:1,maximum:365} as const
const delivery=schema({route:string,ready:{type:'boolean'},reason:nullable(string)})
const play={name:string,segment:string,steps:rows,enroll:schema(enrollment)}
const list=schema({...account,...signals,accountRevision:identifier,
 plays:{type:'array',items:objectSchema({...play,reentryDays,delivery},Object.keys(play))},runs:{type:'array',maxItems:runPageSize,
  items:schema({...receipt,playbookId:identifier,status:string,startedAt:string})},nextRunCursor:nullable(identifier)})
const journal=schema({...stop,...signals,playbookId:identifier,status:string,position:{type:'integer'},dueAt:nullable(string),reason:string,
 journal:rows,stop:nullable(schema(stop)),next:nullable(schema({tool:string,args:schema(step),step:nullable(identifier),
 kind:string,title:nullable(string),matched:nullable({type:'boolean'}),dueDate:nullable(string)})),
 delivery:nullable(delivery),
 handoff:nullable(schema({deliveryId:nullable(identifier),route:string,status:string,reason:nullable(string),next:nullable(string),requestedAt:string,receiverReportedDeliveryAt:nullable(string),
  response:nullable(string),respondedAt:nullable(string)})),interpretation:string})
const standard:ClassAndFacts={class:'standard',facts:{measure:1}}
const live:ClassAndFacts={class:'live',facts:{measure:1,service:'playbook'}}
const external:ClassAndFacts={class:'external',facts:{measure:1,counterparty:'known'}}
const stepFields={id:{...identifier,maxLength:80},title:{...string,maxLength:500}}
const privateTask=schema({...stepFields,kind:{const:'task'},delegated:{const:true},dueDays:{type:'integer',minimum:0,maximum:365}})
const duration=schema({...stepFields,kind:{const:'wait'},seconds:{type:'integer',minimum:1,maximum:31536000}})
const publication=(waits:boolean)=>({...account,accountRevision:identifier,config:objectSchema({
 reentryDays,
 name:identifier,enabled:{type:'boolean'},agentAudience:schema({segmentId:identifier,segmentRevision:identifier}),
 steps:{type:'array',minItems:waits?3:1,maxItems:32,items:waits?{anyOf:[privateTask,duration]}:privateTask},
},['name','enabled','agentAudience','steps']),replace:schema({playbookId:identifier,versionId:identifier})})
const publishing=(scope:PlayScope)=>scope==='playbook.publish_private'||scope==='playbook.publish_private_waits'
// Receipts saved before configurable re-entry have only these three fields.
const published={playbookId:identifier,versionId:identifier,enabled:{type:'boolean'}}
const publicationResult=objectSchema({...published,reentryDays},Object.keys(published))
const tools=[
 ['playbook.publish_private','Publish a private task playbook','Publish manual delegated tasks on one assigned account and exact segment revision. Set config.reentryDays to 1–365 days from run start (default 30). Omit replace for a new playbook. To revise your own version pass its playbookId and versionId in replace. Keep this scope for list, enrollment and advance.',publication(false),publicationResult,[standard,live]],
 ['playbook.publish_private_waits','Publish a private follow-up with waits','Publish manual delegated tasks with at least one elapsed wait directly between tasks on one assigned account and segment revision. Use 1–31536000 whole seconds per wait. Re-entry defaults to 30 days. To revise your own timed version pass its playbookId and versionId in replace. Keep this scope for reads, enrollment and advance.',publication(true),publicationResult,[standard,live]],
 ['playbook.list','Find eligible plays','Select a version on the sponsoring owner or administrator’s assigned account. For a play with a message, delivery names its route and what holds it: settle that before enrolling, because a changed contact ends an open run’s eligibility. Copy nextRunCursor into runCursor until null for older runs. Restart without it on conflict. Use playbook.progress before acting.',{...account,runCursor:identifier},list,[standard]],
 ['playbook.enroll','Enroll one account','Use an exact playbook.list enroll object. Starts one native run without executing steps.',enrollment,schema({...receipt,playbookId:identifier,versionId:identifier,status:{const:'running'}}),[live]],
 ['playbook.progress','Inspect a play run','Read the current journal, next tool and arguments, stop input and separate delivery and response reports. When a message is next, delivery names its route and what holds it. A handoff establishes no revenue.',run,journal,[standard]],
 ['playbook.advance','Advance one internal step','Use the exact next.args from progress. Evaluate a branch or wait, create a delegated private task, reach a human gate or finish. Cannot approve or send.',step,objectSchema({...receipt,taskId:identifier},['runId']),[standard,live]],
 ['playbook.send','Request one approved playbook message','Use next.args only when progress names this tool. Hand the current published draft for the one permitted contact to the route named in progress delivery: this installation’s mail service or the company’s receiver. The owner’s published version is already the yes to this message, so no first yes is asked. Company policy still decides. Any status but accepted comes with next: do what it says. A message held because the owner has mail to customers off stays a draft on this step. Never retry an uncertain delivery with another key.',step,objectSchema({...receipt,deliveryId:identifier,route:string,reason:string,next:string,status:{enum:['accepted','refused','http-error','unconfirmed']}},['runId','deliveryId','status']),[external,live]],
 ['playbook.stop','Stop one play run','Use the exact stop object from progress. Ends future steps. A claimed handoff cannot be recalled.',stop,schema({...receipt,revision:identifier,status:{const:'exited'}}),[live]],
] as const

type Args=Record<string,unknown>
async function prepare(env:Bindings,e:Access,scope:PlayScope,args:Args,key:string){
 const view=await evidence(e),{db,actor,accountId}=e
 if(args.accountRevision!==view.a.account.revision)throw refusal('revision_conflict')
 if(publishing(scope))return privatePublication(view,args,key)
 if(scope==='playbook.enroll'){
  const choice=(await choices(view)).find(c=>c.book.id===args.playbookId&&c.book.revision===args.versionId&&c.selection===args.selection)
  insist(choice,'Review eligible plays again.',409)
  const items=[choice.config.name,'Audience '+choice.segment]
  if(choice.book.entry_id!==null)items.push(reentrySummary(choice.config.reentryDays))
  return {items:[...items,'Enroll only'],apply:()=>enrollPlay(view,choice,key)}
 }
 const {run:r,current}=await ownRun(e,String(args.runId))
 insist(!ended(r)&&r.revision===args.runRevision&&r.version_id===args.versionId,'Review this run again.',409)
 const guards=[...e.guards(runTarget(r.id)),view.source(),current()]
 if(scope==='playbook.stop')return {items:['Stop run '+r.id],apply:()=>stopRun(db,actor,r,guards,e.commit)}
 const next=await nextStep(env,view,r)
 insist(next?.available&&next.tool==='buoy.'+scope&&next.args.proof===args.proof,'Review the current step and audience.',409)
 guards.push(next.choice.check())
 const items=[next.choice.config.name,'Run '+r.id,next.step?.title??'Complete run',...(next.dueDate?['Due '+next.dueDate]:[])]
 if(next.choice.book.entry_id!==null&&next.step?.kind==='wait')items.push((r.status==='waiting'?'Finish':'Start')+' wait of '+next.step.seconds+' seconds')
 if(next.content){
  const content=next.content,contact=next.choice.contact!,byMail=next.delivery?.route==='mail'
  // Whom it is for and every word that leaves, for whoever company policy asks.
  return {message:{name:contact.name+' at '+view.a.account.name,text:shownMessage(content,byMail),...(byMail?{recipients:[next.to!]}:{})},
   items:[...items,'Recipient ('+contact.id+')',byMail?'Sent by this installation’s mail service':'Your company’s receiver looks up the address'],
   apply:()=>dispatchDraft(env,view,r,next.choice,content,guards)}
 }
 return {items,apply:()=>advanceStep(env,view,r,next,guards)}
}

export function playTools(env:Bindings):ToolDefinition[]{
 return tools.map(([scope,title,description,input,outputSchema,facts])=>{
  const readOnly=scope==='playbook.list'||scope==='playbook.progress'
  const admit=async(args:Args,ctx:ToolContext)=>{
   if(ctx.door!=='mcp'||!ctx.consent||!ctx.clientId||!readOnly&&!ctx.idempotencyKey)throw refusal('insufficient_scope')
   const {actor}=await nativeActor(env,ctx,scope,!readOnly)
   return playAccess(env.DB,actor,scope,String(args.accountId),scope==='playbook.send'?undefined:ctx.approvalBatch)
  }
  return {
   name:'buoy.'+scope,scope,title,description,readOnly,classes:facts.map(f=>f.class),untrusted:true,
   clauses:['PLAY-001','PLAY-003','AGENT-005',...(scope==='playbook.send'?['EMAIL-002']:[])],
   inputSchema:scope==='playbook.list'?objectSchema(input,['accountId']):
    publishing(scope)?objectSchema(input,['accountId','accountRevision','config']):schema(input),outputSchema,
   target:(args,ctx)=>nativeCall(async()=>{
    const access=await admit(args,ctx)
    if(scope==='playbook.list'||publishing(scope))return {kind:'account',id:access.accountId}
    if(scope==='playbook.enroll')return {kind:'playbook',id:String(args.playbookId)}
    return runTarget((await ownRun(access,String(args.runId))).run.id)
   }),
   classify:(args,ctx,completed)=>nativeCall(async()=>{
    const access=await admit(args,ctx)
    if(completed&&publishing(scope))await replayPublication(access,ctx.idempotencyKey!)
    else if(completed){
     const {db,actor}=access
     const claim=await stmt(db,`SELECT json_extract(c.outcome,'$.result.runId') AS runId
      FROM agent_door_calls c JOIN agent_door_audit a ON a.id=c.decision_id
      WHERE c.agent=? AND c.key=? AND json_extract(a.row,'$.client_id')=? AND json_extract(a.row,'$.consent')=?
      AND json_extract(a.row,'$.sponsor.id')=?`,ctx.agent.id,ctx.idempotencyKey,ctx.clientId,ctx.consent,actor.id).first<{runId:string}>()
     insist(claim?.runId,'Original delegation required.',403)
     await ownRun(access,claim.runId)
    }
    return [...facts]
   }),
   // Reads keep the door's declared-argument summary; only a change is prepared for review.
   ...(readOnly?{}:{summary:(args:Args,ctx:ToolContext)=>nativeCall(async()=>{
    const plan=await prepare(env,await admit(args,ctx),scope,args,ctx.idempotencyKey!)
    const {name=undefined,...message}='message' in plan&&plan.message||{}
    return {target:{id:String(args.accountId),...(name?{name}:{})},...message,items:[...(args.versionId?['Version '+args.versionId]:[]),'Account revision '+args.accountRevision,...plan.items]}
   })}),
   run:(args,ctx)=>nativeCall(async()=>{
    const access=await admit(args,ctx)
    if(scope==='playbook.list')return {result:await listPlays(env,await evidence(access),args.runCursor as string|undefined)}
    if(scope==='playbook.progress')return {result:await progress(env,await evidence(access),await ownRun(access,String(args.runId)))}
    const plan=await prepare(env,access,scope,args,ctx.idempotencyKey!)
    return {result:await plan.apply()}
   }),
  } satisfies ToolDefinition
 })
}
