import {calendarDay} from './dates'
import type {CarriedContact,CarriedNote,CarriedPlaybook,CarriedWork,MoveInRecord} from './carried'

type Row=Record<string,unknown>
type Collection={name:string;count:number;brought:number;reasons:Record<string,number>}
// Names of the documented REST entities. Other collections stay unmapped.
export const churnzeroEntities=['Contact','UserAccount','Task','Note','Journey','JourneyMilestone','JourneyProgress','JourneyMilestoneStepProgress'] as const
type Entity=typeof churnzeroEntities[number]
const most=200,longest=2000

const key=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)||typeof value==='string'&&value.trim()?String(value).trim():null
const words=(value:unknown,limit=500)=>{
 if(typeof value!=='string')return null
 const plain=value.replace(/<(?:br|\/p|\/div|\/li)[^>]*>/gi,' ').replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,'&')
  .replace(/[\u0000-\u001f\s]+/g,' ').trim()
 return plain?plain.length>limit?plain.slice(0,limit-1)+'…':plain:null
}

/** Join the exported records to their customer. Nothing here becomes native
 * work, consent or a confirmed term: it is what the old product said. */
export function churnzeroRecords(data:Row,zone:string|undefined){
 const present=churnzeroEntities.filter(name=>data[name]!==undefined)
 const rows=(name:Entity):Row[]=>{
  const list=data[name]??[]
  if(!Array.isArray(list)||list.some(row=>!row||typeof row!=='object'||Array.isArray(row)))throw new Error(`${name} must be the list of records from ChurnZero.`)
  const seen=new Set<string>()
  for(const row of list as Row[]){
   const id=key(row.Id)
   if(!id||seen.has(id))throw new Error(`${name} has a record ${id?`twice (Id ${id})`:'without an Id'}. Join its pages again.`)
   seen.add(id)
  }
  return list as Row[]
 }
 const date=(value:unknown)=>typeof value==='string'&&value.trim()?calendarDay(value.trim(),zone):null
 const report=new Map<Entity,Collection>(present.map(name=>[name,{name,count:rows(name).length,brought:0,reasons:{}}]))
 const left=(name:Entity,reason:string)=>{const entry=report.get(name)!;entry.reasons[reason]=(entry.reasons[reason]??0)+1}
 const byAccount=(name:Entity,keep:(row:Row)=>string|null)=>{
  const grouped=new Map<string,Row[]>()
  for(const row of rows(name)){
   const reason=keep(row),account=key(row.AccountId)
   if(reason||!account){left(name,reason??'names no account');continue}
   grouped.set(account,[...grouped.get(account)??[],row])
  }
  return grouped
 }
 const users=new Map(rows('UserAccount').map(row=>[key(row.Id)!,row]))
 const journeys=new Map(rows('Journey').map(row=>[key(row.Id)!,words(row.Name)??'Journey '+row.Id]))
 const milestones=new Map(rows('JourneyMilestone').map(row=>[key(row.Id)!,words(row.Name)??'Milestone '+row.Id]))
 const contacts=byAccount('Contact',()=>null)
 const tasks=byAccount('Task',row=>row.IsClosed===true?'already closed':null)
 const notes=byAccount('Note',row=>words(row.Content,longest)?null:'has no text')
 const progress=byAccount('JourneyProgress',row=>row.IsCompleted===true?'already finished':null)
 const steps=new Map<string,Row[]>()
 for(const row of rows('JourneyMilestoneStepProgress')){const run=String(row.JourneyInstanceId);steps.set(run,[...steps.get(run)??[],row])}
 const person=(id:unknown)=>{
  const row=users.get(key(id)??''),email=words(row?.Email),name=words(row?.Name)
  return row&&(email||name)?{name:name??email!,email:email?.toLowerCase()??null}:null
 }
 const unmet=new Set<string>([contacts,tasks,notes,progress].flatMap(group=>[...group.keys()]))

 function carry(account:Row,sourceId:string,amountCurrency:unknown):MoveInRecord{
  const id=key(account.Id)
  if(!id)throw new Error('ChurnZero accounts need their Id to join the other records.')
  unmet.delete(id)
  const take=<T>(name:Entity,group:Map<string,Row[]>,map:(row:Row)=>T):T[]=>{
   const list=group.get(id)??[]
   if(list.length>most)throw new Error(`This account has ${list.length} ${name} records; at most ${most} fit. Leave out old ones.`)
   if(list.length)report.get(name)!.brought+=list.length
   return list.map(map)
  }
  const owner=person(account.UserAccountId),currency=words(amountCurrency,3)?.toUpperCase()??null
  const stated=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim():typeof value==='number'?String(value):null
  return {
   source:'churnzero',sourceId,owner:owner?.email?{name:owner.name,email:owner.email}:null,
   healthScore:stated(account.PrimaryChurnScoreValue),contract:{amount:stated(account.TotalContractAmount),currency,startDate:date(account.StartDate)},
   contacts:take('Contact',contacts,(row):CarriedContact=>({id:key(row.Id)!,name:words(row.FullName)??words(row.Name)??words([row.FirstName,row.LastName].filter(Boolean).join(' '))??'Contact '+row.Id,
    email:words(row.Email)?.toLowerCase()??null,mail:row.MarketingEmailUnsubscribed===true?'stopped':'not-stopped'})),
   openWork:take('Task',tasks,(row):CarriedWork=>{
    const assignee=person(row.UserAccountId)
    return {id:key(row.Id)!,title:words(row.Subject)??'Task '+row.Id,dueDate:date(row.DueDate),assignee:assignee?.name??null,assigneeEmail:assignee?.email??null,
     playbook:row.JourneyId==null?null:journeys.get(key(row.JourneyId)??'')??'Journey '+row.JourneyId,detail:words(row.Comments,longest)}
   }),
   notes:take('Note',notes,(row):CarriedNote=>({id:key(row.Id)!,on:date(row.NoteDate),text:words(row.Content,longest)!,sentiment:words(row.Sentiment)})),
   playbooks:take('JourneyProgress',progress,(row):CarriedPlaybook=>{
    const run=steps.get(String(row.JourneyInstanceId))??[],done:string[]=[],remaining:string[]=[]
    if(run.length)report.get('JourneyMilestoneStepProgress')!.brought+=run.length
    for(const milestone of new Set(run.map(step=>key(step.JourneyMilestoneId)??''))){
     const name=milestones.get(milestone)??'Milestone '+milestone
     ;(run.filter(step=>key(step.JourneyMilestoneId)===milestone).every(step=>step.IsCompleted===true)?done:remaining).push(name)
    }
    return {id:key(row.Id)!,name:journeys.get(key(row.JourneyId)??'')??'Journey '+row.JourneyId,startedOn:date(row.BeginDate),done,remaining}
   }),
  }
 }
 /** Every exported record is counted: it came with its customer, or why not. */
 function collections():Collection[]{
  for(const [name,group] of [['Contact',contacts],['Task',tasks],['Note',notes],['JourneyProgress',progress]] as const)
   for(const [account,list] of group)if(unmet.has(account))for(let i=0;i<list.length;i++)left(name,name==='Contact'&&list[i].MarketingEmailUnsubscribed===true?'asked for no mail but belongs to an account that does not arrive':'belongs to an account that does not arrive')
  const orphans=(report.get('JourneyMilestoneStepProgress')?.count??0)-(report.get('JourneyMilestoneStepProgress')?.brought??0)
  if(orphans)report.get('JourneyMilestoneStepProgress')!.reasons['belongs to a journey that does not arrive']=orphans
  return [...report.values()]
 }
 return {present:present.length>0,carry,collections}
}
