import {AFTERWARDS} from '../notice/words'
import type {NoticePage} from '../notice/page'
import {ApiError,apiCall} from './actions'
import {date,escape,pathId,section} from './html'
import type {Api} from './types'

type Day=NoticePage['days'][number]
const told=({told}:Day)=>told.length?'Mailed to '+told.map(({name,on,mail})=>`${escape(name)} on ${date(on)}, ${escape(mail)}`).join('; ')+'.':'Nobody has been mailed about this day.'
const item=(day:Day)=>`<li class="record"><h3><a href="/app/accounts/${pathId(day.accountId)}">${escape(day.name)}</a></h3><p><strong>${escape(day.when)}</strong></p><p>${escape(day.facts.join(' '))}</p><p>${day.why?escape(day.why)+' ':''}${told(day)}</p></li>`
const list=(days:Day[])=>`<ul class="journal">${days.map(item).join('')}</ul>`
/** What is ahead stands open. What went by is folded, because it stays until the terms end or the answer is recorded. */
function group(days:Day[]){
 const ahead=days.filter(day=>day.left>=0),past=days.filter(day=>day.left<0)
 return (ahead.length?list(ahead):'')+(past.length?`<details><summary>${past.length} already gone by without an answer</summary>${list(past)}</details>`:'')
}
export function noticeSection({mail,days,colleagues}:NoticePage){
 if(!days.length&&!colleagues.length)return ''
 return section('Last days to give notice',`<p>${escape(AFTERWARDS)} ${mail?'Each person gets their own list by mail once a week.':'<strong>Mail is off here, so nobody is mailed about these days.</strong>'} Record the answer to take a customer off this list.</p>`
  +group(days)+colleagues.map(({name,days})=>`<details><summary>For ${escape(name)}: ${days.length}</summary>${group(days)}</details>`).join(''),'notice-days')
}
/** The first pages show the list. One that cannot be read says so instead of looking empty. */
export async function noticeDaysPanel(api:Api,request:Request){
 try{return noticeSection(await apiCall<NoticePage>(api,request,'/api/buoy/notice-days'))}
 catch(error){
  if(!(error instanceof ApiError))throw error
  return section('Last days to give notice','<p>This list could not be read. Reload the page.</p>','notice-days')
 }
}
