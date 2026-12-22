import type {ConfirmedContract} from './types'

/** One recorded version of a customer's terms. Versions are never rewritten. */
interface Stated {id:string;recordedAt:string;/** The account's last record, which settles two in one instant. */last?:number;contract:Pick<ConfirmedContract,'contractStart'|'contractEnd'>&{source:{reference:string;confirmedOn:string}}}
export interface TermsOnDay<Version> {
 /** The terms that began last. They may have ended since, with nothing after them. */
 current:Version|null
 /** Agreed terms that begin after the day, the first one first. */
 upcoming:Version[]
}
const DAY=86400000
const recorded=(a:Stated,b:Stated)=>a.recordedAt.localeCompare(b.recordedAt)||(a.last??0)-(b.last??0)||a.id.localeCompare(b.id)
const confirmed=(a:Stated,b:Stated)=>b.contract.source.confirmedOn.localeCompare(a.contract.source.confirmedOn)||recorded(b,a)
/** The same paper recorded again for the same first day. The last record of it counts, also when it corrects the confirmation date. */
const restated=(later:Stated,earlier:Stated)=>later.contract.contractStart===earlier.contract.contractStart&&later.contract.source.reference===earlier.contract.source.reference&&recorded(later,earlier)>0

/** Two versions of one agreement cover mostly the same days. A renewal follows on, or takes over from running terms part way. */
function sameDays({contract:a}:Stated,{contract:b}:Stated){
 const days=(from:string,to:string)=>(Date.parse(to)-Date.parse(from))/DAY+1
 const shared=days(a.contractStart>b.contractStart?a.contractStart:b.contractStart,a.contractEnd<b.contractEnd?a.contractEnd:b.contractEnd)
 return shared*2>Math.min(days(a.contractStart,a.contractEnd),days(b.contractStart,b.contractEnd))
}
/** Whether a later confirmation takes an earlier one's place from the start, as a correction does, instead of following it. */
function replaces(later:Stated,earlier:Stated){
 const a=later.contract,b=earlier.contract
 return sameDays(later,earlier)&&(a.contractStart<=b.contractStart||a.source.confirmedOn===b.source.confirmedOn||a.source.confirmedOn<b.contractStart)
}

/**
 * The one place that decides which recorded terms count on a day. Terms stay in
 * force until the next ones begin, and only confirmations dated by `knownBy`
 * take part. Nothing marks a version as a correction or a renewal, so:
 * - the same first day restates the same term, and the latest confirmation counts;
 * - mostly the same days, confirmed on the same day or before the earlier version
 *   had begun, corrects that version;
 * - anything else that begins later is a new term, and the running one stays until then.
 */
export function termsOn<Version extends Stated>(versions:readonly Version[],day:string,knownBy=day):TermsOnDay<Version>{
 const known=versions.filter(v=>v.contract.source.confirmedOn<=knownBy)
 const starts=new Set<string>(),standing:Version[]=[]
 for(const version of known.filter(v=>!known.some(other=>restated(other,v))).sort(confirmed)){
  const start=version.contract.contractStart
  if(starts.has(start))continue
  starts.add(start)
  if(!standing.some(later=>replaces(later,version)))standing.push(version)
 }
 standing.sort((a,b)=>a.contract.contractStart.localeCompare(b.contract.contractStart))
 return {current:standing.findLast(v=>v.contract.contractStart<=day)??null,upcoming:standing.filter(v=>v.contract.contractStart>day)}
}
/** Every confirmation on record, whenever it was dated. For what is true now, not for what a past report knew. */
export const ANY_CONFIRMATION='9999-12-31'
/** The terms to show for a day: those that began last, or the first ones to come when none has begun. */
export const statedTerms=<Version>({current,upcoming}:TermsOnDay<Version>)=>current??upcoming[0]??null

/** Every term that counts on some day, the earliest first: corrected and restated versions are left out. */
export const standingTerms=<Version extends Stated>(versions:readonly Version[])=>termsOn(versions,'',ANY_CONFIRMATION).upcoming

/** Whether the customer already paid under known terms on some day before this one. */
export function ranBefore(versions:readonly (Stated&{contract:ConfirmedContract})[],day:string){
 return versions.some(({contract})=>{
  const {contractStart,contractEnd,source:{confirmedOn}}=contract,first=contractStart>confirmedOn?contractStart:confirmedOn
  return first<day&&first<=contractEnd&&contract.lines.some(line=>line.amountMinor>0)
 })
}

/** Why no terms cover a day although others follow, or null. */
export function uncovered(versions:readonly Stated[],day:string){
 const known=termsOn(versions,day)
 if(!known.current||known.current.contract.contractEnd>=day)return null
 const later=termsOn(versions,day,ANY_CONFIRMATION),next=later.current&&later.current.contract.contractEnd>=day?later.current:known.upcoming[0]
 if(!next)return null
 const {contractStart,source:{confirmedOn}}=next.contract
 return contractStart<=day?`Terms from ${contractStart} cover this day, but they were confirmed on ${confirmedOn}, after it. They count from then.`
  :`The earlier terms ended on ${known.current.contract.contractEnd} and the next ones begin on ${contractStart}.`
}

export const lastSql=(v:string)=>`${v}.id=(SELECT version_id FROM buoy_recurring_contract_current WHERE account_id=${v}.account_id)`
/** Every version of every account, for reports about a past day. */
export const VERSIONS_SQL=`SELECT v.id,v.account_id AS accountId,v.revision,v.source_kind AS sourceKind,v.document,v.recorded_by AS recordedBy,v.recorded_at AS recordedAt,${lastSql('v')} AS last FROM buoy_recurring_contract_versions v ORDER BY v.recorded_at DESC,v.id DESC`
/** Whether version n was recorded after version v. */
export const recordedAfterSql=(n:string,v:string)=>`(${n}.recorded_at,${lastSql(n)},${n}.id)>(${v}.recorded_at,${lastSql(v)},${v}.id)`
/** Every version that can still count, for one account. A paper recorded again leaves only its last record. */
export const recordedTermsSql=(accountId:string)=>`SELECT v.*,${lastSql('v')} AS last FROM buoy_recurring_contract_versions v WHERE v.account_id=${accountId} AND NOT EXISTS(
   SELECT 1 FROM buoy_recurring_contract_versions n WHERE n.account_id=v.account_id AND ${recordedAfterSql('n','v')}
   AND json_extract(n.document,'$.contractStart')=json_extract(v.document,'$.contractStart')
   AND json_extract(n.document,'$.source.reference')=json_extract(v.document,'$.source.reference'))
  ORDER BY v.recorded_at,last,v.id`
