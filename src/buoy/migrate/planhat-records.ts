import type {Json,ParsedRecord} from '../../modules/import-kit/src/d1/index.ts'
import {KIND} from '../imports/source'
import {parseAccount} from '../imports/validation'
import {addresses,addressKey} from './addresses'
import type {CarriedContact,CarriedNote,CarriedPlaybook,CarriedWork,MoveInRecord} from './carried'
import {key,stated,words} from './churnzero-records'
import {statedDay} from './dates'
import {planhatTerm} from './planhat-terms'
import {longestText} from './unfollowed'

type Row=Record<string,unknown>
// Names of the documented API lists. Other lists are counted and stay behind.
export const planhatLists=['companies','users','endusers','licenses','conversations','tasks','workflows'] as const
type List=typeof planhatLists[number]
type Count={collection:List;count:number;brought:number;reasons:Record<string,number>}
export const planhatColumns=['id','name','renewalDate','mailOptOut'] as const
const most=200
/** Company states that are no customer. Any other state arrives and is reviewed. */
const closed=['lost','prospect','coming']
export function refuseNoCustomer(status:unknown):void{
 const state=typeof status==='string'?status.trim().toLowerCase():''
 if(closed.includes(state))throw new Error(`Planhat calls this company ${state}, so it does not arrive as a customer.`)
}
/** Conversations the product recorded by itself, which are no note by a colleague. */
const messages=['email','chat','ticket']

/** The company's own field on End User, plain or under custom. */
const optOutOf=(row:Row,field:string)=>{
 const name=field.replace(/^custom\./,''),custom=row.custom as Row|null|undefined
 const holder=!field.startsWith('custom.')&&field in row?row:custom&&typeof custom==='object'&&name in custom?custom:null
 return holder&&{holder,name}
}

/** Read the lists of Planhat's API as one move. Nothing here becomes native
 * work, consent or a confirmed term: it is what the old product said. */
export function planhatMigration(data:Row,columns:Row,zone:string|undefined,target:(id:string)=>string):ParsedRecord[]{
 for(const [name,column] of Object.entries(columns))
  if(!(planhatColumns as readonly string[]).includes(name)||!(name==='mailOptOut'&&column===null)&&(typeof column!=='string'||!column.trim()))throw new Error('Map id, name, renewalDate and mailOptOut for Planhat. The other values come from the lists beside companies.')
 for(const field of ['id','name','renewalDate'])if(!columns[field])throw new Error(`Map the required ${field} column.`)
 const lists=new Map(planhatLists.map(name=>{
  const list=data[name]??[]
  if(!Array.isArray(list)||list.some(row=>!row||typeof row!=='object'||Array.isArray(row)))throw new Error(`${name} must be the list of records from Planhat.`)
  const seen=new Set<string>()
  for(const row of name==='companies'?[]:list as Row[]){
   const id=key(row._id)
   if(!id||seen.has(id))throw new Error(`${name} has a record ${id?`twice (_id ${id})`:'without an _id'}. Join its pages again.`)
   seen.add(id)
  }
  return [name,list as Row[]] as const
 })),rows=(name:List)=>lists.get(name)!
 const companies=rows('companies')
 if(!companies.length||companies.length>2000)throw new Error('Export must contain 1 to 2000 companies.')

 // Planhat has no single field for this, so nobody can tell who asked for no mail until the company names its own.
 const optOut=columns.mailOptOut as string|null|undefined
 if(rows('endusers').length&&optOut===undefined)throw new Error('Name the End User field that marks a person who asked for no mail in columns.mailOptOut, such as "custom.Marketing opt-out". Send null only if the company says it kept no such list in Planhat.')
 if(optOut&&!rows('endusers').some(row=>optOutOf(row,optOut)))throw new Error(`No End User has the field ${optOut}, so a person who asked for no mail would be missed. Check its name.`)
 const stopped=(row:Row)=>{const found=optOut?optOutOf(row,optOut):null;return !!found&&stated(found.holder,found.name)}
 const noSurveys=(row:Row)=>stated(row,'npsUnsubscribed')
 const mailboxes=(row:Row)=>[...new Set([row.email,...Array.isArray(row.otherEmails)?row.otherEmails:[]].flatMap(addresses))]

 const report=new Map<List,Count>(planhatLists.filter(name=>data[name]!==undefined&&name!=='companies').map(name=>[name,{collection:name,count:rows(name).length,brought:0,reasons:{}}]))
 const left=(name:List,reason:string)=>{const {reasons}=report.get(name)!;reasons[reason]=(reasons[reason]??0)+1}
 const byCompany=(name:List,refuse:(row:Row)=>string|null)=>{
  const grouped=new Map<string,Row[]>()
  for(const row of rows(name)){
   const reason=refuse(row),company=key(row.companyId)
   if(reason||!company){left(name,reason??'names no company');continue}
   grouped.set(company,[...grouped.get(company)??[],row])
  }
  return grouped
 }
 const said=(row:Row)=>[words(row.subject),words(row.description,longestText)].filter(Boolean).join(': ')
 const joined={
  endusers:byCompany('endusers',()=>null),
  licenses:byCompany('licenses',row=>['renewed','lost'].includes(String(row.renewalStatus))?'an earlier term, '+row.renewalStatus:null),
  conversations:byCompany('conversations',row=>messages.includes(String(row.type))?'a message, not a note':words(row.description,longestText)?null:'has no text'),
  tasks:byCompany('tasks',row=>row.status==='done'||row.dateDone?'already done':stated(row,'isArchived')?'archived':null),
  workflows:byCompany('workflows',row=>stated(row,'isArchived')||['completed','done','canceled','archived'].includes(String(row.status))?'already finished':null),
 }
 const users=new Map(rows('users').map(row=>[key(row._id)!,row]))
 const person=(id:unknown)=>{
  const row=users.get(key(id)??''),[email]=addresses(row?.email),name=words([row?.firstName,row?.lastName].filter(Boolean).join(' '))
  return row&&(email||name)?{name:name??email!,email:email??null}:null
 }
 const ids=companies.map(row=>key(row[String(columns.id)])??''),natives=companies.map(row=>key(row._id)??'')
 const times=(all:string[])=>all.reduce((counts,id)=>counts.set(id,(counts.get(id)??0)+1),new Map<string,number>())
 const idCounts=times(ids),nativeCounts=times(natives),arrived=new Set<string>()
 const dayOf=(row:Row,field:string)=>row[field]==null||row[field]===''?null:statedDay(row[field],field,zone)

 const accounts=companies.map((company,index):ParsedRecord=>{
  const id=ids[index],native=natives[index],pointer='/data/companies/'+index
  try{
   if(!id||id.length>200||/[\u0000-\u001f]/.test(id))throw new Error('Source ID must be nonempty text of at most 200 characters.')
   refuseNoCustomer(company.status)
   if(idCounts.get(id)!==1||!native||nativeCounts.get(native)!==1)throw new Error('Duplicate source ID; every occurrence is rejected.')
   const take=<T>(name:keyof typeof joined,map:(row:Row)=>T):T[]=>{
    const list=joined[name].get(native)??[]
    if(list.length>most)throw new Error(`This company has ${list.length} ${name}; at most ${most} fit. Leave out old ones.`)
    return list.map(map)
   }
   const term=planhatTerm(take('licenses',row=>row),company[String(columns.renewalDate)],String(columns.renewalDate),zone)
   const owner=person(company.owner)
   const moveIn:MoveInRecord={
    source:'planhat',sourceId:id,owner:owner?.email?{name:owner.name,email:owner.email}:null,
    healthScore:typeof company.h==='number'?String(company.h):null,contract:term.contract,
    contacts:take('endusers',(row):CarriedContact=>({id:key(row._id)!,name:words(row.name)??words([row.firstName,row.lastName].filter(Boolean).join(' '))??'Contact '+row._id,
     email:mailboxes(row).join(', ')||null,mail:stopped(row)?'stopped':'not-stopped',...(noSurveys(row)?{surveys:'stopped'}:{})})),
    openWork:take('tasks',(row):CarriedWork=>{
     const assignee=person(row.ownerId)
     // Planhat moved the due date from startTime to endTime in 2026.
     return {id:key(row._id)!,title:words(row.action)??'Task '+row._id,dueDate:dayOf(row,'endTime')??dayOf(row,'startTime'),
      assignee:assignee?.name??null,assigneeEmail:assignee?.email??null,playbook:null,detail:words(row.description,longestText)}
    }),
    notes:take('conversations',(row):CarriedNote=>{
     const [by]=Array.isArray(row.users)?row.users as Row[]:[],author=person(by?.id)?.name??words(by?.name)
     return {id:key(row._id)!,on:dayOf(row,'date'),text:(author?`${author}: `:'')+said(row),sentiment:null}
    }),
    playbooks:take('workflows',(row):CarriedPlaybook=>({id:key(row._id)!,name:(words(row.name)??'Workflow '+row._id)+(typeof row.percentDone==='number'?` (${row.percentDone}% done in Planhat)`:''),
     startedOn:dayOf(row,'startDate'),done:[],remaining:[]})),
   }
   const account=parseAccount({id:target(id),name:company[String(columns.name)],renewalDate:term.lastDay,noticeDays:term.noticeDays,renewalEvidence:term.evidence,billing:null,support:null})
   arrived.add(native)
   const used=new Set<string>([...Object.values(columns).map(String),'_id','owner','status','h'])
   return {kind:KIND,sourceId:id,pointer,payload:{account:{...account,moveIn} as unknown as Json,unmapped:Object.keys(company).filter(name=>!used.has(name)),...(term.unfollowed.length?{unfollowed:term.unfollowed}:{})}}
  }catch(error){return {kind:'migration-rejected',sourceId:`row-${index+1}`,pointer,payload:{reason:`${words(company.name)??'Company without a name'}: ${error instanceof Error?error.message:'Invalid company.'}`}}}
 })

 // Every record is counted: it came with its customer, or why not.
 for(const name of Object.keys(joined) as (keyof typeof joined)[])for(const [company,list] of joined[name]){
  if(arrived.has(company)){report.get(name)!.brought+=list.length;continue}
  for(const row of list)left(name,name==='endusers'&&stopped(row)?'asked for no mail and belongs to a company that does not arrive; the address stays stopped here':'belongs to a company that does not arrive')
 }
 const keys=(asked:(row:Row)=>boolean)=>[...new Set(rows('endusers').filter(asked).flatMap(mailboxes).map(addressKey))]
 const stops=keys(stopped),surveyStops=keys(noSurveys),askedForNoSurveys=rows('endusers').filter(noSurveys).length
 return [
  ...[...report.values()].map((entry):ParsedRecord=>({kind:'migration-carried',sourceId:'collection-'+entry.collection,pointer:'/data/'+entry.collection,
   payload:{...entry,...(entry.collection==='endusers'?{...(stops.length?{stops}:{}),...(askedForNoSurveys?{askedForNoSurveys,surveyStops}:{})}:{})}})),
  ...accounts,
  ...Object.entries(data).filter(([name])=>!(planhatLists as readonly string[]).includes(name)).map(([name,list]):ParsedRecord=>({kind:'migration-unmapped',sourceId:'collection-'+name,pointer:'/data/'+name.replaceAll('~','~0').replaceAll('/','~1'),
   payload:{collection:name,count:Array.isArray(list)?list.length:1,reason:'This record kind is not mapped. No native records or automation are created.'}})),
 ]
}
