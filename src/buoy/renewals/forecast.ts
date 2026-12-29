import {capturedSourceIssues,disputed} from './duplicates'
import {sumMinor as sum,type SourceIssue} from './comparison'
import {verifiedDecision} from './outcomes'
import {byDecisionDate,conflicting,decisionBook,decisionSql,type DecisionImage} from './decisions'
import {Hono} from 'hono'
import type {Bindings} from '../../auth.server'
import {jsonBody} from '../access'
import {accountAudit,auditRecord} from '../audit-records'
import {date,guard,id,insist,now,requirePerson,stmt,text,type Actor} from '../core'
import {commercialFor,readableIds,roleAccess,roleFence,scopeFence,scopeImage,type RoleAccess} from '../roles/access'
import {convertMinor,selectedRate,type RateTable} from '../revenue/fx'
import {signedTerm} from '../revenue/model'
import {renewalBasis,type Apart} from './agreements'
import type {Renewal} from './index'
import {JUDGED_SQL,NOT_JUDGED,judgedForecast} from './judged'
import type {Team} from '../team-plan'
import {COLLEAGUE} from '../staff'
import {heldByBilling,type Subscription} from '../subscription'
import {atRisk,currencyTotals,deferredGap,expected,rateGap} from './forecast-currencies'

// Current inputs, rate versions and source authority are fenced together. A
// retained weekly item owns its own rate and evidence, never a mutable total.
const IMAGE=`SELECT json_object(
 'renewals',json((SELECT json_group_array(json_object('id',r.id,'revision',r.revision,'offer',json_extract(r.paperwork,'$.offer.decision'),'document',json(r.document))) FROM(SELECT * FROM buoy_renewals ORDER BY id) r)),
 'decisions',json((${decisionSql()})),
 'judged',json((SELECT json_group_object(record_id,judgedAt) FROM (${JUDGED_SQL} ORDER BY record_id))),
 'subscriptions',json((SELECT json_group_object(id,json_extract(document,'$.subscription')) FROM(SELECT * FROM buoy_accounts WHERE json_type(document,'$.subscription')='object' ORDER BY id))),
 'rateDocument',(SELECT v.document FROM buoy_fx_current c JOIN buoy_fx_versions v ON v.id=c.version_id WHERE c.singleton=1),
 'rateVersionId',(SELECT version_id FROM buoy_fx_current WHERE singleton=1),
 'teams',(SELECT document FROM buoy_team_settings WHERE singleton=1),
 'people',json((SELECT json_group_array(json_object('id',id,'name',display_name)) FROM(SELECT * FROM oa_operators WHERE status='active' AND ${COLLEAGUE} ORDER BY id))),
 'segments',json((SELECT json_group_array(json_object('id',s.id,'name',json_extract(s.document,'$.name'),'accountId',e.account_id)) FROM buoy_segments s LEFT JOIN buoy_segment_entries e ON e.segment_id=s.id AND e.exited_at IS NULL)),
 'providers',json((SELECT json_group_array(json_object('accountId',p.account_id,'customerId',s.customer_id,'observedAt',s.observed_at,'disconnected',c.disconnected_at,'credential',k.connection_id,'error',b.last_error,'staleDays',b.stale_days)) FROM buoy_billing_current p JOIN buoy_billing_snapshots s ON s.id=p.snapshot_id JOIN buoy_connections c ON c.id=s.connection_id JOIN buoy_billing_settings b ON b.connection_id=c.id LEFT JOIN buoy_connection_credentials k ON k.connection_id=c.id)))`
interface Image {decisions:DecisionImage;renewals:{id:string;revision:string;offer:'offer'|'do-not-offer'|null;document:Renewal&{approvedBy?:string;forecastOverride?:Override}}[];judged:Record<string,string>;subscriptions:Record<string,Subscription>;rateDocument:string|null;rateVersionId:string|null;teams:string;people:{id:string;name:string}[];segments:{id:string;name:string;accountId:string|null}[];providers:{accountId:string;customerId:string;observedAt:string;disconnected:string|null;credential:string|null;error:string|null;staleDays:number}[]}
/** Why an unanswered renewal brings nothing to the forecast: the owner decided against another term, or its term ended. */
export type SetAside='not-offered'|'ended'
interface Override {from:string;to:string;reason:string;actor:string;at:string}
/** A sum nobody has said belongs to the recorded contract or stands beside it. */
type InQuestion=ReturnType<typeof renewalBasis>['questions'][number]&{usdMinor:number|null}
export interface ForecastRecord {id:string;revision:string;sourceKind?:string;accountId:string;name:string;ownerId:string|null;teamIds:string[];segmentIds:string[];renewalDate:string;stage:string;category:string;currency:string;nativeArrMinor:number;usdArrMinor:number|null;termMonths?:number|null;termMinor?:number|null;usdTermMinor?:number|null;forecastUsdMinor:number|null;
 /** Missing in snapshots taken before contract prices were compared. */
 contractStart?:string;sourceIssue?:SourceIssue|null;approvedArrMinor?:number|null;approvedSource?:string|null;decisionConflict?:boolean;correctedDeferral?:boolean;/** Absent in weekly images recorded before it was told apart. */setAside?:SetAside|null;/** Set where another renewal, or an open question, stands for this one. It is in no total. */apart?:Apart;/** Where the sum and the day come from. */basis?:string;questions?:InQuestion[];actualUsdMinor:number|null;actualNativeMinor:number|null;actualSource:string|null;rate:ReturnType<typeof selectedRate>;sourceReference:string;sourceVersionId:string;outcome:string|null;override:Override|null;gaps:string[];canOverride?:boolean}
async function image(db:D1Database){const raw=(await db.prepare(IMAGE+' AS snapshot').first<{snapshot:string}>())!.snapshot;return {raw,value:JSON.parse(raw) as Image}}
function rates(v:Image):RateTable{return v.rateDocument?{...JSON.parse(v.rateDocument),revision:v.rateVersionId}:{name:'Corporate budget rates',mode:'corporate',rates:[],revision:null}}
// These labels are part of the retained weekly document format.
export const billingGaps={
 disconnected:'Stripe source reconnect required',
 changed:'Stripe source binding no longer matches this retained subscription',
 failed:'Stripe source failed; expected ARR is retained evidence',
 stale:'Stripe source stale; expected ARR is retained evidence',
} as const
const conflictGap='Conflicting decisions. An owner or admin can compare the original approvals on the account.'
const sourceGap=(issue:SourceIssue)=>issue.gap==='conflicting_source'
 ?'Conflicting contract rates for the same dates. Review the original and corrected terms before comparing ARR.'
 :'The original contract is missing. Check the source of the approved rate.'
// Keep the original decision and its receipt visible as history only.
// Use the same rule on live rows and weeks saved before the check existed.
function checkSource(row:ForecastRecord,issue:SourceIssue|null,approved=row.actualNativeMinor,approvedSource=row.actualSource):ForecastRecord{
 if(!issue)return {...row,sourceIssue:null}
 return {...row,sourceIssue:issue,approvedArrMinor:approved,approvedSource,
  actualNativeMinor:null,actualUsdMinor:null,actualSource:null,forecastUsdMinor:null,
  termMinor:null,usdTermMinor:null,gaps:[...row.gaps,sourceGap(issue)]}
}
function records(value:Image,on:string,visible?:Set<string>):ForecastRecord[]{
 const {reasons,correction,waiting,disputedIds,sourceIssues}=decisionBook(value.decisions)
 const table=rates(value),teams=(JSON.parse(value.teams) as {teams:Team[]}).teams
 return value.renewals.filter(row=>!visible||visible.has(row.document.accountId)).map(row=>{
  const reason=reasons.get(row.id),decisionConflict=disputedIds.has(row.id),change=correction(row.id,row.document)
  const r=change?{...row.document,...change}:row.document
  const issue=sourceIssues.get(row.id)??null
  const correctedDeferral=!!change||!r.outcome&&waiting.has(row.id)
  const rate=selectedRate(table,r.currency,r.renewalDate),gaps:string[]=[],provider=value.providers.find(p=>p.accountId===r.accountId)
  if(reason)gaps.push(reason)
  else if(decisionConflict)gaps.push(conflictGap)
  if(!rate)gaps.push(rateGap(r.currency,r.renewalDate))
  if(r.sourceKind==='stripe-test'||r.agreement?.sum==='stripe'){
   if(!provider||provider.disconnected||!provider.credential)gaps.push(billingGaps.disconnected)
   else if(provider.customerId!==(r.sourceCustomerId??r.agreement?.customerId))gaps.push(billingGaps.changed)
   else if(provider.error)gaps.push(billingGaps.failed)
   else if(Date.parse(on)-Date.parse(provider.observedAt.slice(0,10))>provider.staleDays*86400000)gaps.push(billingGaps.stale)
  }
  const usd=convertMinor(r.expectedArrMinor,r.currency,rate)
  let actualNative:number|null=null
  const approved=verifiedDecision(r)&&r.resultArrMinor!=null&&Number.isSafeInteger(r.resultArrMinor)&&r.resultArrMinor>=0?r.resultArrMinor:null
  const receipt=approved===null?null:(r.approvedBy?.startsWith('agent:')?'Agent-recorded outcome ':'Human-approved outcome ')+r.evidence
  if(!decisionConflict&&!reason&&r.outcome&&r.outcome!=='deferred'){
   if(heldByBilling(r,value.subscriptions[r.accountId]))gaps.push('Approved renewal is not yet shown by reported billing')
   else if(r.sourceKind==='stripe-test'){
    actualNative=r.billingActual?.arrMinor??null
    if(actualNative===null)gaps.push('Approved outcome has no later provider actual')
   }else if(approved!==null)actualNative=approved
   else gaps.push('Missing approval evidence or yearly amount. Check the original decision.')
  }
  if(r.outcome==='deferred'||correctedDeferral)gaps.push(deferredGap)
  const actual=actualNative===null?null:convertMinor(actualNative,r.currency,rate),term=change??signedTerm(r)
  const {termMonths,termMinor}=term
  // The end of a Stripe billing period says nothing about a signed term: the subscription can run on.
  const setAside:SetAside|null=decisionConflict||r.outcome&&!correctedDeferral?null:row.offer==='do-not-offer'?'not-offered':!r.sourceKind&&r.renewalDate<on?'ended':null
  const money={renewalDate:r.renewalDate,category:judgedForecast(r.forecast,value.judged[row.id]),currency:r.currency,
   contractStart:r.contractStart,
   nativeArrMinor:r.expectedArrMinor,termMonths,termMinor,setAside,decisionConflict,actualNativeMinor:actualNative,outcome:r.outcome,gaps,...(correctedDeferral?{correctedDeferral}:{})}
  const forecastUsdMinor=reason?null:setAside||r.apart?0:expected(money)===null?null:actualNative===null?usd:actual
  const {basis,questions}=renewalBasis(r),asked=questions.map(question=>({...question,usdMinor:convertMinor(question.billed.arrMinor,question.billed.currency,selectedRate(table,question.billed.currency,question.billed.until))}))
  return checkSource({id:row.id,revision:row.revision,...(reason?{apart:'same' as const}:r.apart?{apart:r.apart}:{}),basis:reason??basis,...(asked.length?{questions:asked}:{}),...(r.sourceKind?{sourceKind:r.sourceKind}:{}),accountId:r.accountId,name:r.name,ownerId:r.ownerId,teamIds:teams.filter(t=>r.ownerId&&t.personIds.includes(r.ownerId)).map(t=>t.id),segmentIds:[...new Set(value.segments.filter(s=>s.accountId===r.accountId).map(s=>s.id))],stage:r.stage,
   ...money,usdArrMinor:usd,usdTermMinor:termMinor===null?null:convertMinor(termMinor,r.currency,rate),forecastUsdMinor,actualUsdMinor:actual,
   actualSource:actualNative===null?null:r.sourceKind==='stripe-test'?r.billingActual!.sourceReference:receipt,rate,sourceReference:r.sourceReference,sourceVersionId:r.sourceVersionId,override:r.forecastOverride??null},issue,approved,receipt)
 })
}
const week=(on:string)=>{const d=new Date(on+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10)}
export async function snapshotForecast(db:D1Database,at=new Date(),actor?:Actor){
 if(actor)requirePerson(actor)
 const on=at.toISOString().slice(0,10),start=week(on),prior=await stmt(db,'SELECT id FROM buoy_forecast_snapshots WHERE week_start=?',start).first<{id:string}>()
 if(prior)return {id:prior.id,created:false}
 const current=await image(db),items=records(current.value,on),snapshotId=id(),stamp=now()
 await db.batch([...(actor?[roleFence(db,actor,await roleAccess(db,actor))]:[]),guard(db,`(${IMAGE})=?`,current.raw),stmt(db,'INSERT INTO buoy_forecast_snapshots(id,week_start,captured_at,evaluation_day) VALUES(?,?,?,?)',snapshotId,start,stamp,on),...items.map(r=>stmt(db,'INSERT INTO buoy_forecast_snapshot_items(snapshot_id,renewal_id,account_id,document) VALUES(?,?,?,?)',snapshotId,r.id,r.accountId,JSON.stringify(r))),...(actor?[auditRecord(db,actor,'renewal.forecast-snapshot','forecast:'+snapshotId)]:[stmt(db,"INSERT INTO buoy_audit(id,actor,action,subject,detail,occurred_at) VALUES(?,'system:renewals','renewal.forecast-snapshot',?,'',?)",id(),'forecast:'+snapshotId,stamp)]),stmt(db,'DELETE FROM buoy_assertions')])
 return {id:snapshotId,created:true}
}
// Earlier weekly rows did not distinguish a disputed actual from a true
// zero. Use only the names, dates and open questions in that week's book
// and account receipts already recorded then. Never alter the saved rows.
async function weekly(db:D1Database,snapshot:{id:string;capturedAt:string},current:Image){
 const {results}=await stmt(db,'SELECT document FROM buoy_forecast_snapshot_items WHERE snapshot_id=? ORDER BY renewal_id',snapshot.id).all<{document:string}>()
 const rows=results.map(({document})=>JSON.parse(document) as ForecastRecord)
 const named=rows.filter(r=>!r.apart||r.apart==='question').map(r=>({...r,uncertain:!!r.apart||!!r.questions?.length}))
 const answers=current.decisions.answers.filter(a=>a.recordedAt<=snapshot.capturedAt)
 const conflicts=new Set(byDecisionDate(named,answers).filter(conflicting).map(t=>t.renewalId))
 const unchecked=rows.filter(r=>r.sourceIssue===undefined&&!r.apart&&!r.sourceKind&&r.outcome&&r.outcome!=='deferred')
 const issues=unchecked.length?capturedSourceIssues(current.decisions.terms,unchecked,snapshot.capturedAt):null
 return rows.map(r=>{
  const category=judgedForecast(r.category,current.judged[r.id],snapshot.capturedAt)
  const issue=issues?.get(r.id)
  if(issue)r=checkSource(r,issue)
  if(r.decisionConflict===undefined&&r.gaps.includes(disputed))return {...r,category,decisionConflict:true}
  if(r.decisionConflict!==undefined||!conflicts.has(r.id))return {...r,category}
  return {...r,category,decisionConflict:true,setAside:null,actualNativeMinor:null,actualUsdMinor:null,actualSource:null,forecastUsdMinor:null,gaps:[...r.gaps,conflictGap]}
 })
}
function window(query:URLSearchParams){
 const period=query.get('period')??'quarter';insist(['month','quarter'].includes(period),'Choose month or quarter.')
 const on=date(query.get('on')??now().slice(0,10),'Evaluation day'),start=date(query.get('start')??on.slice(0,4)+'-'+String((period==='quarter'?Math.floor((Number(on.slice(5,7))-1)/3)*3:Number(on.slice(5,7))-1)+1).padStart(2,'0')+'-01','Period start')
 insist(start.endsWith('-01')&&(period==='month'||[1,4,7,10].includes(Number(start.slice(5,7)))),'Start on the first UTC day of the selected month or quarter.')
 const end=new Date(Date.UTC(Number(start.slice(0,4)),Number(start.slice(5,7))+(period==='quarter'?2:0),0)).toISOString().slice(0,10)
 return {period,start,end,on,closed:end<on}
}
/** The renewals the totals are made of. One agreement is in here once. */
export const counted=(rows:ForecastRecord[])=>rows.filter(r=>!r.apart)
/** Each open question once, also when both renewals it is about are listed. */
export const questionsOf=(rows:ForecastRecord[])=>[...new Map(rows.flatMap(({accountId,name,questions=[]})=>questions.map(question=>[JSON.stringify([accountId,question.subscriptionId,question.billed.currency]),{accountId,name,...question}] as const))).values()]
function totals(listed:ForecastRecord[]){
 const rows=counted(listed),questions=questionsOf(listed)
 const aside=(why:SetAside)=>{const found=rows.filter(r=>r.setAside===why);return {count:found.length,usdMinor:sum(found.map(r=>r.usdArrMinor))}}
 const notOffered=aside('not-offered'),ended=aside('ended')
 return {count:rows.length,currencies:currencyTotals(rows,questions),inQuestionCount:questions.length,inQuestionUsdMinor:sum(questions.map(question=>question.usdMinor)),notOfferedCount:notOffered.count,notOfferedUsdMinor:notOffered.usdMinor,endedCount:ended.count,endedUsdMinor:ended.usdMinor,expectedUsdMinor:sum(rows.map(r=>r.forecastUsdMinor)),commitUsdMinor:sum(rows.filter(r=>r.outcome&&r.outcome!=='deferred'||r.category==='commit').map(r=>r.forecastUsdMinor)),atRiskUsdMinor:sum(rows.filter(atRisk).map(r=>r.forecastUsdMinor)),bestUsdMinor:sum(rows.map(r=>r.forecastUsdMinor)),worstUsdMinor:sum(rows.filter(r=>r.outcome&&r.outcome!=='deferred'||r.category==='commit').map(r=>r.forecastUsdMinor)),actualUsdMinor:sum(rows.map(r=>r.actualUsdMinor)),actualCount:rows.filter(r=>r.actualUsdMinor!==null).length,
 // ARR totals are yearly rates. This is the money the same contracts bring over their own signed terms.
 signedTermUsdMinor:sum(rows.map(r=>r.usdTermMinor??null)),signedTermCount:rows.filter(r=>r.termMinor!=null).length,
 notJudgedCount:rows.filter(r=>!r.decisionConflict&&!r.setAside&&(!r.outcome||r.outcome==='deferred')&&r.category===NOT_JUDGED).length}}
async function access(db:D1Database,actor:Actor,provided?:RoleAccess){
 const role=provided??await roleAccess(db,actor),scope=await scopeImage(db)
 const visible=new Set(readableIds(scope.value,actor,role))
 for(const account of scope.value.accounts){
  if(commercialFor(role,actor,account.ownerId)!=='full')visible.delete(account.id)
 }
 return {role,scope,visible}
}
function mayOverride(actor:Actor,a:Awaited<ReturnType<typeof access>>,record:ForecastRecord){return a.visible.has(record.accountId)&&(!a.role.restricted?['owner','admin'].includes(actor.role):!a.role.stale&&a.role.permissions.commercialEdit==='team'&&a.role.permissions.renewals==='team'&&a.scope.value.people.some(p=>p.id===a.scope.value.accounts.find(account=>account.id===record.accountId)?.ownerId&&p.status==='active'&&p.managerId===actor.id))}
// Staff details and private aggregates share one scoped book. A signed read
// can recheck the same evidence after the company policy decision.
export async function prepareForecast(db:D1Database,actor:Actor,query:URLSearchParams,role?:RoleAccess){
 const w=window(query),a=await access(db,actor,role),current=await image(db)
 const all=records(current.value,w.on,a.visible),teams=(JSON.parse(current.value.teams) as {teams:Team[]}).teams
 const scopedPeople=current.value.people.filter(p=>all.some(r=>r.ownerId===p.id)),scopedTeams=teams.filter(t=>all.some(r=>r.teamIds.includes(t.id))).map(({id,name})=>({id,name})),scopedSegments=[...new Map(current.value.segments.filter(s=>s.accountId&&a.visible.has(s.accountId)).map(s=>[s.id,{id:s.id,name:s.name}])).values()]
 const owner=query.get('ownerId'),team=query.get('teamId'),segment=query.get('segmentId')
 for(const [selected,list]of [[owner,scopedPeople],[team,scopedTeams],[segment,scopedSegments]] as const)insist(!selected||list.some(v=>v.id===selected),'A selected filter is unavailable in your current scope.',403)
 const cohort=new Set(all.filter(r=>(!owner||r.ownerId===owner)&&(!team||r.teamIds.includes(team))&&(!segment||r.segmentIds.includes(segment))).map(r=>r.accountId))
 const filtered=all.filter(r=>cohort.has(r.accountId)&&r.renewalDate>=w.start&&r.renewalDate<=w.end).map(r=>({...r,canOverride:!r.decisionConflict&&!r.outcome&&!r.apart&&mayOverride(actor,a,r)}))
 const snapshots=(await db.prepare('SELECT id,week_start AS weekStart,captured_at AS capturedAt,evaluation_day AS evaluationDay FROM buoy_forecast_snapshots ORDER BY evaluation_day DESC,captured_at DESC,id DESC').all<{id:string;weekStart:string;capturedAt:string;evaluationDay:string}>()).results
 const selected=query.get('snapshotId')?snapshots.find(s=>s.id===query.get('snapshotId')):snapshots.find(s=>!w.closed||s.evaluationDay<=w.end)
 insist(!query.get('snapshotId')||selected,'Snapshot unavailable.',404);insist(!selected||!w.closed||selected.evaluationDay<=w.end,'A closed period needs a snapshot captured before it ended.')
 const baseline=selected?(await weekly(db,selected,current.value)).filter(r=>cohort.has(r.accountId)&&r.renewalDate>=w.start&&r.renewalDate<=w.end):[]
 const summary=totals(filtered),previous=selected?totals(baseline):null
 const retained=new Map(baseline.map(r=>[r.id,r]))
 const present=counted(filtered),prior=new Map(counted(baseline).map(r=>[r.id,r.accountId]))
 const sameCohort=prior.size===present.length&&present.every(r=>prior.get(r.id)===r.accountId)
 const conflict=[...filtered,...baseline].some(r=>r.sourceIssue||r.decisionConflict||r.gaps.includes(disputed))
 const accuracy=w.closed&&!conflict&&present.length>0&&previous&&previous.expectedUsdMinor!==null&&summary.actualUsdMinor!==null&&sameCohort?{forecastUsdMinor:previous.expectedUsdMinor,actualUsdMinor:summary.actualUsdMinor,errorUsdMinor:summary.actualUsdMinor-previous.expectedUsdMinor,absoluteErrorUsdMinor:Math.abs(summary.actualUsdMinor-previous.expectedUsdMinor)}:null
 const book={window:w,records:filtered,baseline,summary,previous,snapshot:selected??null,accuracy}
 const verify=async(...fences:D1PreparedStatement[])=>{
  if(!query.has('on'))insist(w.on===now().slice(0,10),'The UTC evaluation day changed.',409)
  // Items are immutable and cascade on erasure (covered by the scope fence).
  // Also fence automatic selection against a newly captured weekly image.
  if(w.closed&&!query.get('snapshotId'))fences.push(guard(db,`(SELECT id FROM buoy_forecast_snapshots WHERE evaluation_day<=?
   ORDER BY evaluation_day DESC,captured_at DESC,id DESC LIMIT 1) IS ?`,w.end,selected?.id??null))
  await db.batch([...fences,roleFence(db,actor,a.role),scopeFence(db,a.scope),guard(db,`(${IMAGE})=?`,current.raw),stmt(db,'DELETE FROM buoy_assertions')])
 }
 const staff=()=>{
  const movements=filtered.map(r=>{const before=retained.get(r.id);return {renewalId:r.id,previousStage:before?.stage??null,currentStage:r.stage,previousCategory:before?.category??null,currentCategory:r.category,previousOutcome:before?.decisionConflict||before?.sourceIssue?null:before?.outcome??null,currentOutcome:r.decisionConflict||r.sourceIssue?null:r.outcome,deltaUsdMinor:before&&before.forecastUsdMinor!==null&&r.forecastUsdMinor!==null?r.forecastUsdMinor-before.forecastUsdMinor:null}})
  const grouping=(key:'ownerId'|'teamIds'|'segmentIds')=>[...new Set(filtered.flatMap(r=>key==='ownerId'?[r.ownerId??'unassigned']:r[key]))].sort().map(keyValue=>({id:keyValue,...totals(filtered.filter(r=>key==='ownerId'?(r.ownerId??'unassigned')===keyValue:r[key].includes(keyValue)))}))
  const gaps=[...new Set(filtered.filter(r=>!r.apart||r.gaps.includes(disputed)).flatMap(r=>r.gaps.map(g=>r.name+': '+g)))]
  if(baseline.some(r=>r.decisionConflict))gaps.push('Retained week: '+conflictGap)
  for(const r of baseline)if(r.sourceIssue)gaps.push('Retained week · '+r.name+' · '+sourceGap(r.sourceIssue))
  if(!selected)gaps.push('No retained weekly snapshot is available for this period')
  if(w.closed&&summary.actualCount<summary.count)gaps.push('Closed period actual coverage is incomplete: '+summary.actualCount+' of '+summary.count)
  const revisions=new Map(a.scope.value.accounts.map(account=>[account.id,account.revision]))
  return {...book,questions:questionsOf(filtered).map(question=>({...question,accountRevision:revisions.get(question.accountId)!})),mayAnswer:!a.role.restricted&&['owner','admin'].includes(actor.role),snapshots:snapshots.filter(s=>!w.closed||s.evaluationDay<=w.end),movements,groups:{csms:grouping('ownerId'),teams:grouping('teamIds'),segments:grouping('segmentIds')},filters:{people:scopedPeople,teams:scopedTeams,segments:scopedSegments},gaps,canSnapshot:!a.role.restricted&&['owner','admin'].includes(actor.role),interpretation:'Judgments over current retained sources, not guaranteed predictions or proof of causation. Every ARR figure and total is a yearly rate, also for a contract signed for fewer months; the signed term figures show what the contracts bring over their own terms, and what renewing them on the same terms would bring again. A renewal nobody has judged is not judged, never likely. UTC month/quarter; expected and best case use open expected ARR plus known closed actuals, worst case uses commit plus known closed actuals. An unanswered renewal that the owner decided not to offer, or whose recorded term ended before the evaluation day, brings nothing to any of them and is listed apart: its answer is still to be recorded. The end of a Stripe billing period is not the end of a signed term and stays in. A recorded contract and a Stripe subscription that are one agreement are counted once. Where that is not certain, only the recorded contract counts and the sum in doubt stands beside the totals, in none of them, until an owner or administrator answers the question. No probability weighting. Closed native actuals are outcomes a person approved or an agent recorded under company policy, counted once reported billing shows the new term when an account carries subscription evidence; Stripe actuals require a later provider observation. A later correction to the rate or currency for the same dates leaves the approval in history and the comparison unresolved. Deferred, unclosed, stale or missing inputs remain explicit. USD converts each native amount at its renewal-date rate with half-up cents; each weekly snapshot retains its original rate and inputs. Accuracy compares the retained forecast with all closed actuals only for the same complete cohort. Current filters and access apply to both; current data is not historical reconstruction.'}
 }
 return {book,sameCohort,verify,staff}
}
export async function forecastState(db:D1Database,actor:Actor,query=new URLSearchParams()){
 const prepared=await prepareForecast(db,actor,query)
 await prepared.verify()
 return prepared.staff()
}
export async function overrideForecast(db:D1Database,actor:Actor,renewalId:string,input:Record<string,unknown>){
 const a=await access(db,actor),current=await image(db),record=records(current.value,now().slice(0,10)).find(r=>r.id===renewalId)
 insist(record&&mayOverride(actor,a,record),'This renewal is outside your forecast override authority.',403)
 insist(Object.keys(input).every(k=>['revision','category','reason'].includes(k)),'Unsupported override property.')
 const reason=text(input.reason,'Override reason',1000);insist(['commit','likely','at-risk'].includes(String(input.category)),'Choose commit, likely or at-risk.')
 const source=current.value.renewals.find(r=>r.id===renewalId)!
 insist(source.revision===input.revision&&!source.document.outcome,'Renewal changed or closed. Reload before overriding.',409)
 insist(!record.decisionConflict,conflictGap,409)
 insist(!record.apart,'This renewal is not counted. '+record.basis,409)
 const override={from:record.category,to:String(input.category),reason,actor:'person:'+actor.id,at:now()},next={...source.document,forecast:input.category,forecastOverride:override}
 await db.batch([roleFence(db,actor,a.role),scopeFence(db,a.scope),guard(db,`(${IMAGE})=?`,current.raw),stmt(db,'UPDATE buoy_renewals SET document=?,revision=? WHERE id=?',JSON.stringify(next),id(),renewalId),stmt(db,'INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at) VALUES(?,?,?,?,?,?,?,?)',id(),renewalId,'forecast-override',JSON.stringify(source.document),JSON.stringify(next),'person:'+actor.id,'Reasoned forecast override',override.at),stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',id(),record.accountId),...accountAudit(db,actor,record.accountId,'renewal.forecast-overridden'),stmt(db,'DELETE FROM buoy_assertions')])
 return {id:renewalId,override}
}
export const forecastApi=new Hono<{Bindings:Bindings;Variables:{actor:Actor}}>()
forecastApi.get('/api/buoy/renewals/forecast',async c=>c.json(await forecastState(c.env.DB,c.get('actor'),new URL(c.req.url).searchParams)))
forecastApi.post('/api/buoy/renewals/forecast/snapshots',async c=>{await jsonBody(c.req.raw);return c.json(await snapshotForecast(c.env.DB,new Date(),c.get('actor')),201)})
forecastApi.post('/api/buoy/renewals/:id/forecast-override',async c=>c.json(await overrideForecast(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))))
