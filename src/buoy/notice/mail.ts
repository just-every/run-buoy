import type {Bindings} from '../../auth.server'
import branding from '../../branding.json'
import {operatorMail} from '../../mail.server.mjs'
import {id,isConflict,now,stmt,usDay} from '../core'
import {NOTICE_AHEAD} from '../door/notice-signals'
import {localTime,taskTiming} from '../settings'
import {escape} from '../ui/html'
import {noticeDays} from './days'
import {noticeReaders,type DirectedDay,type Reader} from './readers'
import {noticeSent,reserveNotice,type NoticeMail} from './told'
import {AFTERWARDS,noticeSum,noticeWords} from './words'

const NOTICE_HOUR=8,LISTED=100
const shift=(day:string,days:number)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10)
const mondayOf=(day:string)=>shift(day,-((new Date(day+'T00:00:00Z').getUTCDay()+6)%7))
/** A day known only now is told at once when the next weekly mail would leave fewer days than this. */
const TOO_LATE=3

/** Without mail the same list stands on the first page of the owner and of each colleague. */
export const noticeMailOn=(env:Bindings)=>env.MAIL_PROVIDER!=='none'&&!!env.MAIL_FROM&&!!operatorMail(env)

/** Once a week each person reads which of their customers have a last notice day in the next two weeks.
 * It repeats a day in the next week's mail until the answer is recorded, and tells a day that went by unheard once. */
export async function runNoticeMails(env:Bindings,at=new Date()){
 const db=env.DB,{date:on,hour}=localTime((await taskTiming(db)).timeZone,at)
 if(hour<NOTICE_HOUR||!noticeMailOn(env))return
 const monday=mondayOf(on),week='week:'+monday,next=shift(monday,7)
 // A mail that was refused told nobody. The week stays claimed, and the next day can try again.
 // Read before the days: a mail claims its week together with what it tells, so a claim seen here is never newer than what is known as told.
 const claimed=new Set((await stmt(db,'SELECT person_id AS personId FROM buoy_notice_mails WHERE period=?',week).all<{personId:string}>()).results.map(row=>row.personId))
 const found=await noticeDays(db,on)
 if(!found.length)return
 const {readers,fences}=await noticeReaders(db,found,on)
 for(const reader of readers){
  const weekly=!claimed.has(reader.person.id)
  const due=reader.days.filter(day=>{
   if(day.left<0)return !day.told.length
   // Counted from Monday, so a mail that goes out later in the week names the same days.
   return weekly?day.day<shift(monday,NOTICE_AHEAD):day.day<shift(next,TOO_LATE)&&!day.told.some(told=>told.personId===reader.person.id)
  // Only what a mail names counts as told. The rest comes with a later one.
  }),days=due.slice(0,LISTED)
  if(!days.length)continue
  const mailId=id()
  try{
   await db.batch([...fences(reader),...reserveNotice(db,{id:mailId,personId:reader.person.id,period:weekly?week:'day:'+on,on,at:now()},days),stmt(db,'DELETE FROM buoy_assertions')])
  }catch(error){
   // Another run has this mail, or what this person may read changed. The next hour looks again.
   if(isConflict(error))continue
   throw error
  }
  await noticeSent(db,mailId,await send(env,mailId,reader,days,due.length-days.length))
 }
}

const plural=(count:number,one:string,many:string)=>`${count} ${count===1?one:many}`
function compose(env:Bindings,{access}:Reader,days:DirectedDay[],left:number){
 const ahead=days.filter(day=>day.left>=0),past=days.filter(day=>day.left<0),sum=noticeSum(ahead)
 const subject=ahead.length?`${plural(ahead.length,'last day','last days')} to give notice by ${usDay(ahead.at(-1)!.day)}${sum?`: ${sum} a year`:''}`
  :`${plural(past.length,'last day','last days')} to give notice went by without an answer`
 const entry=(day:DirectedDay)=>{
  const {when,facts,why}=noticeWords(day)
  return [day.name.replace(/\s+/g,' '),when,...facts,...(why?[why]:[]),`${env.AUTH_ORIGIN}/app/accounts/${encodeURIComponent(day.accountId)}`].join('\n')
 }
 const text=[
  ...(ahead.length?[`These customers have no recorded answer yet, and their last day to give notice comes soon.${sum?` Together: ${sum} a year.`:''}`,AFTERWARDS,...ahead.map(entry)]:[]),
  ...(past.length?['Already gone by without an answer. These are named here once. Speak to the customer, and record what was agreed.',...past.map(entry)]:[]),
  ...(left?[`${plural(left,'more is','more are')} in ${branding.name}.`]:[]),
  `Record the customer’s answer in ${branding.name}, and this mail stops naming them. Nothing was sent to a customer.${access.restricted?' Amounts are not part of this mail for your profile.':''}\n${env.AUTH_ORIGIN}/app#notice-days`,
 ].join('\n\n')+'\n'
 return {subject:subject.slice(0,200),text}
}
/** The same words as the text, with its addresses as links. */
const page=(text:string)=>text.trim().split('\n\n').map(part=>'<p>'+part.split('\n').map(line=>/^https?:\/\/\S+$/.test(line)?`<a href="${escape(line)}">Open in ${escape(branding.name)}</a>`:escape(line)).join('<br>')+'</p>').join('')
async function send(env:Bindings,deliveryId:string,reader:Reader,days:DirectedDay[],left:number):Promise<NoticeMail>{
 // An assigned profile's mailbox never receives amounts, whatever its pages show.
 const {subject,text}=compose(env,reader,reader.access.restricted?days.map(day=>({...day,money:false})):days,left)
 try{
  const {status}=await operatorMail(env)!.send({deliveryId,from:env.MAIL_FROM!,to:[reader.person.email],subject,text,html:page(text),headers:{'Auto-Submitted':'auto-generated'}})
  return status==='accepted'||status==='development'||status==='uncertain'?status:'failed'
 }catch{
  // The sender throws only before it sends, for mail that is not set up right. A lost answer is a status of its own.
  return 'failed'
 }
}
