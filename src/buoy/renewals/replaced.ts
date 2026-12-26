import {guard,id,now,stmt} from '../core'
import {NOTICE_UNCONFIRMED} from '../health'
import {joinMessages} from '../outreach/joined'
import {inPlaceOf,standingTerms} from '../revenue/terms'
import type {Stated} from '../revenue/recorded'
import type {RenewalPaperwork} from '../revenue/types'
import type {Renewal} from './index'
import {NOT_JUDGED} from './judged'
import {ONLY_OWNER} from './owner'
import {UNANSWERED,contractNoticeRisk,subscriptionNoticeRisk,type RenewalPeriod} from './paperwork'

type Dates=Pick<Stated['contract'],'contractStart'|'contractEnd'>
export const periodKey=({contractStart,contractEnd}:Dates)=>JSON.stringify([contractStart,contractEnd])
export type Stored=Omit<Renewal,'id'|'revision'|'createdAt'>
export const stored=(renewal:Pick<RenewalPeriod,'document'>)=>JSON.parse(renewal.document) as Stored

export const contractDates=({sourceKind,contractStart,renewalDate}:Pick<Renewal,'sourceKind'|'contractStart'|'renewalDate'>):Dates|null=>
 sourceKind?null:{contractStart,contractEnd:renewalDate}

/**
 * Renewals whose dates no standing terms carry any more, by the version
 * that took their place. Only unanswered ones can move. An answered one
 * keeps its date but still prevents a second opportunity for the same terms.
 */
export function replacedRenewals<Row>(terms:readonly Stated[],renewals:readonly Row[],dates:(row:Row)=>Dates|null){
 const carried=new Set(standingTerms(terms).map(v=>periodKey(v.contract))),moved=new Map<string,Row[]>()
 for(const renewal of renewals){
  const period=dates(renewal)
  if(!period||carried.has(periodKey(period)))continue
  const by=inPlaceOf(terms,period)
  if(by)moved.set(by.id,[...moved.get(by.id)??[],renewal])
 }
 return moved
}

/** A renewal read from billing that turns out to be the recorded contract's own leaves its billing period behind. */
export function asContract(renewal:Stored):Stored{
 const {sourceKind,sourceCustomerId,sourceSubscriptionId,sourcePeriodStart,sourcePeriodEnd,billingBaselineSnapshotId,billingReconciliation,billingActual,apart,questions,separate,...rest}=renewal
 return sourceKind?{...rest,riskReasons:rest.riskReasons.filter(reason=>reason!==subscriptionNoticeRisk)}:renewal
}
const sourceOf=({name,renewalDate,noticeDeadline,expectedArrMinor,currency,contractStart,sourceVersionId,sourceReference,agreement,questions}:Stored)=>({name,renewalDate,noticeDeadline,expectedArrMinor,currency,contractStart,sourceVersionId,sourceReference,agreement,questions})

// Whatever a person or an agent did on a renewal keeps it. The rest was generated.
const worked=async(db:D1Database,renewal:RenewalPeriod)=>!renewal.open||!!renewal.paperwork
 ||!!await stmt(db,"SELECT 1 FROM buoy_renewal_history WHERE record_id=? AND actor NOT LIKE 'system:%' LIMIT 1",renewal.id).first()
 // A permission to write to someone names its renewal by ID.
 ||!!await stmt(db,"SELECT 1 FROM buoy_customer_values WHERE json_extract(document,'$.renewal_outreach') IN (?||':check-in',?||':review') LIMIT 1",renewal.id,renewal.id).first()

const generated=[NOTICE_UNCONFIRMED,contractNoticeRisk,subscriptionNoticeRisk]
/** Of two open renewals, the last judgement and the last stage that somebody gave count, and every risk reason stays. */
async function remarks(db:D1Database,keep:RenewalPeriod,gone:RenewalPeriod):Promise<Stored>{
 const {results}=await stmt(db,`SELECT record_id AS id,max(iif(json_extract(new_value,'$.forecast')<>'${NOT_JUDGED}',recorded_at,NULL)) AS judged,max(recorded_at) AS touched
  FROM buoy_renewal_history WHERE record_id IN (?,?) AND field_key IN ('pipeline','forecast-override') AND NOT ${ONLY_OWNER} GROUP BY record_id`,keep.id,gone.id).all<{id:string;judged:string|null;touched:string}>()
 const at=(renewal:RenewalPeriod,key:'judged'|'touched')=>results.find(row=>row.id===renewal.id)?.[key]??''
 const had=stored(keep),adds=stored(gone)
 return {...had,ownerId:had.ownerId??adds.ownerId,riskReasons:[...new Set([...had.riskReasons,...adds.riskReasons.filter(reason=>!generated.includes(reason))])],
  ...(at(gone,'judged')>at(keep,'judged')?{forecast:adds.forecast,forecastOverride:adds.forecastOverride}:{}),
  ...(at(gone,'touched')>at(keep,'touched')?{stage:adds.stage}:{})}
}

/**
 * The replacing terms, or the contract that a subscription belongs to, can
 * already have a renewal of their own. Two for one agreement would count it
 * twice, so they become one: the one somebody worked on stays, and takes the
 * remarks and the paperwork it lacks, the tasks, the messages and the history
 * of the other. A decision names its renewal by ID, so an answered renewal
 * read from billing stays and becomes the one of the contract.
 */
export async function joinRenewals(db:D1Database,accountId:string,own:RenewalPeriod,left:RenewalPeriod):Promise<D1PreparedStatement[]>{
 const {sourceKind,outcome,renewalDate}=stored(left)
 const [keep,gone]=outcome||!await worked(db,own)&&await worked(db,left)?[left,own]:[own,left],stamp=now()
 const had=JSON.parse(keep.paperwork??'{}') as RenewalPaperwork,adds=JSON.parse(gone.paperwork??'{}') as RenewalPaperwork
 // An answered renewal keeps the paperwork it was answered on.
 const paperwork=keep.open&&gone.paperwork?JSON.stringify({...adds,...had}):keep.paperwork
 // Two read from billing stay billing's until the one that is left goes to the contract.
 const billed=!!stored(own).sourceKind,takesPlace=!!sourceKind&&!billed&&keep===left,base=keep.open?await remarks(db,keep,gone):stored(keep)
 const document=takesPlace?{...asContract(base),...sourceOf(stored(own))}:base
 const messages=await joinMessages(db,keep.id,gone.id)
 const follow=(table:string,column:string)=>stmt(db,`UPDATE OR IGNORE ${table} SET ${column}=? WHERE ${column}=?`,keep.id,gone.id)
 return [
  ...[keep,gone].map(r=>guard(db,'EXISTS(SELECT 1 FROM buoy_renewals WHERE id=? AND revision=?)',r.id,r.revision)),
  ...messages.guards,...(outcome?[]:[guard(db,UNANSWERED,accountId,renewalDate)]),
  stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',id(),accountId),
  stmt(db,'UPDATE buoy_renewals SET document=?,paperwork=?,revision=? WHERE id=?',JSON.stringify(document),paperwork,id(),keep.id),
  ...messages.writes,
  follow('buoy_tasks','renewal_id'),follow('buoy_renewal_values','record_id'),
  follow('buoy_forecast_snapshot_items','renewal_id'),follow('buoy_renewal_history','record_id'),
  stmt(db,"INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at) VALUES(?,?,'joined',?,?,'system:renewals',?,?)",
   id(),keep.id,JSON.stringify({id:gone.id,...stored(gone),paperwork:adds}),JSON.stringify({id:keep.id,...document,paperwork:JSON.parse(paperwork??'{}')}),
   (billed?'The renewals of two subscriptions of one agreement became one':sourceKind?'The renewals of a contract and of its subscription became one':'Two renewals for one corrected term became one')+messages.words,stamp),
  stmt(db,"INSERT INTO buoy_audit(id,actor,action,subject,detail,occurred_at) VALUES(?,'system:renewals','renewal.joined',?,?,?)",id(),'renewal:'+keep.id,'renewal:'+gone.id,stamp),
  stmt(db,'DELETE FROM buoy_renewals WHERE id=?',gone.id),
  ...(takesPlace?[stmt(db,'UPDATE buoy_renewals SET period_key=? WHERE id=?',own.periodKey,keep.id)]:[]),
 ]
}
