import {Hono} from 'hono'
import type {Bindings} from '../../auth.server'
import {insist,stmt,type Actor} from '../core'
import {taskToday} from '../tasks'
import {noticeDays} from './days'
import {noticeMailOn} from './mail'
import {noticeReaders,type DirectedDay} from './readers'
import {noticeWords} from './words'

const shown=({accountId,name,left,told,...rest}:DirectedDay)=>({accountId,name,left,told:told.map(({name,on,mail})=>({name,on,mail})),...noticeWords({accountId,name,left,told,...rest})})
/** The list of the weekly mail for the person who asks. The owner and administrators also see what goes to a colleague. */
export async function noticePage(env:Bindings,actor:Actor){
 insist(actor.kind==='person','A staff session is required.',403)
 const db=env.DB,today=await taskToday(db),{readers,fences}=await noticeReaders(db,await noticeDays(db,today),today)
 const mine=readers.find(({person})=>person.id===actor.id)
 if(mine)await db.batch([...fences(mine),stmt(db,'DELETE FROM buoy_assertions')])
 const colleagues=['owner','admin'].includes(actor.role)?readers.filter(reader=>reader!==mine).map(({person,days})=>({name:person.name,days:days.map(day=>shown({...day,money:true}))})):[]
 return {mail:noticeMailOn(env),days:mine?.days.map(shown)??[],colleagues}
}
export type NoticePage=Awaited<ReturnType<typeof noticePage>>
export const noticeApi=new Hono<{Bindings:Bindings;Variables:{actor:Actor}}>()
noticeApi.get('/api/buoy/notice-days',async c=>c.json(await noticePage(c.env,c.get('actor'))))
