import {corrections} from './corrections'
import {recorded,type Stated} from './recorded'
import type {ConfirmedContract} from './types'

export interface TermsOnDay<Version> {
 /** The terms that began last. They may have ended since, with nothing after them. */
 current:Version|null
 /** Agreed terms that begin after the day, the first one first. */
 upcoming:Version[]
}
const DAY=86400000
const confirmed=(a:Stated,b:Stated)=>b.contract.source.confirmedOn.localeCompare(a.contract.source.confirmedOn)||recorded(b,a)

type Dates=Pick<ConfirmedContract,'contractStart'|'contractEnd'>
const days=(from:string,to:string)=>(Date.parse(to)-Date.parse(from))/DAY+1
/** Days that both cover, zero or less when they share none. */
export const sharedDays=(a:Dates,b:Dates)=>days(a.contractStart>b.contractStart?a.contractStart:b.contractStart,a.contractEnd<b.contractEnd?a.contractEnd:b.contractEnd)
/** Two versions of one agreement cover mostly the same days. A renewal follows on, or takes over from running terms part way. */
export const sameDays=(a:Dates,b:Dates)=>sharedDays(a,b)*2>Math.min(days(a.contractStart,a.contractEnd),days(b.contractStart,b.contractEnd))
/** Whether a later confirmation takes an earlier one's place from the start, as a correction does, instead of following it. */
function replaces(later:Stated,earlier:Stated){
 const a=later.contract,b=earlier.contract
 return sameDays(a,b)&&(a.contractStart<=b.contractStart||a.source.confirmedOn===b.source.confirmedOn||a.source.confirmedOn<b.contractStart)
}

/**
 * The one place that decides which recorded terms count on a day. Terms stay in
 * force until the next ones begin, and only confirmations dated by `knownBy`
 * take part. Terms that say which ones they correct take their place, also for
 * days before the correcting paper. For the rest nothing marks a version as a
 * correction or a renewal, so:
 * - the same first day restates the same term, and the latest confirmation counts;
 * - mostly the same days, confirmed on the same day or before the earlier version
 *   had begun, corrects that version;
 * - anything else that begins later is a new term, and the running one stays until then.
 */
export function termsOn<Version extends Stated>(versions:readonly Version[],day:string,knownBy=day):TermsOnDay<Version>{
 const {agreedOn,corrected,restatedAmong}=corrections(versions)
 const known=versions.filter(v=>agreedOn(v)<=knownBy),withdrawn=known.filter(v=>corrected.has(v))
 const starts=new Set<string>(),standing:Version[]=[]
 for(const version of known.filter(v=>!corrected.has(v)&&!restatedAmong(known,v)).sort(confirmed)){
  const start=version.contract.contractStart
  if(starts.has(start))continue
  starts.add(start)
  // What corrected terms had themselves replaced stays replaced.
  if(!standing.some(later=>replaces(later,version))&&!withdrawn.some(was=>recorded(was,version)>0&&confirmed(was,version)<0&&replaces(was,version)))standing.push(version)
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

/** The terms that took the place of ones once recorded for these days: those that say they correct them, or else those that cover most of the same days. */
export function inPlaceOf<Version extends Stated>(versions:readonly Version[],dates:Dates):Version|null{
 const standing=standingTerms(versions),seen=new Set<string>()
 for(let start:string|undefined=dates.contractStart;start&&!seen.has(start);start=versions.filter(v=>v.contract.corrects===start).sort(recorded).at(-1)?.contract.contractStart){
  const found=standing.find(v=>v.contract.contractStart===start)
  if(found)return found
  seen.add(start)
 }
 return standing.filter(v=>sharedDays(v.contract,dates)>0).sort((a,b)=>sharedDays(b.contract,dates)-sharedDays(a.contract,dates))[0]??null
}

type Priced=Stated&{contract:ConfirmedContract}
const paid=(contract:ConfirmedContract)=>contract.lines.some(line=>line.amountMinor>0)
/** Whether reports show revenue on some day before this one, in one currency when it is given. */
export function ranBefore(versions:readonly Priced[],day:string,currency?:string){
 const {agreedOn}=corrections(versions)
 // What counts changes only on a first day or a confirmation.
 return [...new Set(versions.flatMap(v=>[v.contract.contractStart,agreedOn(v)]))].some(on=>{
  const contract=on<day?termsOn(versions,on).current?.contract:undefined
  return !!contract&&contract.contractEnd>=on&&(!currency||contract.currency===currency)&&paid(contract)
 })
}

/** The next terms of a customer whose terms ended while the following ones were already agreed on this day. */
export function betweenTerms<Version extends Priced>(versions:readonly Version[],day:string):{ended:Version;next:Version}|null{
 const {current:ended,upcoming}=termsOn(versions,day),next=upcoming.find(v=>paid(v.contract))
 return ended&&paid(ended.contract)&&ended.contract.contractEnd<day&&next?{ended,next}:null
}
/** Why no terms cover a day although others follow, or null. */
export function uncovered(versions:readonly Priced[],day:string){
 const between=betweenTerms(versions,day)
 if(between)return `Between terms: the earlier ones ended on ${between.ended.contract.contractEnd} and the next ones, already agreed, begin on ${between.next.contract.contractStart}.`
 const {current}=termsOn(versions,day)
 if(!current||current.contract.contractEnd>=day)return null
 const later=standingTerms(versions).find(v=>v.contract.contractStart>current.contract.contractStart&&v.contract.contractEnd>=day)
 return later?`The terms from ${later.contract.contractStart} were confirmed on ${later.contract.source.confirmedOn}, after this day. They count from then.`:null
}

export const lastSql=(v:string)=>`${v}.id=(SELECT version_id FROM buoy_recurring_contract_current WHERE account_id=${v}.account_id)`
/** Every version of every account, for reports about a past day. */
export const VERSIONS_SQL=`SELECT v.id,v.account_id AS accountId,v.revision,v.source_kind AS sourceKind,v.document,v.recorded_by AS recordedBy,v.recorded_at AS recordedAt,${lastSql('v')} AS last FROM buoy_recurring_contract_versions v ORDER BY v.recorded_at DESC,v.id DESC`
/** Whether version n was recorded after version v. */
export const recordedAfterSql=(n:string,v:string)=>`(${n}.recorded_at,${lastSql(n)},${n}.id)>(${v}.recorded_at,${lastSql(v)},${v}.id)`
/** Every version that can still count, for one account. A paper recorded again leaves only its last record, and what one corrected stays said. */
export const recordedTermsSql=(accountId:string)=>`SELECT v.*,${lastSql('v')} AS last FROM buoy_recurring_contract_versions v WHERE v.account_id=${accountId} AND (json_extract(v.document,'$.corrects') IS NOT NULL OR NOT EXISTS(
   SELECT 1 FROM buoy_recurring_contract_versions n WHERE n.account_id=v.account_id AND ${recordedAfterSql('n','v')}
   AND json_extract(n.document,'$.contractStart')=json_extract(v.document,'$.contractStart')
   AND json_extract(n.document,'$.source.reference')=json_extract(v.document,'$.source.reference')))
  ORDER BY v.recorded_at,last,v.id`
