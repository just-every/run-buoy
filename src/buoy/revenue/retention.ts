import {renewalFailures} from './renewal-failures'
import type {BillingDocument} from '../billing/types'
import {providerRenewalCash,providerRetention,type RetentionRow,type SourceException} from './provider-retention'
import {providerArrMatches,PROVIDER_HISTORY_SQL,type ProviderVersion} from './provider'
import {authority,date,guard,insist} from '../core'
import type {Actor} from '../core'
import {SNAPSHOT,evaluated,definitions,type Image} from '../segments/snapshot'
import {includes} from '../segments/rules'
import {annualTotals,calculateRevenue,statedBy} from './model'
import {revenueImageSql,parseRevenueImage,type RevenueImage} from './snapshot'
import {convertMinor,selectedRate,type RateTable} from './fx'
import {BETWEEN_TERMS_RULE,movement,type Movement} from './movement'
import {VERSIONS_SQL,betweenTerms,ranBefore,statedTerms,termsOn,uncovered} from './terms'
import type {ContractVersion} from './types'

const safe=(n:number)=>{insist(Number.isSafeInteger(n),'Report total exceeds safe integer minor units.');return n}
export function reportingWindow(query:URLSearchParams){
 insist([...query.keys()].every(k=>['period','end','segmentId','ownerId','tier','plan','cohort'].includes(k))&&[...query.keys()].every(k=>query.getAll(k).length===1),'Unsupported or repeated retention filter.')
 const period=query.get('period')??'quarter';insist(['month','quarter','ttm'].includes(period),'Choose month, quarter or ttm.')
 const today=new Date(),defaultEnd=new Date(Date.UTC(today.getUTCFullYear(),Math.floor(today.getUTCMonth()/3)*3,0)).toISOString().slice(0,10)
 const end=date(query.get('end')??defaultEnd,'Period end'),endDate=new Date(end)
 insist(end<=today.toISOString().slice(0,10),'Retention reports need an observed period, not a future projection.')
 insist(new Date(Date.parse(end)+86400000).getUTCDate()===1,'Period end must be the last UTC date of a month.')
 if(period==='quarter')insist((endDate.getUTCMonth()+1)%3===0,'Quarter reports end in March, June, September or December.')
 const start=new Date(Date.UTC(endDate.getUTCFullYear(),endDate.getUTCMonth()-(period==='ttm'?11:period==='quarter'?2:0),1)).toISOString().slice(0,10)
 return {period,start,end,basisOn:new Date(Date.parse(start)-86400000).toISOString().slice(0,10)}
}
const HISTORY_SQL=`SELECT json_group_array(json_object('id',id,'accountId',account_id,'revision',revision,'sourceKind',source_kind,'document',document,'recordedBy',recorded_by,'recordedAt',recorded_at)) FROM(SELECT * FROM buoy_recurring_contract_versions ORDER BY recorded_at DESC,id DESC)`
export async function retentionReport(db:D1Database,actor:Actor,query:URLSearchParams,accountAllowlist?:readonly string[],readFences:D1PreparedStatement[]=[]){
 insist(actor.kind==='person'&&['owner','admin','member'].includes(actor.role),'Retention reports require a staff session.',403)
 const window=reportingWindow(query)
 // All report sources, rate versions and filter membership come from one read transaction.
 const result=(await db.batch<Record<string,unknown>>([...readFences,authority(db,actor),db.prepare(revenueImageSql(window.end)),db.prepare(VERSIONS_SQL),db.prepare(SNAPSHOT),db.prepare('SELECT ('+PROVIDER_HISTORY_SQL+') AS snapshot'),db.prepare('DELETE FROM buoy_assertions')])).slice(readFences.length)
 const raw=String(result[1].results[0].snapshot),revenueImage=JSON.parse(raw) as Exclude<RevenueImage,unknown[]>,rates:RateTable=revenueImage.rateDocument?{...JSON.parse(revenueImage.rateDocument),revision:revenueImage.rateVersionId}:{name:'Corporate budget rates',mode:'corporate',rates:[],revision:null}
 const allowed=accountAllowlist===undefined?null:new Set(accountAllowlist)
 // Scope the source rows before parsing report money, selecting versions,
 // matching requested filters or collecting exceptions. A hidden record never
 // contributes a report total.
 const scopedRevenue=allowed?{...revenueImage,accounts:revenueImage.accounts.filter(row=>allowed.has(row.accountId))}:revenueImage
 const history=result[2].results as unknown as {id:string;accountId:string;revision:string;sourceKind:string;document:string;recordedBy:string;recordedAt:string}[],historyRaw=JSON.stringify(history.map(row=>({id:row.id,accountId:row.accountId,revision:row.revision,sourceKind:row.sourceKind,document:row.document,recordedBy:row.recordedBy,recordedAt:row.recordedAt})))
 const data={accounts:parseRevenueImage(JSON.stringify(scopedRevenue),window.end),versions:history.filter(row=>!allowed||allowed.has(row.accountId)).map(({document,...row})=>({...row,sourceKind:statedBy(row.sourceKind,row.recordedBy),contract:JSON.parse(document)}) as unknown as ContractVersion)}
 // Native formulas need their complete graph (including terminal descendants).
 // Keep that context internal, then scope its account rows before any requested
 // segment/owner/tier filter is matched or any exception/detail is assembled.
 const sourceRaw=String(result[3].results[0].snapshot),image=JSON.parse(sourceRaw) as Image
 const current=evaluated(image,new Date().toISOString().slice(0,10)).filter(row=>!allowed||allowed.has(row.account.id)),segmentId=query.get('segmentId'),segment=segmentId?definitions(image).find(s=>s.id===segmentId):null

 insist(!segmentId||segment,'Report segment not found.',404)
 const accounts=data.accounts.filter(a=>{const row=current.find(r=>r.account.id===a.accountId)!;return (!segment||includes(segment,a.accountId,row.values,row.people))&&(!query.has('ownerId')||row.values.ownerId===query.get('ownerId'))&&(!query.has('tier')||row.tier===query.get('tier'))})
 const providerRaw=String(result[4].results[0].snapshot),providerHistory=(JSON.parse(providerRaw) as ProviderVersion[]).filter(v=>!allowed||allowed.has(v.accountId))
 const exceptions:SourceException[]=[],blockedCurrencies=new Set<string>()
 const rows:RetentionRow[]=accounts.flatMap((account):RetentionRow[]=>{
  const versions=data.versions.filter(v=>v.accountId===account.accountId),start=statedTerms(termsOn(versions,window.basisOn)),end=statedTerms(termsOn(versions,window.end))
  if(!versions.length&&revenueImage.billing?.some(v=>v.accountId===account.accountId)){const live=revenueImage.billing?.find(b=>b.accountId===account.accountId);if(live&&(live.disconnectedAt||!live.credentialPresent||live.lastError))exceptions.push({accountId:account.accountId,name:account.name,reason:'Stripe source requires reconnection or its latest read failed. Historical amounts are retained evidence with reduced confidence.'});const provider=providerRetention({accountId:account.accountId,name:account.name},providerHistory,window,rates);exceptions.push(...provider.exceptions);return provider.rows.filter(r=>(!query.has('cohort')||r.cohort===query.get('cohort'))&&(!query.has('plan')||r.products.includes(query.get('plan')!)))}
  if(!end){if(versions.length||current.find(a=>a.account.id===account.accountId)?.account.billing)exceptions.push({accountId:account.accountId,name:account.name,reason:'No confirmed recurring source at the period end; invoice snapshots cannot supply ARR.'});return []}
  const cohort=versions.map(v=>v.contract.contractStart).sort()[0]?.slice(0,7)
  if(query.has('cohort')&&cohort!==query.get('cohort'))return []
  if(query.has('plan')&&![...(start?.contract.lines??[]),...end.contract.lines].some(l=>l.product===query.get('plan')))return []
  const billing=revenueImage.billing?.find(b=>b.accountId===account.accountId)
  if(billing?.document&&!providerArrMatches(billing.document,end.contract.currency,calculateRevenue(end.contract,window.end,end.sourceKind).arrMinor!))exceptions.push({accountId:account.accountId,name:account.name,reason:'Recorded contract and Stripe ARR differ.Both source values remain unchanged; review the revenue reconciliation on the account. Recording a review note does not remove this financial variance.'})
  if(start&&start.contract.currency!==end.contract.currency){blockedCurrencies.add(start.contract.currency);blockedCurrencies.add(end.contract.currency);exceptions.push({accountId:account.accountId,name:account.name,reason:'Native currency changed inside the period; review the source history. No cross-currency adjustment is inferred.'});return []}
  const currency=end.contract.currency,startMinor=start?calculateRevenue(start.contract,window.basisOn,start.sourceKind).arrMinor!:0,endMinor=calculateRevenue(end.contract,window.end,end.sourceKind).arrMinor!,inCohort=startMinor>0
  const moved=movement(startMinor,endMinor,{earlier:ranBefore(versions,window.start),startsBetween:!!betweenTerms(versions,window.basisOn),endsBetween:!!betweenTerms(versions,window.end)})
  const gap=endMinor===0?uncovered(versions,window.end):null
  if(gap&&moved==='between-terms')exceptions.push({accountId:account.accountId,name:account.name,reason:'No revenue on '+window.end+', and not lost. '+gap})
  else if(gap&&moved==='churn')exceptions.push({accountId:account.accountId,name:account.name,reason:'Shown as churn on '+window.end+'. '+gap})
  const startRate=selectedRate(rates,currency,window.basisOn),endRate=selectedRate(rates,currency,window.end),usdStart=convertMinor(startMinor,currency,startRate),usdEndConstant=convertMinor(endMinor,currency,startRate),usdEnd=convertMinor(endMinor,currency,endRate)
  if(!startRate||!endRate)exceptions.push({accountId:account.accountId,name:account.name,reason:'Missing '+currency+' USD rate at '+(!startRate?window.basisOn:window.end)+'. Native figures remain available; USD totals are unavailable.'})
  return [{accountId:account.accountId,name:account.name,currency,cohort,products:[...new Set(end.contract.lines.map(l=>l.product))],inCohort,movement:moved,startMinor,endMinor,usdStartMinor:usdStart,usdEndConstantMinor:usdEndConstant,usdEndMinor:usdEnd,fxMinor:usdEnd===null||usdEndConstant===null?null:safe(usdEnd-usdEndConstant),startRate,endRate,startSource:start,endSource:end,startReference:start?.contract.source.reference??'No starting confirmation',endReference:end.contract.source.reference,sourceLinks:[],href:'/app/accounts/'+encodeURIComponent(account.accountId)+'#contract-history'}]
 })
 function totals(currency:string,usd=false){
  const selected=usd?rows:rows.filter(r=>r.currency===currency),cohort=selected.filter(r=>r.inCohort)
  const available=usd?blockedCurrencies.size===0&&selected.every(r=>r.usdStartMinor!==null&&r.usdEndConstantMinor!==null&&r.usdEndMinor!==null):!blockedCurrencies.has(currency)
  const amount=(r:typeof rows[number],end=false)=>usd?(end?r.usdEndConstantMinor!:r.usdStartMinor!):(end?r.endMinor:r.startMinor)
  const sum=(values:number[])=>values.reduce((s,v)=>safe(s+v),0)
  const startMinor=available?sum(cohort.map(r=>amount(r))):null,endCohortMinor=available?sum(cohort.map(r=>amount(r,true))):null
  const grossMinor=available?sum(cohort.map(r=>Math.min(amount(r),amount(r,true)))):null
  const only=(kind:Movement,end:boolean)=>available?sum(selected.filter(r=>r.movement===kind).map(r=>amount(r,end))):null
  return {currency,available,startMinor,endCohortMinor,grossMinor,betweenTermsMinor:only('between-terms',false),resumedMinor:only('resumed',true),expansionMinor:available?sum(cohort.map(r=>Math.max(0,amount(r,true)-amount(r)))):null,contractionMinor:available?sum(cohort.filter(r=>r.endMinor>0).map(r=>Math.max(0,amount(r)-amount(r,true)))):null,churnMinor:only('churn',false),newMinor:only('new',true),reactivationMinor:only('reactivation',true),endPortfolioMinor:available?sum(selected.map(r=>usd?r.usdEndMinor!:r.endMinor)):null,fxMinor:usd&&available?sum(selected.map(r=>r.fxMinor!)):usd?null:0,nrr:startMinor?{numeratorMinor:endCohortMinor!,denominatorMinor:startMinor}:null,grr:startMinor?{numeratorMinor:grossMinor!,denominatorMinor:startMinor}:null,logoRetention:{retained:(usd?blockedCurrencies.size===0:!blockedCurrencies.has(currency))?new Set(cohort.filter(r=>r.endMinor>0||r.movement==='between-terms').map(r=>r.accountId)).size:null,starting:(usd?blockedCurrencies.size===0:!blockedCurrencies.has(currency))?new Set(cohort.map(r=>r.accountId)).size:null}}
 }
 const report={window,filters:Object.fromEntries(query),count:new Set(rows.map(r=>r.accountId)).size,cohortCount:new Set(rows.filter(r=>r.inCohort).map(r=>r.accountId)).size,rateTable:{name:rates.name,revision:rates.revision},native:[...new Set([...rows.map(r=>r.currency),...blockedCurrencies])].sort().map(c=>totals(c)),usd:totals('USD',true),rows,exceptions,
  // Agreed by the period end and not begun: in no total above.
  upcoming:accounts.flatMap(({accountId,name})=>termsOn(data.versions.filter(v=>v.accountId===accountId),window.end).upcoming.map(({contract})=>({accountId,name,contractStart:contract.contractStart,contractEnd:contract.contractEnd,currency:contract.currency,arrMinor:annualTotals(contract).arrMinor,reference:contract.source.reference}))),
  reconciliation:rows.some(r=>'sourceReference' in r.endSource)?'retained-stripe-reads-and-invoice-exceptions':'unavailable-recorded-terms-only',interpretation:'ARR is a yearly rate, also for a shorter term. Recorded contract terms take precedence when present; otherwise exact reviewed Stripe bindings supply retained provider reads. Native sources remain separate. Stripe history uses actual read instants, never reconstructed backdating. Starting ARR cohort is positive ARR on the UTC day before the period. Each boundary uses the terms in force that day, from confirmations dated on or before it: a renewal agreed early counts from its own first day and the running terms count until then. For the same term the last confirmation counts; same-day ties use recording time then version ID. Terms count through their inclusive end. '+BETWEEN_TERMS_RULE+' Such rows are explained under exceptions. Net and gross revenue retention use the revenue of the last day, so a customer between terms lowers them until the next terms begin; logo retention counts that customer as kept. Terms that say they correct others count from the day the corrected ones were confirmed. New, resumed and reactivated logos are shown separately and excluded from retention numerators. USD movements use the starting-boundary rate for both amounts; ending-rate difference is FX only. Missing sources and rates and currency changes are exceptions, never adjustments. Segment, CSM and tier filters use current membership and assignment; plan matches either boundary and cohort is earliest confirmed contract start month. Stripe invoice exceptions do not alter ARR; actual retained invoices and subscription reads remain linked. Other billing sources inherit the same acceptance before shipping.'}
 if(accountAllowlist!==undefined)await db.batch([...readFences,guard(db,`(${revenueImageSql(window.end)})=?`,raw),guard(db,`(${HISTORY_SQL})=?`,historyRaw),guard(db,`(${PROVIDER_HISTORY_SQL})=?`,providerRaw),guard(db,`(${SNAPSHOT})=?`,sourceRaw),db.prepare('DELETE FROM buoy_assertions')])
 if(accountAllowlist!==undefined||actor.role==='member')for(const row of report.rows){if('sourceReference' in row.endSource){row.href='/app/accounts/'+encodeURIComponent(row.accountId);row.sourceLinks=row.sourceLinks.map(l=>({...l,href:row.href}))}}
 return report
}

// Separate from ARR boundary selection and contract precedence. A single read
// matches retained facts to today's exact reviewed binding, even after a move.
export async function renewalCash(db:D1Database,{from,to,asOf,metric}:{from:string;to:string;asOf:string;metric:'renewal_cash'|'renewal_recovery'}){
 type Read={id:string;accountId:string;observedAt:string;document:string;reduced:number}
 const {results}=await db.prepare(`SELECT a.id AS accountId,s.id,s.observed_at AS observedAt,s.document,
  c.disconnected_at IS NOT NULL OR t.last_error IS NOT NULL OR
  NOT EXISTS(SELECT 1 FROM buoy_connection_credentials k WHERE k.connection_id=c.id) OR
  julianday(?) - julianday(substr(s.observed_at,1,10))>t.stale_days AS reduced
  FROM buoy_accounts a LEFT JOIN buoy_billing_bindings b ON b.account_id=a.id
  LEFT JOIN buoy_connections c ON c.id=b.connection_id
  LEFT JOIN buoy_billing_settings t ON t.connection_id=c.id
  LEFT JOIN buoy_billing_snapshots s ON s.account_id=a.id AND s.binding_id=b.id
   AND s.connection_id=b.connection_id AND s.customer_id=b.customer_id
   AND s.observed_at<=? AND s.received_at<=?
  ORDER BY a.id,s.observed_at,s.received_at,s.id`).bind(asOf.slice(0,10),asOf,asOf).all<Read>()
 const accounts=new Map<string,Read[]>()
 for(const row of results){
  const history=accounts.get(row.accountId)??[]
  if(row.document)history.push(row)
  accounts.set(row.accountId,history)
 }
 const totals=new Map<string,{currency:string;payments:number;refunds:number;collectedMinor:number;refundedMinor:number;netMinor:number}>()
 const failures:ReturnType<typeof renewalFailures>=[]
 let missingAccounts=0,reducedAccounts=0,unverified=0
 for(const history of accounts.values()){
  if(!history.length){missingAccounts++;continue}
  if(history.at(-1)!.reduced)reducedAccounts++
  const observations=history.map(row=>({...row,document:JSON.parse(row.document) as BillingDocument}))
  const evidence=providerRenewalCash(observations)
  unverified+=evidence.unverified
  if(metric==='renewal_recovery'){
   failures.push(...renewalFailures(observations,evidence.receipts,from,to))
   continue
  }
  for(const currency of evidence.currencies)if(!totals.has(currency))totals.set(currency,{currency,payments:0,refunds:0,collectedMinor:0,refundedMinor:0,netMinor:0})
  for(const {currency,at,kind,minor} of evidence.receipts){
   const day=at.slice(0,10)
   if(day<from||day>=to)continue
   const row=totals.get(currency)!
   if(kind==='payment'){row.payments++;row.collectedMinor=safe(row.collectedMinor+minor)}
   else{row.refunds++;row.refundedMinor=safe(row.refundedMinor+minor)}
   row.netMinor=row.collectedMinor-row.refundedMinor
  }
 }
 const native=[...totals.values()].sort((a,b)=>a.currency.localeCompare(b.currency))
 const missing=missingAccounts===accounts.size
 const coverage={missingAccounts,reducedAccounts,unverified,coverage:missing?'no_source':'partial',
  reason:missing?'No retained Stripe reads for a reviewed binding.':metric==='renewal_recovery'?'Observed failures only. Missing or conflicting evidence cannot establish recovery.':'Observed receipts only. Retained reads cannot establish complete coverage. Unverified invoices and refunds are excluded.'}
 return metric==='renewal_recovery'?{...coverage,failures}:{...coverage,native}
}
