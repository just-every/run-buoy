import type {Bindings} from '../../auth.server'
import {ToolRefusal,type ToolContext,type ToolDefinition} from '../../modules/agent-door/index.ts'
import {withMoneyDisplay} from '../../modules/agent-door/page-words.ts'
import {canonicalJson} from '../../modules/import-kit/src/d1/index.ts'
import {refreshAccountConsumers} from '../account-consumers'
import {account,saveAccount} from '../accounts'
import {Problem,now,stmt,type Actor} from '../core'
import {MINOR_UNITS,spokenAmount} from '../currencies'
import type {Account} from '../health'
import {keepBillingFacts,parseAccount} from '../imports/validation'
import {asOfferedWords,coveredByOffer} from '../renewals/as-offered'
import {contractRenewalId,reviewedRenewal} from '../renewals/deferred'
import {nextNotice,nextTerms,outcomeWords} from '../renewals/next-terms'
import {linkedRenewal} from '../renewals/outcomes'
import {changeWords,describeTerms,namedTerms,recordedTerms,termAmounts,termChange,type TermChange} from '../revenue/change'
import {TERM_MEANING,annualTotals,calculateRevenue,confirmedContract} from '../revenue/model'
import {ANY_CONFIRMATION,standingTerms,statedTerms,termsOn} from '../revenue/terms'
import {saveContract} from '../revenue/write'
import {confirmedYear} from '../revenue/year'
import {recordRenewal} from '../work'
import {permitted} from './account'
import {NEXT_TERMS_SCOPES} from './authority'
import {nativeActor,nativeCall} from './native'
import {SPONSOR,ownershipWords,ownershipWrites,sponsorOwnership} from './ownership'
import {refusal} from './refusal'
import {correctableContractSchema,datesConfirmed,identifier,objectSchema,string} from './schema'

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
export async function refresh(env:Bindings,person:Actor){
 for(let attempt=0;attempt<5;attempt++){
  try{return await refreshAccountConsumers(env,person)}
  catch(error){if(!(error instanceof Error)||!/constraint|SQLITE_CONSTRAINT/i.test(error.message)){console.error('Account refresh deferred to the hourly job',error);return}}
 }
}
const today=()=>now().slice(0,10)
/** What the customer has now, or the first agreed terms when none has begun. */
const currentTerms=async(db:D1Database,accountId:string)=>statedTerms(termsOn(await recordedTerms(db,accountId),today(),ANY_CONFIRMATION))?.contract??null

const columns=['name','renewalDate','noticeDays','renewalEvidence','billing','support'] as const
const plural=(count:number,one:string)=>`${count} ${one}${count===1?'':'s'}`
/** Each saved value the way the person approving it would write it. */
const said:Record<typeof columns[number],(value:Pick<Account,typeof columns[number]>)=>string>={
 name:value=>'Name: '+value.name,
 renewalDate:value=>'Renewal date: '+value.renewalDate,
 noticeDays:value=>'Notice period: '+(value.noticeDays===null?'not confirmed':plural(value.noticeDays,'day')),
 renewalEvidence:value=>'Renewal evidence: '+value.renewalEvidence,
 billing:({billing})=>'Invoice: '+(billing?`${spokenAmount(billing.totalMinor,billing.currency)} due ${billing.dueDate}, ${spokenAmount(billing.allocatedMinor,billing.currency)} paid, ${spokenAmount(billing.creditsMinor,billing.currency)} credited${billing.failedPayment?`, a payment failed on ${billing.failedPayment.on} (${billing.failedPayment.reason})`:''}; ${billing.reference}, observed ${billing.observedAt}`:'none'),
 support:({support})=>{
  if(!support)return 'Support: none'
  const {openTickets,urgentTickets,reference,observedAt,defectIds}=support as typeof support&{defectIds?:string[]}
  return `Support: ${plural(openTickets,'open ticket')}, ${urgentTickets} urgent${defectIds?.length?', defects '+defectIds.join(', '):''}; ${reference}, observed ${observedAt}`
 },
}
/** What a changed date or notice period means: the last day to give notice, and terms that go on as recorded. */
async function dateWords(db:D1Database,prior:Account,value:Pick<Account,'id'|'renewalDate'|'noticeDays'>){
 const last=({renewalDate,noticeDays}:Pick<Account,'renewalDate'|'noticeDays'>)=>noticeDays===null?null:new Date(Date.parse(renewalDate)-noticeDays*86400000).toISOString().slice(0,10)
 const [before,after]=[prior,value].map(last),terms=await currentTerms(db,value.id)
 return [...(before===after?[]:[`Last day to give notice: ${after??'not known'}${after&&after<today()?', already gone by':''}, was ${before??'not known'}`]),
  ...(terms&&terms.contractEnd!==value.renewalDate?[`The recorded terms still run through ${terms.contractEnd}. This changes the account, not those terms.`]:[])]
}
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
  const owned=args.owner===undefined||completed?null:await sponsorOwnership(db,person,id)
  return {person,actor,prior,value,owned}
 }
 return {
  name:'buoy.'+scope,scope,title:'Add or refresh one customer account',
  description:'Buoy knows only customers recorded here. One who signed in another tool, such as a proposal, quoting or billing tool, is missing from every renewal list until you add them. Add one customer with your own stable accountId, name, renewalDate (the last day the current contract covers), noticeDays and the renewalEvidence that proves the date. Send owner as sponsor when the person you work for looks after this customer: buoy.renewals.update works only on a renewal they own, and an account without an owner opens renewals without one. To refresh an account, send its accountRevision and only the fields that changed. support holds what the customer complains about: ticket counts and a reference naming the complaint. billing holds one invoice, with failedPayment when a payment on it failed. Send null to clear either. An omitted failedPayment stays with the same invoice and null removes it. A subscription is not taken here: only the integration API can change or clear one, and a call that sends one saves nothing. Health is recalculated at once: an urgent or overdue item makes the account at-risk. Record what the source says, with its observedAt date. Then record what they bought with buoy.account.contract.',
  readOnly:false,classes:['standard','commitment'],clauses:['ACCOUNT-001','RENEW-001','SURFACE-002'],untrusted:true,
  inputSchema:objectSchema({accountId:accountKey,accountRevision:string,name:{...string,maxLength:200},renewalDate:{...day,description:'Last day the current contract covers, the same day as contractEnd.'},
   noticeDays:{...count,maximum:3650,type:['integer','null'],description:'Days of notice before renewal. null when nobody has confirmed it; never send a guess. 0 is a confirmed 0.'},renewalEvidence:short,
   support:{...objectSchema({observedAt:day,reference:short,openTickets:count,urgentTickets:count,
    defectIds:{type:'array',maxItems:20,items:{...string,maxLength:80}}},['observedAt','reference','openTickets','urgentTickets']),type:['object','null']},
   billing:{...objectSchema({observedAt:day,reference:short,currency:{type:'string',pattern:'^[A-Z]{3}$'},totalMinor:count,creditsMinor:count,allocatedMinor:count,dueDate:day,
     failedPayment:{...objectSchema({on:day,reason:{...string,maxLength:200}},['on','reason']),type:['object','null']}},
    ['observedAt','reference','currency','totalMinor','creditsMinor','allocatedMinor','dueDate']),type:['object','null']},
   owner:{enum:[SPONSOR],description:'Gives an account nobody owns, and its open renewals nobody owns, to the person you work for. An account of another person is refused.'}},['accountId']),
  outputSchema:objectSchema({id:identifier,revision:string,status:{enum:['created','updated']}},['id','revision','status']),
  target:(args,ctx)=>nativeCall(async()=>({kind:'account',id:(await admit(args,ctx)).value.id})),
  // Moving the date of an account with recorded terms changes when the company is bound.
  classify:(args,ctx,completed)=>nativeCall(async()=>{
   const {prior,value}=await admit(args,ctx,!!completed)
   const terms=prior&&(prior.renewalDate!==value.renewalDate||prior.noticeDays!==value.noticeDays)?await currentTerms(db,value.id):null
   return terms?[...standard,commitment(annualTotals(terms).arrMinor,terms.currency)]:standard
  }),
  summary:(args,ctx)=>nativeCall(async()=>{
   const {person,prior,value,owned}=await admit(args,ctx),dates=prior&&(prior.renewalDate!==value.renewalDate||prior.noticeDays!==value.noticeDays)?await dateWords(db,prior,value):[]
   return {target:{id:value.id,name:value.name},items:[prior?'Refresh account '+value.id:'Add account '+value.id,
    ...columns.filter(key=>!prior||canonicalJson(prior[key])!==canonicalJson(value[key]))
     .map(key=>said[key](value)+(prior?`, was ${said[key](prior).replace(/^[^:]+: /,'')}`:'')),...dates,...(owned?ownershipWords(owned,person.displayName):[])]}
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const {person,actor,prior,owned,value:{id,...value}}=await admit(args,ctx)
   await saveAccount(db,actor,prior?{...value,billing:value.billing&&{...value.billing,failedPayment:value.billing.failedPayment??null},revision:prior.revision}:{...value,id},prior?id:undefined,ctx.approvalBatch,owned?ownershipWrites(db,actor,owned):[])
   await refresh(env,person)
   return {result:{id,revision:(await account(db,id)).revision,status:prior?'updated':'created'}}
  }),
 }
}

/** Changed terms commit the company to their yearly amount, and move money when it differs from the terms before. */
function termClasses({contract,against,unchanged}:TermChange):Classes{
 if(!against||unchanged)return standard
 const {currency}=contract,after=annualTotals(contract).arrMinor,before=annualTotals(against).arrMinor
 return [commitment(after,currency),...(currency!==against.currency?[money(after,currency)]:after!==before?[money(Math.abs(after-before),currency)]:[])]
}
function contractTool(env:Bindings):ToolDefinition{
 const db=env.DB,scope='account.contract'
 const admit=async(args:Args,ctx:ToolContext,completed=false)=>{
  const current=await permitted(env,ctx,scope,String(args.accountId))
  if(!completed&&current.account.revision!==args.accountRevision)throw refusal('revision_conflict',inspectNext)
  const contract=confirmedContract(args.contract),versions=await recordedTerms(db,current.account.id)
  if(!completed)namedTerms(versions,contract)
  // Asked before anybody is asked to approve these terms.
  const yearConfirmed=completed?null:confirmedYear(args.datesConfirmed,standingTerms(versions).map(v=>v.contract),(await account(db,current.account.id)).renewalDate,contract,today())
  return {...current,contract,yearConfirmed,change:termChange(versions,contract)}
 }
 return {
  name:'buoy.'+scope,scope,title:'Record signed recurring terms',
  description:'Record what one customer signed, here or in another tool: product, quantity, and the total each line costs per month or year in native minor units, with entitlements, term dates and the signed source. contractEnd is the last day the contract covers: three months from 1 March end on 31 May, not 1 June. The record names you and your sponsor as the one who stated the terms, never a person’s confirmation. The answer gives arrMinor, a yearly rate, and termMinor, what the whole signed term brings: compare termMinor with the signed total. Record terms as soon as they are agreed, also before their first day: the running terms stay in force, and the new ones take over by themselves on contractStart. To correct recorded terms, also their first day, send the right terms with corrects set to the contractStart they are recorded with now: they take that place from the start, whenever the correcting paper was signed, and their open renewal moves along. Without corrects the same contractStart again restates those terms, and a later one is a new term. Dates that look like the right paper with the wrong year are refused with a question: check the paper before you answer it. effect says in words what stays in force and what starts when. The renewal opens once contractEnd is inside the company lead time; renewalId stays null until then. The first record is standard work. Later terms that differ carry commitment, and money when the yearly amount changes. Record only what the signed source says; nothing is billed or sent.',
  readOnly:false,classes:['standard','commitment','money'],clauses:['ACCOUNT-001','RENEW-001','SURFACE-003'],untrusted:true,
  inputSchema:objectSchema({accountId:identifier,accountRevision:string,contract:correctableContractSchema,datesConfirmed},['accountId','accountRevision','contract']),
  outputSchema:objectSchema({id:identifier,revision:string,status:{enum:['active','scheduled','expired']},effect:{type:'array',items:string},arrMinor:count,termMonths:{type:['integer','null']},termMinor:{type:['integer','null']},currency:string,amounts:string,renewalId:{type:['string','null']}},
   ['id','revision','status','effect','arrMinor','termMonths','termMinor','currency','amounts','renewalId']),
  target:(args,ctx)=>nativeCall(async()=>({kind:'account',id:(await admit(args,ctx)).account.id})),
  classify:(args,ctx,completed)=>nativeCall(async()=>termClasses((await admit(args,ctx,!!completed)).change)),
  summary:(args,ctx)=>nativeCall(async()=>{
   const {account:{id},contract,yearConfirmed,change}=await admit(args,ctx)
   return {target:{id,name:(await account(db,id)).name},items:['Recurring terms recorded by an agent',describeTerms(contract),`Source ${contract.source.reference}, confirmed ${contract.source.confirmedOn}`,...(yearConfirmed?[yearConfirmed]:[]),...changeWords(change)]}
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const {actor,person,account:{id,revision},contract,change}=await admit(args,ctx)
   await saveContract(db,actor,id,{revision,contract,datesConfirmed:args.datesConfirmed},ctx.approvalBatch)
   await refresh(env,person)
   const renewalId=await contractRenewalId(db,id,contract)
   return {result:{id,revision:(await account(db,id)).revision,status:calculateRevenue(contract,today()).status,effect:changeWords(change),arrMinor:annualTotals(contract).arrMinor,...termAmounts(contract),currency:contract.currency,amounts:TERM_MEANING,renewalId}}
  }),
 }
}

function recordTool(env:Bindings):ToolDefinition{
 const db=env.DB,scope='renewal.record'
 const admit=async(args:Args,ctx:ToolContext,completed=false)=>{
  const current=await permitted(env,ctx,scope,String(args.accountId))
  const proposal=await stmt(db,"SELECT id,status,payload,account_revision AS revision,prepared_at AS preparedAt FROM buoy_proposals WHERE id=? AND account_id=? AND kind='renewal'",args.proposalId,current.account.id)
   .first<{id:string;status:string;payload:string;revision:string;preparedAt:string}>()
  if(!proposal)throw refusal('resource_unavailable')
  const payload=JSON.parse(proposal.payload) as Record<string,string>
  if(!payload.renewalId)throw new ToolRefusal('native_conflict','This proposal names no renewal, so no report could count its outcome.',
   {next:'Use the renewalId on the buoy.renewals.list worklist. Prepare again with buoy.renewal.prepare and the resulting yearly rate as resultArrMinor.'})
  if(!completed&&proposal.status!=='prepared')throw new ToolRefusal('native_conflict','This renewal outcome is already recorded.',{next:'Read it in decisions from buoy.account.inspect.'})
  if(!completed&&proposal.revision!==current.account.revision)throw refusal('revision_conflict',
   {next:'Inspect the account, then prepare the outcome again with buoy.renewal.prepare so it rests on current evidence.'})
  const {document:stored,paperwork}=await linkedRenewal(db,current.account.id,payload.renewalId),contract=nextTerms(payload)
  // A repeat of the original deferral is still measured at its own rate.
  const document=completed&&payload.outcome==='deferred'
   ?{...stored,currency:payload.currency,expectedArrMinor:Number(payload.resultArrMinor),asOffered:undefined}
   :reviewedRenewal(stored,payload)
  const missing=contract?NEXT_TERMS_SCOPES.filter(scope=>!ctx.scopes.includes(scope)):[]
  if(missing.length)throw new ToolRefusal('insufficient_scope',`This outcome also records the next terms and the renewal date, which needs ${missing.join(' and ')} beside renewal.record.`,
   {next:`Request a token that includes renewal.record, ${NEXT_TERMS_SCOPES.join(' and ')}. An owner or administrator can also approve the prepared outcome in Buoy.`})
  const after=Number(payload.resultArrMinor),before=document.expectedArrMinor,{currency}=document
  // A loss is measured by what is lost, so a value limit cannot wave it through as zero.
  const classes:Classes=[commitment(Math.max(before,after),currency),...(before!==after?[money(Math.abs(after-before),currency)]:[])]
  // A replay reads how the answer was recorded, not how it would be decided today.
  const notice=nextNotice(payload),newNotice=notice!==undefined&&notice!==(await account(db,current.account.id)).noticeDays
  const asOffered=document.asOffered??(completed||newNotice?null:await coveredByOffer(db,{accountId:current.account.id,renewal:document,paperwork,contract,after,preparedAt:proposal.preparedAt,envelope:current.actor.door!.envelope,agent:ctx.agent,classes}))
  return {...current,proposal,payload,renewal:document,contract,after,asOffered,classes:asOffered?standard:classes}
 }
 return {
  name:'buoy.'+scope,scope,title:'Record a prepared renewal outcome',
  description:'Record the customer’s answer on one renewal, won or lost, from the proposal ID returned by buoy.renewal.prepare. Whether the company offers another term, and at what price, is the owner’s own earlier decision, shown as offer in the renewal resource. Prepare the answer with renewalId, resultArrMinor (a yearly rate), the reason and evidence of the customer’s own answer. Carries commitment, and money when the yearly amount changes, so company policy may hold it for a person. Only when the owner has allowed it, an answer whose nextContract is exactly the saved offer in price, length, quantity and first day counts as standard work instead, and is listed for the owner afterwards. An outcome prepared before that keeps waiting for its yes. When the prepared outcome carries nextContract, this one call also records those terms and moves the account’s renewal date, so do not call buoy.account.contract or buoy.account.save for them; it then needs account.contract and account.save beside its own scope. effect says in words what changed. The record names you and your sponsor. Renewal reports count it, but hold a renewal back while a subscription reported on the account does not show the new term. A recorded outcome cannot be undone. It bills and sends nothing.',
  readOnly:false,classes:['standard','commitment','money'],clauses:['RENEW-001','APPROVAL-001','AGENT-003','SURFACE-003'],untrusted:true,
  inputSchema:objectSchema({accountId:identifier,proposalId:identifier},['accountId','proposalId']),
  outputSchema:objectSchema({id:identifier,accountId:identifier,accountRevision:string,renewalId:identifier,outcome:string,resultArrMinor:count,currency:string,effect:{type:'array',items:string},renewalDate:day,status:{const:'recorded'}},
   ['id','accountId','accountRevision','renewalId','outcome','resultArrMinor','currency','effect','renewalDate','status']),
  target:(args,ctx)=>nativeCall(async()=>({kind:'account',id:(await admit(args,ctx)).account.id})),
  classify:(args,ctx,completed)=>nativeCall(async()=>(await admit(args,ctx,!!completed)).classes),
  summary:(args,ctx)=>nativeCall(async()=>{
   const {account:{id},proposal,payload,renewal,asOffered}=await admit(args,ctx)
   const items=await outcomeWords(db,await account(db,id),{accountRevision:proposal.revision,payload})
   if(!items)throw refusal('revision_conflict',{next:'The renewal changed. Prepare the outcome again with buoy.renewal.prepare.'})
   return {target:{id,name:renewal.name},items:asOffered?[...items,asOfferedWords(asOffered)]:items}
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const {actor,person,account:{id},proposal,payload,renewal,contract,after,asOffered}=await admit(args,ctx)
   const change=contract&&termChange(await recordedTerms(db,id),contract)
   await recordRenewal(db,actor,proposal.id,ctx.approvalBatch,asOffered)
   await refresh(env,person)
   const {revision,renewalDate}=await account(db,id)
   const resumed=payload.resumedTerms?[`Recorded the final answer for ${renewal.contractStart} through ${renewal.renewalDate}, previously deferred. The account date is ${renewalDate}.`]:[]
   return {result:{id:proposal.id,accountId:id,accountRevision:revision,renewalId:payload.renewalId,outcome:payload.outcome,resultArrMinor:after,currency:renewal.currency,effect:[...resumed,...(change?changeWords(change):[]),...(asOffered?[asOfferedWords(asOffered)]:[])],renewalDate,status:'recorded'}}
  }),
 }
}

/** From an empty installation to a decided renewal, each step under its own signed Business consent. */
export const firstUseTools=(env:Bindings)=>[saveTool(env),contractTool(env),recordTool(env)].map(tool=>withMoneyDisplay(tool,{money:MINOR_UNITS,commitment:MINOR_UNITS}))
