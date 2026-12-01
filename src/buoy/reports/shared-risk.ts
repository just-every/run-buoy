import {guard,insist,now,stmt,type Actor} from '../core'
import type {SupportSnapshot} from '../imports/validation'
import {revenueInputs} from '../revenue/snapshot'
import {commercialFor,readableIds,roleAccess,roleFence,scopeFence,scopeImage,type RoleAccess} from '../roles/access'
import {observationIsStale,staleness} from '../settings'

export const mayReadSharedRisk=(actor:Actor,access:RoleAccess)=>!access.stale&&(access.restricted
 ? access.permissions.read!=='none'&&access.permissions.export!=='none'
 : ['owner','admin'].includes(actor.role))

async function reportScope(db:D1Database,actor:Actor){
 const access=await roleAccess(db,actor)
 insist(mayReadSharedRisk(actor,access),'Your profile cannot access shared support risk.',403)
 const scope=await scopeImage(db),visible=new Set(readableIds(scope.value,actor,access))
 const accounts=scope.value.accounts.filter(account=>visible.has(account.id))
 return {access,accounts,fences:[roleFence(db,actor,access),scopeFence(db,scope)]}
}

interface SupportRow {accountId:string;accountName:string;observationId:string;document:string}
const supportColumns=`a.id AS accountId,json_extract(a.document,'$.name') AS accountName,
 CAST(h.id AS TEXT) AS observationId,h.document`

function supportEvidence(row:SupportRow,on:string,staleAfterDays:number){
 const {accountId,accountName,observationId}=row
 const {observedAt,reference,openTickets,urgentTickets,defectIds}=JSON.parse(row.document) as SupportSnapshot
 return {accountId,accountName,observationId,observedAt,reference,openTickets,urgentTickets,defectIds,sourceSystem:'manual',
  stale:observationIsStale(observedAt,on,staleAfterDays),staleAfterDays,
  href:'/app/reports?'+new URLSearchParams({account:accountId,supportEvidence:observationId})}
}

interface Citation {accountId:string;accountName:string;reference:string;observedAt:string;stale:boolean;href:string}
interface Cluster {
 citations:Citation[]
 totals:Map<string,{arrMinor:bigint;accountCount:number}>
 unavailableArrCount:number
}

export async function sharedRiskReport(db:D1Database,actor:Actor){
 const {access,accounts,fences}=await reportScope(db,actor)
 const [revenue,{supportDays}]=await Promise.all([revenueInputs(db),staleness(db)])
 // Only cite the retained row for the current snapshot. An older observation
 // can still be read through its citation after the current snapshot changes.
 const observations=stmt(db,`SELECT ${supportColumns} FROM buoy_accounts a
  JOIN buoy_support_history h ON h.id=(SELECT id FROM buoy_support_history
   WHERE account_id=a.id AND observed_on=json_extract(a.document,'$.support.observedAt')
   AND document=json_extract(a.document,'$.support') ORDER BY id DESC LIMIT 1)
  WHERE a.id IN (SELECT value FROM json_each(?)) AND json_type(h.document,'$.defectIds[0]')='text'
  ORDER BY a.id`,JSON.stringify(accounts.map(account=>account.id)))
 const results=await db.batch<SupportRow>([...fences,guard(db,`(${revenue.sql})=?`,revenue.raw),observations,stmt(db,'DELETE FROM buoy_assertions')])
 const owners=new Map(accounts.map(account=>[account.id,account.ownerId]))
 const clusters=new Map<string,Cluster>()
 for(const row of results.at(-2)!.results){
  const {accountId,accountName,reference,observedAt,stale,href,defectIds}=supportEvidence(row,revenue.on,supportDays)
  const money=commercialFor(access,actor,owners.get(accountId)??null)==='full'?revenue.values.get(accountId):undefined
  const currency=money?.['revenue.currency'],arrMinor=money?.['revenue.arrMinor']
  for(const defectId of new Set(defectIds)){
   const cluster:Cluster=clusters.get(defectId)??{citations:[],totals:new Map(),unavailableArrCount:0}
   cluster.citations.push({accountId,accountName,reference,observedAt,stale,href})
   if(typeof currency==='string'&&typeof arrMinor==='number'){
    const total=cluster.totals.get(currency)??{arrMinor:0n,accountCount:0}
    cluster.totals.set(currency,{arrMinor:total.arrMinor+BigInt(arrMinor),accountCount:total.accountCount+1})
   }else cluster.unavailableArrCount++
   clusters.set(defectId,cluster)
  }
 }
 return {clusters:[...clusters].filter(([,cluster])=>cluster.citations.length>1).map(([defectId,cluster])=>({
  defectId,accountCount:cluster.citations.length,citations:cluster.citations,unavailableArrCount:cluster.unavailableArrCount,
  totals:[...cluster.totals].sort(([a],[b])=>a.localeCompare(b)).map(([currency,total])=>({currency,...total,arrMinor:total.arrMinor.toString()})),
 })).sort((a,b)=>b.accountCount-a.accountCount||a.defectId.localeCompare(b.defectId))}
}

export async function retainedSupportEvidence(db:D1Database,actor:Actor,accountId:string,observationId:string){
 const {accounts,fences}=await reportScope(db,actor)
 const unavailable='Support evidence is unavailable in your current scope.'
 insist(accounts.some(account=>account.id===accountId)&&/^[1-9][0-9]{0,18}$/.test(observationId),unavailable,404)
 const {supportDays}=await staleness(db)
 const observation=stmt(db,`SELECT ${supportColumns} FROM buoy_support_history h
  JOIN buoy_accounts a ON a.id=h.account_id WHERE h.id=CAST(? AS INTEGER) AND a.id=?
  AND json_type(h.document,'$.defectIds[0]')='text'`,observationId,accountId)
 const results=await db.batch<SupportRow>([...fences,observation,stmt(db,'DELETE FROM buoy_assertions')])
 const row=results.at(-2)!.results[0]
 insist(row?.observationId===observationId,unavailable,404)
 return supportEvidence(row,now().slice(0,10),supportDays)
}
