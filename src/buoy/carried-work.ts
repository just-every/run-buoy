import {sha256} from '../modules/import-kit/src/d1/index.ts'
import {insist,stmt} from './core'
import type {Account} from './health'
import type {MoveInRecord} from './migrate/carried'

/** One task per carried item, whoever asks and however often. */
export const carriedTaskId=(accountId:string,openWorkId:string)=>'movein_'+sha256(JSON.stringify([accountId,openWorkId])).slice(0,32)

export async function carriedWork(db:D1Database,account:Account,openWorkId:string,title:string,dueDate:string){
 const item=account.moveIn?.openWork.find(row=>row.id===openWorkId)
 insist(item,'This account brought no open work with that openWorkId. Inspect the account again.',409)
 insist(item.title===title&&(!item.dueDate||item.dueDate===dueDate),`Bring this work over as it was: "${item.title}"${item.dueDate?', due '+item.dueDate:''}. Change it afterwards.`)
 const taskId=carriedTaskId(account.id,openWorkId)
 insist(!await stmt(db,'SELECT 1 FROM buoy_tasks WHERE id=?',taskId).first(),'This work is already here as task '+taskId+'.',409)
 const assignee=item.assigneeEmail?await stmt(db,`SELECT id FROM oa_operators o WHERE lower(email)=? AND status='active'
  AND NOT EXISTS(SELECT 1 FROM buoy_portal_recipients WHERE operator_id=o.id OR email=o.email)`,item.assigneeEmail).first<{id:string}>():null
 return {taskId,ownerId:assignee?.id}
}

/** The carried record with each item that already became a task here. */
export async function movedIn(db:D1Database,accountId:string,moveIn:MoveInRecord){
 const here=new Set((await stmt(db,"SELECT id FROM buoy_tasks WHERE account_id=? AND substr(id,1,7)='movein_'",accountId).all<{id:string}>()).results.map(row=>row.id))
 return {...moveIn,openWork:moveIn.openWork.map(item=>{const taskId=carriedTaskId(accountId,item.id);return {...item,taskId:here.has(taskId)?taskId:null}})}
}
