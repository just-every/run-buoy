import {guard,id,now,stmt} from '../core'
import {inPlaceOf,standingTerms} from '../revenue/terms'
import type {Stated} from '../revenue/recorded'
import type {RenewalPaperwork} from '../revenue/types'
import type {Renewal} from './index'
import {UNANSWERED,type RenewalPeriod} from './paperwork'

export const periodKey=({contractStart,contractEnd}:Stated['contract'])=>JSON.stringify([contractStart,contractEnd])
const stored=(renewal:RenewalPeriod)=>JSON.parse(renewal.document) as Omit<Renewal,'id'>

/**
 * Unanswered renewals whose dates no standing terms carry any more, by the
 * version that took the place of theirs. The renewal goes along with those
 * terms: it is the same question to the customer, now with the right dates.
 */
export function replacedRenewals(terms:readonly Stated[],renewals:readonly RenewalPeriod[]){
 const carried=new Set(standingTerms(terms).map(v=>periodKey(v.contract))),moved=new Map<string,RenewalPeriod[]>()
 for(const renewal of renewals){
  if(!renewal.open||carried.has(renewal.periodKey))continue
  const {sourceKind,contractStart,renewalDate}=stored(renewal)
  if(sourceKind)continue
  const by=inPlaceOf(terms,{contractStart,contractEnd:renewalDate})
  if(by)moved.set(by.id,[...moved.get(by.id)??[],renewal])
 }
 return moved
}

// Whatever a person or an agent did on a renewal keeps it. The rest was generated.
const worked=async(db:D1Database,renewal:RenewalPeriod)=>!renewal.open||!!renewal.paperwork
 ||!!await stmt(db,"SELECT 1 FROM buoy_renewal_history WHERE record_id=? AND actor NOT LIKE 'system:%' LIMIT 1",renewal.id).first()
 // A permission to write to someone names its renewal by ID.
 ||!!await stmt(db,"SELECT 1 FROM buoy_customer_values WHERE json_extract(document,'$.renewal_outreach') IN (?||':check-in',?||':review') LIMIT 1",renewal.id,renewal.id).first()

/**
 * The replacing terms can already have a renewal of their own. Two for one term
 * would count it twice, so they become one: the one somebody worked on stays,
 * and takes the paperwork it lacks, the tasks, the message evidence and the
 * history of the other. Null when each carries messages to the customer,
 * because an answer to either must still find its renewal.
 */
export async function joinRenewals(db:D1Database,accountId:string,own:RenewalPeriod,left:RenewalPeriod):Promise<D1PreparedStatement[]|null>{
 const mailed=await stmt(db,'SELECT count(DISTINCT coalesce(renewal_id,joined_id)) AS count FROM buoy_outreach WHERE coalesce(renewal_id,joined_id) IN (?,?)',own.id,left.id).first<{count:number}>()
 if(mailed!.count===2)return null
 const [keep,gone]=await worked(db,own)||!await worked(db,left)?[own,left]:[left,own],stamp=now()
 const had=JSON.parse(keep.paperwork??'{}') as RenewalPaperwork,adds=JSON.parse(gone.paperwork??'{}') as RenewalPaperwork
 // An answered renewal keeps the paperwork it was answered on.
 const paperwork=keep.open&&gone.paperwork?JSON.stringify({...adds,...had}):keep.paperwork
 const follow=(table:string,column:string)=>stmt(db,`UPDATE OR IGNORE ${table} SET ${column}=? WHERE ${column}=?`,keep.id,gone.id)
 return [
  ...[keep,gone].map(r=>guard(db,'EXISTS(SELECT 1 FROM buoy_renewals WHERE id=? AND revision=?)',r.id,r.revision)),
  guard(db,'(SELECT count(DISTINCT coalesce(renewal_id,joined_id)) FROM buoy_outreach WHERE coalesce(renewal_id,joined_id) IN (?,?))<2',keep.id,gone.id),
  guard(db,UNANSWERED,accountId,stored(left).renewalDate),
  stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',id(),accountId),
  stmt(db,'UPDATE buoy_renewals SET paperwork=?,revision=? WHERE id=?',paperwork,id(),keep.id),
  follow('buoy_tasks','renewal_id'),follow('buoy_outreach','renewal_id'),follow('buoy_outreach','joined_id'),follow('buoy_renewal_values','record_id'),
  follow('buoy_forecast_snapshot_items','renewal_id'),follow('buoy_renewal_history','record_id'),
  stmt(db,"INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at) VALUES(?,?,'joined',?,?,'system:renewals','Two renewals for one corrected term became one',?)",
   id(),keep.id,JSON.stringify({id:gone.id,...stored(gone),paperwork:adds}),JSON.stringify({id:keep.id,...stored(keep),paperwork:JSON.parse(paperwork??'{}')}),stamp),
  stmt(db,"INSERT INTO buoy_audit(id,actor,action,subject,detail,occurred_at) VALUES(?,'system:renewals','renewal.joined',?,?,?)",id(),'renewal:'+keep.id,'renewal:'+gone.id,stamp),
  stmt(db,'DELETE FROM buoy_renewals WHERE id=?',gone.id),
 ]
}
