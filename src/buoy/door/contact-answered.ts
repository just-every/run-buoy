import type {Bindings} from '../../auth.server'
import type {ToolContext,ToolDefinition} from '../../modules/agent-door/index.ts'
import {account} from '../accounts'
import {answerWrites,readOpenRequest} from '../outreach/requests'
import {commitPrivateTasks} from '../private-task'
import {permitted} from './account'
import {doorAuthority,runningDecision} from './authority'
import {nativeCall} from './native'
import {identifier,objectSchema,string} from './schema'

type Args=Record<string,unknown>
const ANSWERED='outreach.answered'

/** Whoever may record that private work is done may record that a customer who asked for contact was reached. */
export function contactAnsweredTool(env:Bindings):ToolDefinition{
 const db=env.DB,scope='task.complete'
 const admit=(args:Args,ctx:ToolContext)=>permitted(env,ctx,scope,String(args.accountId))
 const open=async(args:Args,ctx:ToolContext)=>{
  const {actor,account:{id}}=await admit(args,ctx)
  return {actor,request:await readOpenRequest(db,id,String(args.requestId),String(args.askedAt))}
 }
 return {
  name:'buoy.'+ANSWERED,scope,title:'Record that a customer who asked for contact was answered',
  description:'Close one open request from contactRequests in the buoy.renewals.list worklist or buoy.account.inspect, after a person confirms what was done. Say in done what happened, only as a source or a colleague stated it. The account needs no assigned owner. Buoy contacts nobody here, assigns nobody and allows no new message: the hold after an answer and every stop stay. A stop on this message withdraws the request. A fresh ask on the page after a mark has a new askedAt.',
  readOnly:false,classes:['standard'],clauses:['EMAIL-002','AGENT-001','SURFACE-002'],untrusted:true,
  inputSchema:objectSchema({accountId:identifier,requestId:identifier,askedAt:{...string,maxLength:40,description:'askedAt of the request you read, unchanged.'},
   done:{...string,maxLength:500,pattern:'\\S',description:'What was done and by whom, such as the call and its day.'}},['accountId','requestId','askedAt','done']),
  outputSchema:objectSchema({requestId:identifier,accountId:identifier,status:{const:'answered'},answeredAt:string},['requestId','accountId','status','answeredAt']),
  target:(args,ctx)=>nativeCall(async()=>({kind:'account',id:(await admit(args,ctx)).account.id})),
  // A repeated call reads its receipt after the request was closed. It still needs live rights.
  classify:(args,ctx,completed)=>nativeCall(async()=>{
   await (completed?admit:open)(args,ctx)
   return [{class:'standard',facts:{measure:1}}]
  }),
  summary:(args,ctx)=>nativeCall(async()=>{
   const {request:{id,accountId,askedAt}}=await open(args,ctx)
   // Erasing the contact finds this copy of the words by the request in the first item. See 0108.
   return {target:{id:accountId,name:(await account(db,accountId)).name},items:[`The customer asked for contact on ${askedAt.slice(0,10)} (${id})`,'What was done: '+String(args.done),'Contacts nobody and allows no new message']}
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const {actor,request}=await open(args,ctx),{at,writes}=answerWrites(db,actor,request,args.done)
   await commitPrivateTasks(db,ctx.approvalBatch,[doorAuthority(db,actor,false,scope),
    runningDecision(db,actor.door!,scope,'account',request.accountId,undefined,ANSWERED),...writes])
   return {result:{requestId:request.id,accountId:request.accountId,status:'answered',answeredAt:at}}
  }),
 }
}
