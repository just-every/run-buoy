import type {Bindings} from '../../auth.server'
import {ToolRefusal,type ToolContext,type ToolDefinition} from '../../modules/agent-door/index.ts'
import {canonicalJson} from '../../modules/import-kit/src/d1/index.ts'
import {refreshAccountConsumers} from '../account-consumers'
import {account,saveAccount} from '../accounts'
import {Problem,stmt,type Actor} from '../core'
import {keepBillingFacts,parseAccount} from '../imports/validation'
import {linkedRenewal} from '../renewals/outcomes'
import {TERM_MEANING,annualTotals,confirmedContract,signedTerm} from '../revenue/model'
import type {ConfirmedContract} from '../revenue/types'
import {saveContract} from '../revenue/write'
import {recordRenewal} from '../work'
import {permitted} from './account'
import {nativeActor,nativeCall} from './native'
import {refusal} from './refusal'
import {identifier,objectSchema,string} from './schema'

type Args=Record<string,unknown>
type Classes=Awaited<ReturnType<ToolDefinition['classify']>>
const standard:Classes=[{class:'standard',facts:{measure:1}}]
const commitment=(measure:number,currency:string)=>({class:'commitment',facts:{measure,currency,counterparty:'known'}}) as const
const money=(measure:number,currency:string)=>({class:'money',facts:{measure,currency,counterparty:'known'}}) as const
const inspectNext={next:'Call buoy.account.inspect and submit its current revision as accountRevision after reviewing the changes.'}
const day={type:'string',format:'date'} as const,count={type:'integer',minimum:0} as const,short={...string,maxLength:500}
const accountKey={type:'string',pattern:'^[A-Za-z0-9_-]{1,64}$'} as const

// The account write is already committed. The hourly job repeats this refresh,
// so a concurrent source change here must not report the saved record as failed.
async function refresh(env:Bindings,person:Actor){
 for(let attempt=0;attempt<5;attempt++){
  try{return await refreshAccountConsumers(env,person)}
  catch(error){if(!(error instanceof Error)||!/constraint|SQLITE_CONSTRAINT/i.test(error.message)){console.error('Account refresh deferred to the hourly job',error);return}}
 }
}
async function currentTerms(db:D1Database,accountId:string){
 const row=await stmt(db,`SELECT v.document FROM buoy_recurring_contract_current c
  JOIN buoy_recurring_contract_versions v ON v.id=c.version_id WHERE c.account_id=?`,accountId).first<{document:string}>()
 return row?JSON.parse(row.document) as ConfirmedContract:null
}

const columns=['name','renewalDate','noticeDays','renewalEvidence','billing','support'] as const
function saveTool(env:Bindings):ToolDefinition{
 const db=env.DB,scope='account.save'
 const admit=async(args:Args,ctx:ToolContext,completed=false)=>{
  const id=String(args.accountId)
  if(!ctx.consent)throw refusal('insufficient_scope')
  const {person,actor}=await nativeActor(env,ctx,scope,true)
  if(!['owner','admin'].includes(person.role))throw refusal('native_authority_refused')
  const prior=await account(db,id).catch(error=>{if(error instanceof Problem&&error.status===404)return null;throw error})
  if(!completed){
   if(prior&&args.accountRevision===undefined)throw new ToolRefusal('native_conflict',`Account ${id} already exists.`,inspectNext)
   if(!prior&&args.accountRevision!==undefined)throw refusal('resource_unavailable')
   if(prior&&prior.revision!==args.accountRevision)throw refusal('revision_conflict',inspectNext)
  }
  const values=Object.fromEntries(columns.map(key=>[key,args[key]!==undefined?args[key]:prior?prior[key]:key==='billing'||key==='support'?null:undefined]))
  const missing=columns.filter(key=>values[key]===undefined)
  if(missing.length)throw new ToolRefusal('invalid_arguments',`A new account also needs ${missing.join(', ')}.`,{next:'Add the missing values with a new idempotency_key.'})
  let value
  try{value=parseAccount({id,...values})}catch(error){throw new Problem(400,(error as Error).message)}
  // Carried billing facts the agent did not send stay, so the reviewer sees the exact result.
  if(prior)keepBillingFacts(value,values,prior)
  return {person,actor,prior,value}
 }
 return {
  name:'buoy.'+scope,scope,title:'Add or refresh one customer account',
  description:'Buoy knows only customers recorded here. One who signed in another tool, such as a proposal, quoting or billing tool, is missing from every renewal list until you add them. Add one customer with your own stable accountId, name, renewalDate (the last day the current contract covers), noticeDays and the renewalEvidence that proves the date. To refresh an account, send its accountRevision and only the fields that changed. support holds what the customer complains about: ticket counts and a reference naming the complaint. billing holds one invoice, with failedPayment when a payment on it failed. Send null to clear either. An omitted failedPayment stays with the same invoice and null removes it. A subscription is not taken here: only the integration API can change or clear one, and a call that sends one saves nothing. Health is recalculated at once: an urgent or overdue item makes the account at-risk. Record what the source says, with its observedAt date. Then record what they bought with buoy.account.contract.',
  readOnly:false,classes:['standard','commitment'],clauses:['ACCOUNT-001','RENEW-001','SURFACE-002'],untrusted:true,
  inputSchema:objectSchema({accountId:accountKey,accountRevision:string,name:{...string,maxLength:200},renewalDate:{...day,description:'Last day the current contract covers, the same day as contractEnd.'},
   noticeDays:{...count,maximum:3650,type:['integer','null'],description:'Days of notice before renewal. null when nobody has confirmed it; never send a guess. 0 is a confirmed 0.'},renewalEvidence:short,
   support:{...objectSchema({observedAt:day,reference:short,openTickets:count,urgentTickets:count,
    defectIds:{type:'array',maxItems:20,items:{...string,maxLength:80}}},['observedAt','reference','openTickets','urgentTickets']),type:['object','null']},
   billing:{...objectSchema({observedAt:day,reference:short,currency:{type:'string',pattern:'^[A-Z]{3}$'},totalMinor:count,creditsMinor:count,allocatedMinor:count,dueDate:day,
     failedPayment:{...objectSchema({on:day,reason:{...string,maxLength:200}},['on','reason']),type:['object','null']}},
    ['observedAt','reference','currency','totalMinor','creditsMinor','allocatedMinor','dueDate']),type:['object','null']}},['accountId']),
  outputSchema:objectSchema({id:identifier,revision:string,status:{enum:['created','updated']}},['id','revision','status']),
  target:(args,ctx)=>nativeCall(async()=>({kind:'account',id:(await admit(args,ctx)).value.id})),
  // Moving the date of an account with recorded terms changes when the company is bound.
  classify:(args,ctx,completed)=>nativeCall(async()=>{
   const {prior,value}=await admit(args,ctx,!!completed)
   const terms=prior&&(prior.renewalDate!==value.renewalDate||prior.noticeDays!==value.noticeDays)?await currentTerms(db,value.id):null
   return terms?[...standard,commitment(annualTotals(terms).arrMinor,terms.currency)]:standard
  }),
  summary:(args,ctx)=>nativeCall(async()=>{
   const {prior,value}=await admit(args,ctx)
   return {target:{id:value.id,name:value.name},items:[prior?'Refresh account '+value.id:'Add account '+value.id,
    ...columns.filter(key=>!prior||canonicalJson(prior[key])!==canonicalJson(value[key]))
     .map(key=>`${key} = ${JSON.stringify(value[key])}`+(prior?`, was ${JSON.stringify(prior[key])}`:''))]}
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const {person,actor,prior,value:{id,...value}}=await admit(args,ctx)
   await saveAccount(db,actor,prior?{...value,billing:value.billing&&{...value.billing,failedPayment:value.billing.failedPayment??null},revision:prior.revision}:{...value,id},prior?id:undefined,ctx.approvalBatch)
   await refresh(env,person)
   return {result:{id,revision:(await account(db,id)).revision,status:prior?'updated':'created'}}
  }),
 }
}

const commercial=({currency,contractStart,contractEnd,lines}:ConfirmedContract)=>JSON.stringify([currency,contractStart,contractEnd,
 lines.map(({product,quantity,amountMinor,frequency,entitlements})=>[product,quantity,amountMinor,frequency,entitlements])])
function contractTool(env:Bindings):ToolDefinition{
 const db=env.DB,scope='account.contract'
 const admit=async(args:Args,ctx:ToolContext,completed=false)=>{
  const current=await permitted(env,ctx,scope,String(args.accountId))
  if(!completed&&current.account.revision!==args.accountRevision)throw refusal('revision_conflict',inspectNext)
  return {...current,contract:confirmedContract(args.contract),prior:await currentTerms(db,current.account.id)}
 }
 const worth=(contract:ConfirmedContract)=>signedTerm({contractStart:contract.contractStart,renewalDate:contract.contractEnd,expectedArrMinor:annualTotals(contract).arrMinor})
 const describe=(contract:ConfirmedContract)=>{
  const {termMonths,termMinor}=worth(contract),{contractStart,contractEnd,currency}=contract
  return `${contractStart} through ${contractEnd}, `+(termMonths===null?'not a whole number of months, ':`${termMinor} ${currency} minor units in all for ${termMonths} months, `)+
  `a yearly rate of ${annualTotals(contract).arrMinor} ${currency} minor units: `+contract.lines.map(line=>`${line.quantity} × ${line.product} at ${line.amountMinor} ${line.frequency}, ${line.entitlements}`).join('; ')
 }
 return {
  name:'buoy.'+scope,scope,title:'Record signed recurring terms',
  description:'Record what one customer signed, here or in another tool: product, quantity, and the total each line costs per month or year in native minor units, with entitlements, term dates and the signed source. contractEnd is the last day the contract covers: three months from 1 March end on 31 May, not 1 June. The record names you and your sponsor as the one who stated the terms, never a person’s confirmation. The answer gives arrMinor, a yearly rate, and termMinor, what the whole signed term brings: compare termMinor with the signed total. This sets ARR and opens the renewal once contractEnd is inside the company lead time; renewalId stays null until then. The first record is standard work. Replacing terms with different ones carries commitment, and money when the yearly amount changes. Record only what the signed source says; nothing is billed or sent.',
  readOnly:false,classes:['standard','commitment','money'],clauses:['ACCOUNT-001','RENEW-001','SURFACE-003'],untrusted:true,
  inputSchema:objectSchema({accountId:identifier,accountRevision:string,contract:objectSchema({currency:{type:'string',pattern:'^[A-Z]{3}$'},contractStart:{...day,description:'First day the contract covers.'},contractEnd:{...day,description:'Last day the contract covers, inclusive.'},
   lines:{type:'array',maxItems:100,items:objectSchema({product:{...string,maxLength:200},quantity:{type:'integer',minimum:1},amountMinor:count,frequency:{enum:['monthly','annual']},entitlements:{type:'string',maxLength:2000}},['product','quantity','amountMinor','frequency','entitlements'])},
   source:objectSchema({reference:string,confirmedOn:{...day,description:'Day the source confirmed the terms, such as the signing day.'}},['reference','confirmedOn'])},['currency','contractStart','contractEnd','lines','source'])},['accountId','accountRevision','contract']),
  outputSchema:objectSchema({id:identifier,revision:string,arrMinor:count,termMonths:{type:['integer','null']},termMinor:{type:['integer','null']},currency:string,amounts:string,renewalId:{type:['string','null']}},
   ['id','revision','arrMinor','termMonths','termMinor','currency','amounts','renewalId']),
  target:(args,ctx)=>nativeCall(async()=>({kind:'account',id:(await admit(args,ctx)).account.id})),
  classify:(args,ctx,completed)=>nativeCall(async()=>{
   const {contract,prior}=await admit(args,ctx,!!completed)
   if(!prior||commercial(prior)===commercial(contract))return standard
   const {currency}=contract,after=annualTotals(contract).arrMinor,before=annualTotals(prior).arrMinor
   return [commitment(after,currency),...(currency!==prior.currency?[money(after,currency)]:after!==before?[money(Math.abs(after-before),currency)]:[])]
  }),
  summary:(args,ctx)=>nativeCall(async()=>{
   const {account:{id},contract,prior}=await admit(args,ctx)
   return {target:{id},items:['Recurring terms recorded by an agent',describe(contract),`Source ${contract.source.reference}, confirmed ${contract.source.confirmedOn}`,...(prior?['Replaces '+describe(prior)]:[])]}
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const {actor,person,account:{id,revision},contract}=await admit(args,ctx)
   await saveContract(db,actor,id,{revision,contract},ctx.approvalBatch)
   await refresh(env,person)
   const opened=await stmt(db,'SELECT id FROM buoy_renewals WHERE account_id=? AND period_key=?',id,JSON.stringify([contract.contractStart,contract.contractEnd])).first<{id:string}>()
   return {result:{id,revision:(await account(db,id)).revision,arrMinor:annualTotals(contract).arrMinor,...worth(contract),currency:contract.currency,amounts:TERM_MEANING,renewalId:opened?.id??null}}
  }),
 }
}

function recordTool(env:Bindings):ToolDefinition{
 const db=env.DB,scope='renewal.record'
 const admit=async(args:Args,ctx:ToolContext,completed=false)=>{
  const current=await permitted(env,ctx,scope,String(args.accountId))
  const proposal=await stmt(db,"SELECT id,status,payload,account_revision AS revision FROM buoy_proposals WHERE id=? AND account_id=? AND kind='renewal'",args.proposalId,current.account.id)
   .first<{id:string;status:string;payload:string;revision:string}>()
  if(!proposal)throw refusal('resource_unavailable')
  const payload=JSON.parse(proposal.payload) as Record<string,string>
  if(!payload.renewalId)throw new ToolRefusal('native_conflict','This proposal names no renewal, so no report could count its outcome.',
   {next:'Prepare it again with buoy.renewal.prepare, passing renewalId and resultArrMinor from buoy.account.inspect.'})
  if(!completed&&proposal.status!=='prepared')throw new ToolRefusal('native_conflict','This renewal outcome is already recorded.',{next:'Read it in decisions from buoy.account.inspect.'})
  if(!completed&&proposal.revision!==current.account.revision)throw refusal('revision_conflict',
   {next:'Inspect the account, then prepare the outcome again with buoy.renewal.prepare so it rests on current evidence.'})
  const {document}=await linkedRenewal(db,current.account.id,payload.renewalId)
  return {...current,proposal,payload,renewal:document,after:Number(payload.resultArrMinor),before:document.expectedArrMinor}
 }
 return {
  name:'buoy.'+scope,scope,title:'Record a prepared renewal outcome',
  description:'Record the customer’s answer on one renewal, won or lost, from the proposal ID returned by buoy.renewal.prepare. Whether the company offers another term, and at what price, is the owner’s own earlier decision, shown as offer in the renewal resource. Prepare the answer with renewalId, resultArrMinor (a yearly rate), the reason and evidence of the customer’s own answer. Always carries commitment, and money when the yearly amount changes, so company policy may hold it for a person. The record names you and your sponsor. Renewal reports count it, but hold a renewal back while a subscription reported on the account does not show the new term. A recorded outcome is final. It bills and sends nothing.',
  readOnly:false,classes:['commitment','money'],clauses:['RENEW-001','APPROVAL-001','AGENT-003','SURFACE-003'],untrusted:true,
  inputSchema:objectSchema({accountId:identifier,proposalId:identifier},['accountId','proposalId']),
  outputSchema:objectSchema({id:identifier,accountId:identifier,accountRevision:string,renewalId:identifier,outcome:string,resultArrMinor:count,currency:string,status:{const:'recorded'}},
   ['id','accountId','accountRevision','renewalId','outcome','resultArrMinor','currency','status']),
  target:(args,ctx)=>nativeCall(async()=>({kind:'account',id:(await admit(args,ctx)).account.id})),
  // A loss is measured by what is lost, so a value limit cannot wave it through as zero.
  classify:(args,ctx,completed)=>nativeCall(async()=>{
   const {before,after,renewal:{currency}}=await admit(args,ctx,!!completed)
   return [commitment(Math.max(before,after),currency),...(before!==after?[money(Math.abs(after-before),currency)]:[])]
  }),
  summary:(args,ctx)=>nativeCall(async()=>{
   const {account:{id},payload,renewal,before,after}=await admit(args,ctx)
   return {target:{id,name:renewal.name},items:['Record '+payload.outcome,'Term ending '+renewal.renewalDate,
    `Yearly amount ${after} ${renewal.currency} minor units, was ${before}`,'Reason '+payload.reason,'Evidence '+payload.evidence]}
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const {actor,person,account:{id},proposal,payload,renewal,after}=await admit(args,ctx)
   await recordRenewal(db,actor,proposal.id,ctx.approvalBatch)
   await refresh(env,person)
   return {result:{id:proposal.id,accountId:id,accountRevision:(await account(db,id)).revision,renewalId:payload.renewalId,outcome:payload.outcome,resultArrMinor:after,currency:renewal.currency,status:'recorded'}}
  }),
 }
}

/** From an empty installation to a decided renewal, each step under its own signed Business consent. */
export const firstUseTools=(env:Bindings)=>[saveTool(env),contractTool(env),recordTool(env)]
