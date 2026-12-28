import {Hono} from 'hono'
import type {Bindings} from '../../auth.server'
import {insist,stmt,type Actor} from '../core'
import {localTime,taskTiming} from '../settings'
import {noticeDays} from './days'
import {noticeMailOn} from './mail'
import {noticeReaders,type DirectedDay} from './readers'
import {noticeWords} from './words'

const shown=(day:DirectedDay)=>({accountId:day.accountId,name:day.name,left:day.left,justEnds:day.justEnds,told:day.told.map(({name,on,mail})=>({name,on,mail})),...noticeWords(day)})
/** The list of the weekly mail for the person who asks. The owner and administrators also see what goes to a colleague. */
export async function noticePage(env:Bindings,actor:Actor){
 insist(actor.kind==='person','A staff session is required.',403)
 const db=env.DB,{timeZone,noticeMail}=await taskTiming(db),at=new Date(),{date:today}=localTime(timeZone,at)
 const {readers,fences}=await noticeReaders(db,await noticeDays(db,today,at),today)
 const mine=readers.find(({person})=>person.id===actor.id)
 if(mine)await db.batch([...fences(mine),stmt(db,'DELETE FROM buoy_assertions')])
 // The days of a colleague who asked for no mail stand in the owner's own list.
 const colleagues=['owner','admin'].includes(actor.role)?readers.filter(reader=>reader!==mine&&!(reader.silent&&reader.days.every(({accountId,day})=>readers.some(({silent,days})=>!silent&&days.some(row=>row.accountId===accountId&&row.day===day))))).map(({person,silent,days})=>({name:person.name,silent,days:days.map(day=>shown({...day,money:true}))})):[]
 return {mail:noticeMailOn(env),on:noticeMail,silent:mine?.silent??false,days:mine?.days.map(shown)??[],colleagues}
}
export type NoticePage=Awaited<ReturnType<typeof noticePage>>
export const noticeApi=new Hono<{Bindings:Bindings;Variables:{actor:Actor}}>()
noticeApi.get('/api/buoy/notice-days',async c=>c.json(await noticePage(c.env,c.get('actor'))))
