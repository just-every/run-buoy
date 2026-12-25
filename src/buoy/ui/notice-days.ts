import {AFTERWARDS,JUST_ENDS} from '../notice/words'
import type {NoticePage} from '../notice/page'
import {ApiError,apiCall} from './actions'
import {date,escape,pathId,section} from './html'
import type {Api} from './types'

type Day=NoticePage['days'][number]
const told=({told,justEnds}:Day)=>told.length?'Mailed to '+told.map(({name,on,mail})=>`${escape(name)} on ${date(on)}, ${escape(mail)}`).join('; ')+'.':`Nobody has been mailed about this ${justEnds?'contract':'day'}.`
const item=(day:Day)=>`<li class="record"><h3><a href="/app/accounts/${pathId(day.accountId)}">${escape(day.name)}</a></h3><p><strong>${escape(day.when)}</strong></p>${day.facts.length?`<p>${escape(day.facts.join(' '))}</p>`:''}<p>${day.why?escape(day.why)+' ':''}${told(day)}</p></li>`
const list=(days:Day[])=>`<ul class="journal">${days.map(item).join('')}</ul>`
/** Days ahead stand open. Contracts that just end, and days that went by, are folded, because they stay until the terms end or the answer is recorded. */
function group(days:Day[]){
 const ahead=days.filter(day=>day.left>=0&&!day.justEnds),ends=days.filter(day=>day.justEnds),past=days.filter(day=>day.left<0)
 return (ahead.length?list(ahead):'')
  +(ends.length?`<details><summary>${ends.length} ${ends.length===1?'contract ends':'contracts end'} soon without a day to give notice</summary><p>${escape(JUST_ENDS)}</p>${list(ends)}</details>`:'')
  +(past.length?`<details><summary>${past.length} already gone by without an answer</summary>${list(past)}</details>`:'')
}
const mailed=({mail,on,silent}:NoticePage)=>!mail?'<strong>Mail is off here, so nobody is mailed about these days.</strong>'
 :!on?'<strong>The weekly mail about them is switched off, so nobody is mailed about these days.</strong> An owner or administrator can switch it on under Task reminders and cover.'
 :silent?'<strong>You asked for no mail, so you get none about these days.</strong>':'Each person gets their own list by mail once a week.'
export function noticeSection(page:NoticePage){
 const {days,colleagues}=page
 if(!days.length&&!colleagues.length)return ''
 return section('Last days to give notice',`<p>${escape(AFTERWARDS)} ${mailed(page)} Record the answer to take a customer off this list.</p>`
  +group(days)+colleagues.map(({name,silent,days})=>`<details><summary>For ${escape(name)}${silent?', who asked for no mail':''}: ${days.length}</summary>${group(days)}</details>`).join(''),'notice-days')
}
/** The first pages show the list. One that cannot be read says so instead of looking empty. */
export async function noticeDaysPanel(api:Api,request:Request){
 try{return noticeSection(await apiCall<NoticePage>(api,request,'/api/buoy/notice-days'))}
 catch(error){
  if(!(error instanceof ApiError))throw error
  return section('Last days to give notice','<p>This list could not be read. Reload the page.</p>','notice-days')
 }
}
