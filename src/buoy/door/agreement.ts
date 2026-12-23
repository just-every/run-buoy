import type {Bindings} from '../../auth.server'
import type {ToolContext,ToolDefinition} from '../../modules/agent-door/index.ts'
import {withMoneyDisplay} from '../../modules/agent-door/page-words.ts'
import {account} from '../accounts'
import {MINOR_UNITS} from '../currencies'
import {AGREEMENT_ANSWER,agreementNote,answerAgreement} from '../renewals/agreement-answers'
import {ANSWERS,type Answer} from '../renewals/agreements'
import {permitted} from './account'
import {refresh} from './first-use'
import {nativeCall} from './native'
import {refusal} from './refusal'
import {identifier,objectSchema,string} from './schema'

type Args=Record<string,unknown>

/** Whoever may record what a customer signed may also say, with evidence, what a subscription is beside it. */
export function agreementTool(env:Bindings):ToolDefinition{
 const db=env.DB,scope='account.contract'
 const admit=async(args:Args,ctx:ToolContext,completed=false)=>{
  const current=await permitted(env,ctx,scope,String(args.accountId))
  if(!completed&&current.account.revision!==args.accountRevision)throw refusal('revision_conflict',{next:'Call buoy.account.inspect and submit its current revision as accountRevision after reviewing the changes.'})
  return current
 }
 return withMoneyDisplay({
  name:'buoy.'+AGREEMENT_ANSWER,scope,title:'Say whether a contract and a subscription are one agreement',
  description:`Answer an open question from questions in buoy.account.inspect: is this Stripe subscription the same agreement as the recorded contract? Until it is answered the forecast counts the contract alone and gives the subscription’s sum apart, as a sum in doubt. contract: ${ANSWERS.contract} stripe: ${ANSWERS.stripe} two: ${ANSWERS.two} The renewal day always comes from the recorded contract. One answer settles it for this subscription for good, also for its later periods and for corrected terms, and a later answer takes its place. Answer only from evidence, such as the signed order or what the owner told you, and name it in evidence. Never answer from equal names or near sums. It changes no contract and no billing, and sends nothing. It carries commitment, because it changes what the company counts on, so company policy may hold it for a person.`,
  readOnly:false,classes:['commitment'],clauses:['RENEW-001','RENEW-004','SURFACE-003'],untrusted:true,
  inputSchema:objectSchema({accountId:identifier,accountRevision:string,subscriptionId:{...string,maxLength:200,description:'subscriptionId of the open question.'},
   answer:{enum:Object.keys(ANSWERS)},evidence:{...string,maxLength:1000,pattern:'\\S',description:'What shows it, such as the signed order and where to find it.'}},['accountId','accountRevision','subscriptionId','answer','evidence']),
  outputSchema:objectSchema({accountId:identifier,revision:string,subscriptionId:string,answer:{enum:Object.keys(ANSWERS)},effect:string},['accountId','revision','subscriptionId','answer','effect']),
  target:(args,ctx)=>nativeCall(async()=>({kind:'account',id:(await admit(args,ctx)).account.id})),
  classify:(args,ctx,completed)=>nativeCall(async()=>{
   const {account:{id}}=await admit(args,ctx,!!completed),{stake}=await agreementNote(db,id,args,!!completed)
   return [{class:'commitment',facts:{measure:stake.arrMinor,currency:stake.currency,counterparty:'known'}}]
  }),
  summary:(args,ctx)=>nativeCall(async()=>{
   const {account:{id}}=await admit(args,ctx)
   return {target:{id,name:(await account(db,id)).name},items:[...(await agreementNote(db,id,args)).items,'What shows it: '+String(args.evidence)]}
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const {actor,person,account:{id,revision}}=await admit(args,ctx)
   await answerAgreement(db,actor,id,{revision,subscriptionId:args.subscriptionId,answer:args.answer,evidence:args.evidence},ctx.approvalBatch)
   await refresh(env,person)
   return {result:{accountId:id,revision:(await account(db,id)).revision,subscriptionId:args.subscriptionId,answer:args.answer,effect:ANSWERS[args.answer as Answer]}}
  }),
 },{commitment:MINOR_UNITS})
}
