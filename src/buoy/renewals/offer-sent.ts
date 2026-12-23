import {accountAudit,identity} from '../audit-records'
import {guard,id,insist,now,stmt,type Actor} from '../core'
import {accountAuthority} from '../door/authority'
import {commitPrivateTasks,type ApprovalBatch} from '../private-task'
import {offerSent} from '../revenue/model'
import type {RenewalPaperwork} from '../revenue/types'
import {linkedRenewal} from './outcomes'
import {UNANSWERED} from './paperwork'

export const OFFER_SENT='renewal.offer_sent'
/** What an agent reports about the owner's saved offer: the day it went out and what shows it. It changes neither the offer nor any answer. */
export async function offerNote(db:D1Database,actor:Actor,accountId:string,args:Record<string,unknown>){
 const {id:renewalId,revision,document,paperwork}=await linkedRenewal(db,accountId,args.renewalId)
 const answer=[accountId,document.renewalDate]
 insist((!document.outcome||document.outcome==='deferred')&&(await stmt(db,`SELECT ${UNANSWERED} AS open`,...answer).first<{open:number}>())!.open,'The customer’s answer to this renewal is already recorded.',409)
 const door=actor.door!,at=now()
 const next:RenewalPaperwork={...paperwork,...offerSent(paperwork.offer,args.sentOn,args.reference,{confirmedAt:at,confirmedBy:`agent:${door.agentId} [person:${actor.id}]`,confirmedByName:door.label})}
 const offer=next.offer as Extract<NonNullable<RenewalPaperwork['offer']>,{decision:'offer'}>
 const save=async(accountRevision:string,approvalBatch:ApprovalBatch)=>{
  const renewalRevision=id(),saved=id()
  await commitPrivateTasks(db,approvalBatch,[
   ...accountAuthority(db,actor,'renewal.record',accountId,accountRevision,undefined,OFFER_SENT),
   guard(db,'EXISTS(SELECT 1 FROM buoy_renewals WHERE id=? AND revision=?)',renewalId,revision),
   guard(db,UNANSWERED,...answer),
   stmt(db,'UPDATE buoy_renewals SET paperwork=?,revision=? WHERE id=?',JSON.stringify(next),renewalRevision,renewalId),
   stmt(db,'INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at) VALUES(?,?,?,?,?,?,?,?)',
    id(),renewalId,'paperwork:offer',JSON.stringify(paperwork.offer),JSON.stringify(offer),identity(actor),'Offer sent to the customer',at),
   stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',saved,accountId),
   ...accountAudit(db,actor,accountId,'renewal.offer-sent'),stmt(db,'DELETE FROM buoy_assertions'),
  ])
  return {renewalId,renewalRevision,accountRevision:saved}
 }
 return {renewal:document,offer,sent:offer.sent!,save}
}
