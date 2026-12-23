import type {Bindings} from '../../auth.server'
import type {ToolContext,ToolDefinition} from '../../modules/agent-door/index.ts'
import {offerTerms} from '../renewals/offer-match'
import {OFFER_SENT,offerNote} from '../renewals/offer-sent'
import {permitted} from './account'
import {nativeCall} from './native'
import {refusal} from './refusal'
import {identifier,objectSchema,string} from './schema'

type Args=Record<string,unknown>
const day={type:'string',format:'date'} as const

/** Whoever may record the customer's answer may also record that the offer went out. */
export function offerSentTool(env:Bindings):ToolDefinition{
 const scope='renewal.record'
 const admit=async(args:Args,ctx:ToolContext,completed=false)=>{
  const current=await permitted(env,ctx,scope,String(args.accountId))
  if(!completed&&current.account.revision!==args.accountRevision)throw refusal('revision_conflict',{next:'Call buoy.account.inspect and submit its current revision as accountRevision after reviewing the changes.'})
  return current
 }
 const note=async(args:Args,ctx:ToolContext)=>{
  const {actor,account}=await admit(args,ctx)
  return {account,...await offerNote(env.DB,actor,account.id,args)}
 }
 return {
  name:'buoy.'+OFFER_SENT,scope,title:'Record that the saved offer was sent',
  description:'Record that the owner’s saved offer for one open renewal went to the customer, on which day and what shows it, such as the message ID. Whoever may record the customer’s answer may record this: the account and the renewal need no assigned owner. It works only while a saved offer exists and no answer is recorded. Buoy sends nothing here and this does not prove delivery. Until an answer is recorded, everyone reads that there is none yet. A changed offer starts as not sent. Take accountRevision and renewalId from buoy.account.inspect.',
  readOnly:false,classes:['standard'],clauses:['RENEW-001','AGENT-003','SURFACE-002'],untrusted:true,
  inputSchema:objectSchema({accountId:identifier,accountRevision:string,renewalId:identifier,sentOn:{...day,description:'Day the offer went out.'},
   reference:{...string,pattern:'\\S',description:'What shows that it was sent, such as the message ID.'}},['accountId','accountRevision','renewalId','sentOn','reference']),
  outputSchema:objectSchema({renewalId:identifier,renewalRevision:string,accountRevision:string},['renewalId','renewalRevision','accountRevision']),
  target:(args,ctx)=>nativeCall(async()=>({kind:'account',id:(await admit(args,ctx)).account.id})),
  classify:(args,ctx,completed)=>nativeCall(async()=>{await admit(args,ctx,!!completed);return [{class:'standard',facts:{measure:1}}]}),
  summary:(args,ctx)=>nativeCall(async()=>{
   const {account:{id},renewal,offer,sent}=await note(args,ctx)
   return {target:{id,name:renewal.name},items:[`Offer sent to the customer on ${sent.sentOn}: ${sent.reference}`,'The saved offer: '+offerTerms(offer),`For the terms that end on ${renewal.renewalDate}`,'Records no delivery and no answer']}
  }),
  run:(args,ctx)=>nativeCall(async()=>({result:await (await note(args,ctx)).save(String(args.accountRevision),ctx.approvalBatch)})),
 }
}
