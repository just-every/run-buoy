import {insist,stmt,type Actor} from '../core'
import {commercialFor,readableIds,roleAccess,roleFence,scopeFence,scopeImage,type RoleAccess} from '../roles/access'
import {mayEditScopedAccount} from '../roles/account-edit'

// Plan prose and retained review commentary may contain commercial details.
// Require the complete field class rather than attempting to redact free text.
type Scope = Awaited<ReturnType<typeof scopeImage>>['value']
export function readablePlanAccounts(image:Scope,actor:Actor,role:RoleAccess){
 if(role.stale||(!role.restricted&&!['owner','admin'].includes(actor.role)))return []
 const visible=new Set(readableIds(image,actor,role))
 return image.accounts.filter(a=>visible.has(a.id)&&commercialFor(role,actor,a.ownerId)==='full').map(a=>a.id)
}

export async function planAccess(db:D1Database,actor:Actor,accountId:string,write=false){
 const role=await roleAccess(db,actor),image=await scopeImage(db)
 insist(role.restricted||['owner','admin'].includes(actor.role),'A permitted staff profile is required.',403)
 const account=image.value.accounts.find(a=>a.id===accountId)
 insist(account,'Account not found.',404)
 insist(readablePlanAccounts(image.value,actor,role).includes(accountId),'This plan is outside your current account or field authority.',403)
 const canEdit=role.restricted?mayEditScopedAccount(image.value,actor,role,accountId):['owner','admin'].includes(actor.role)
 insist(!write||canEdit,'Your current profile cannot edit this plan.',403)
 // Customers remain separate even when called without the HTTP dispatcher.
 insist(!await stmt(db,'SELECT 1 FROM buoy_portal_recipients WHERE operator_id=?',actor.id).first(),'Customer access uses the portal.',403)
 return {role,image,canEdit,fences:()=>[roleFence(db,actor,role),scopeFence(db,image)]}
}
