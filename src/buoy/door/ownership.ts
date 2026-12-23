import {ToolRefusal} from '../../modules/agent-door/index.ts'
import {accountAudit,identity} from '../audit-records'
import {stmt,type Actor} from '../core'
import {renewalOwner,type Unowned} from '../renewals/owner'
import {ownerRoom,ownerWrites} from '../tasks'

export const SPONSOR='sponsor'

/** What naming the sponsor as owner would change. Another person's account is never taken over. */
export async function sponsorOwnership(db:D1Database,person:Actor,accountId:string){
 const current=await stmt(db,'SELECT owner_id FROM buoy_account_owners WHERE account_id=?',accountId).first<{owner_id:string}>()
 if(current&&current.owner_id!==person.id)throw new ToolRefusal('native_conflict',`Account ${accountId} already belongs to another person.`,
  {next:'Only staff can hand it over, under Account owner on the account page. To save the other fields, leave owner out and use a new idempotency_key.'})
 const {results:renewals}=await stmt(db,`SELECT id,document,revision FROM buoy_renewals WHERE account_id=?
  AND json_extract(document,'$.ownerId') IS NULL AND json_extract(document,'$.outcome') IS NULL ORDER BY id`,accountId).all<Unowned>()
 if(!current)await ownerRoom(db,person.id)
 return {accountId,assign:!current,renewals}
}
export type SponsorOwnership=Awaited<ReturnType<typeof sponsorOwnership>>

export const ownershipWords=({assign,renewals}:SponsorOwnership,name:string)=>[
 ...(assign?[`Account owner: ${name}, was nobody`]:[]),
 ...(renewals.length?[`Renewal owner: ${name}, on ${renewals.length} open renewal${renewals.length===1?'':'s'} without one`]:[]),
]

/** Runs in the batch that saves the account, so both hold or neither does. */
export function ownershipWrites(db:D1Database,actor:Actor,{accountId,assign,renewals}:SponsorOwnership){
 const by=identity(actor),source='Signed Business account owner, operation '+actor.door!.operationId
 return [
  ...(assign?[...ownerWrites(db,accountId,null,actor.id,'Assigned by an agent working for this person.',actor.id),
   ...accountAudit(db,actor,accountId,'account.reassigned')]:[]),
  ...renewalOwner(db,renewals,actor.id,by,source),
 ]
}
