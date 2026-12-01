import type {Actor} from '../core'
import {searchParams,searchRecords} from '../search'
import {scopeImage,type RoleAccess} from './access'
import {projectState} from './projection'

/** Only permitted account fields enter the same literal matcher as plan titles. */
export async function scopedSearch(db:D1Database,actor:Actor,query:URLSearchParams,role:RoleAccess){
 const params=searchParams(query,['account','plan']),image=await scopeImage(db)
 const {state}=await import('../accounts'),data=await projectState(db,actor,await state(db,actor),role,image)
 const accounts=data.accounts.map(account=>{
  const searchText=[account.id,account.name,account.renewalDate,account.ownerId??'',account.health.status,account.arrBand?.label??'',...(account.commercial?[account.commercial.currency??'',account.commercial.arrMinor===null?'':String(account.commercial.arrMinor),account.commercial.mrrMinor===null?'':String(account.commercial.mrrMinor)]:[])].join('\n')
  return {id:account.id,name:account.name,searchText}
 })
 const result=await searchRecords(db,actor,role,image,params,[{sql:`SELECT 'account',value->>'$.id',value->>'$.name',json_array(value->>'$.id'),value->>'$.searchText' FROM json_each(?)`,bindings:[JSON.stringify(accounts)]}])
 return {...result,interpretation:'Search covers account fields and success plans your profile can read.'}
}
