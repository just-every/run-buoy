import type {Bindings} from '../../auth.server'
import type {ToolContext,ToolDefinition} from '../../modules/agent-door/index.ts'
import {agentSources,planImport,readImport,type AgentSource,type PlanInput} from '../imports/agent'
import {sheetFields} from '../migrate/carried'
import {fields} from '../migrate/source'
import {doorPredicate,type ImportScope} from './authority'
import {nativeActor,nativeCall} from './native'
import {refusal} from './refusal'
import {identifier,objectSchema,string} from './schema'

type Args=Record<string,unknown>
const source={enum:[...agentSources]},nullable={type:['string','null']}
async function admitted(env:Bindings,ctx:ToolContext,scope:ImportScope){
 if(!ctx.consent)throw refusal('insufficient_scope')
 const {actor,person}=await nativeActor(env,ctx,scope,true)
 if(person.role!=='owner')throw refusal('native_authority_refused',{next:'Only the owner’s own delegation can prepare or read an import. Ask the owner to sponsor it.'})
 return ()=>doorPredicate(actor,false,scope)
}

// The names a mapping may hold, so a misspelt one is refused by the door.
const columns=objectSchema({...Object.fromEntries([...fields,...sheetFields,'churnScore'].map(field=>[field,string])),
 mailOptOut:{...string,type:['string','null'],description:'Planhat only: the End User field that marks a person who asked for no mail. null when the company kept no such list there.'},
 churnScoreFactors:{type:['string','object']},journeyDefinitions:{type:'object'}},['id','name','renewalDate'])

/** Everything before and after the owner's one decision, the exact plan. */
export function importTools(env:Bindings):ToolDefinition[]{
 const common=(scope:ImportScope)=>({name:'buoy.'+scope,scope,classes:['standard' as const],clauses:['DATA-001','IMPORT-001'],untrusted:true,
  target:(args:Args,ctx:ToolContext)=>nativeCall(async()=>{await admitted(env,ctx,scope);return {kind:'import',id:String(args.source)}}),
  classify:(_args:Args,ctx:ToolContext)=>nativeCall(async()=>{await admitted(env,ctx,scope);return [{class:'standard' as const,facts:{measure:1}}]})})
 return [{
  ...common('import.plan'),readOnly:false,title:'Prepare a move from another product',
  description:'Turn an export into an import plan for the owner to approve. Nothing changes until they do. Send the export of a product unchanged; clean up a sheet kept by hand first. Give columns naming the source field for id, name, renewalDate and, where the source has them, noticeDays, renewalEvidence and contractCurrency (ChurnZero, csv). renewalDate is the last covered day. A spreadsheet goes as source csv, one line of column names first and one row for each customer; its columns can also name ownerEmail (the colleague here who looks after the customer), contactName, contactEmail, askedForNoMail (true, false or empty; needed with a contact), askedForNoSurveys (the same words), contractAmount and note. For ChurnZero send JSON: accounts with every Account record, plus Contact, UserAccount, Task, Note, Journey, JourneyMilestone, JourneyProgress and JourneyMilestoneStepProgress as exported, all pages joined. They arrive on their customer: owner, contacts, open work, notes, halfway playbooks, health score and stated amounts. For Planhat send JSON with the API lists companies, users, endusers, licenses, conversations, tasks and workflows, and columns {"id":"_id","name":"name","renewalDate":"customerTo","mailOptOut":"custom.No mail"}, with the company’s own name for the last one and no other column: owners, notice periods, currencies and evidence come from those lists. timeZone is where dates were typed, such as Europe/Berlin; without it a UTC moment is refused, never guessed. A missing notice period arrives as not confirmed. Every ChurnZero Contact needs its MarketingEmailUnsubscribed field. Once the owner applies a plan, addresses that asked for no mail stay stopped here on every account, and only the owner can lift that. People who asked for no surveys (npsUnsubscribed in Planhat) get none from here, and their ordinary mail goes on. An export or mapping that cannot be read is refused and not stored. The answer counts what arrives, what is rejected and why, and which owners are not staff here yet. notFollowed names each customer whose export states a notice day that is not followed here, or a text that was cut, so you can settle it with the owner. Give the owner reviewUrl. A later export of the same product updates the earlier import, except customers edited or worked on here since: kept.exportSays names what the export has otherwise for each of them, so it can be brought over by hand. A wish for no mail in it has no day, so somebody who asked for mail again here keeps that yes: kept.mailAgain names them. State nothing-new means the export holds nothing to approve. Keep the same id field.',
  inputSchema:objectSchema({source,export:{type:'string',minLength:1,maxLength:900000},format:{enum:['json','csv']},columns,
   dateOrder:{enum:['iso','day-first','month-first']},timeZone:{...string,maxLength:100},replacePlanId:identifier},['source','export','format','columns']),
  outputSchema:{type:'object',required:['source','planId','uploadId','fingerprint','state','reviewUrl','customers','rejected'],properties:{source,planId:nullable,uploadId:nullable,fingerprint:nullable,state:{enum:['waiting-for-owner','nothing-new']},reviewUrl:nullable,customers:{type:'object'},rejected:{type:'object'}}},
  summary:args=>({target:{id:String(args.source)},items:['Prepare an import from '+args.source+' for the owner to approve',String(args.export).length+' characters of '+args.format]}),
  run:(args,ctx)=>nativeCall(async()=>({result:await planImport(env,args as unknown as PlanInput,await admitted(env,ctx,'import.plan'))})),
 },{
  ...common('import.read'),readOnly:true,title:'Check a move against its export',
  description:'Read the import that waits for the owner, the one that was applied, and every customer it brought as they are here now, with totals: customers, owners, notice periods not confirmed, contacts, people the export says asked for no mail or for no surveys, open work, notes and stated amounts by currency. Compare them with the export. openWorkHere counts carried work already brought over with buoy.task.create. unchangedSinceImport is null while a plan waits and after a customer of the import was erased. Pass next as after for the following page.',
  inputSchema:objectSchema({source,after:identifier},['source']),
  outputSchema:{type:'object',required:['source','waiting','applied','totals','accounts','next'],properties:{source,waiting:{type:['object','null']},applied:{type:['object','null']},totals:{type:'object'},accounts:{type:'array',items:{type:'object'}},next:{type:['string','null']}}},
  run:(args,ctx)=>nativeCall(async()=>({result:await readImport(env,args.source as AgentSource,String(args.after??''),await admitted(env,ctx,'import.read'))})),
 }]
}
