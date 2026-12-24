import type {Actor} from '../core'
import {stopKeys,stopWords} from '../outreach/stops'
import {commercialFor,readableIds,roleAccess,roleFence,scopeFence,scopeImage,type RoleAccess} from '../roles/access'
import {colleagues,type Colleague,type NoticeDay} from './days'

export type DirectedDay=NoticeDay&{
 /** Why it goes to this person when they do not look after the customer themselves. */
 why:string|null
 /** Whether this person may read what the terms are worth and what was offered. */
 money:boolean
}
export interface Reader {person:Colleague;actor:Actor;access:RoleAccess;days:DirectedDay[]
 /** Asked for no mail. Their days stand on their own first page, and the owner of the installation is mailed about them. */
 silent:boolean}

const staff=(person:Colleague|undefined)=>person?.status==='active'&&!person.portal?person:undefined
const actorOf=({id,role,name}:Colleague):Actor=>({id,role,displayName:name,kind:'person'})

/** One person for each day: who looks after the customer, or their cover while they are away.
 * The owner of the installation gets the rest: nobody named, not signed in, no longer here, not allowed to open that customer, or asked for no mail.
 * `refused` names people whose stop only the company's mail relay holds. */
export async function noticeReaders(db:D1Database,days:NoticeDay[],today:string,refused:ReadonlySet<string>=new Set()){
 const people=await colleagues(db,today),image=await scopeImage(db),readers=new Map<string,Reader>()
 const owner=[...people.values()].find(person=>person.role==='owner'&&staff(person))
 const reader=async(person:Colleague)=>{
  const known=readers.get(person.id)
  if(known)return known
  const actor=actorOf(person),made:Reader={person,actor,access:await roleAccess(db,actor),days:[],silent:refused.has(person.id)||!!await stopWords(db,stopKeys(person.email))}
  readers.set(person.id,made)
  return made
 }
 const give=async(person:Colleague,day:NoticeDay,why:string|null)=>{
  const to=await reader(person)
  to.days.push({...day,why:person.id===day.ownerId?null:why,money:commercialFor(to.access,to.actor,day.ownerId)==='full'})
  return to
 }
 for(const day of days){
  const named=day.ownerId?people.get(day.ownerId):undefined,own=staff(named),cover=own?.coverId?staff(people.get(own.coverId)):undefined
  let to=cover??own,why=cover?`You cover for ${own!.name}.`:null
  if(to&&!readableIds(image.value,actorOf(to),(await reader(to)).access).includes(day.accountId)){why=cover?`${cover.name} covers for ${own!.name} but may not open this customer.`:`${to.name} looks after this customer but may not open it.`;to=undefined}
  else if(!to)why=named?.portal?`${named.name} is recorded for this customer, but signs in as a customer and is no colleague.`:named?`${named.name} looked after this customer and is no longer active here.`:day.namedFor?`Named for ${day.namedFor}, who has not signed in here.`:'Nobody looks after this customer.'
  to??=owner
  if(!to)continue
  const {silent}=await give(to,day,why)
  if(silent&&owner&&owner!==to)await give(owner,day,cover?`${cover.name} covers for ${own!.name} and asked for no mail.`:`${to.name} looks after this customer and asked for no mail.`)
 }
 return {readers:[...readers.values()].filter(({days})=>days.length),
  /** Fails the write when what this person may read has changed since. */
  fences:({actor,access}:Reader)=>[roleFence(db,actor,access),...(access.restricted?[scopeFence(db,image)]:[])]}
}
