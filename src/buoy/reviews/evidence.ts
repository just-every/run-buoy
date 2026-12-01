import {date,insist,now,stmt} from '../core'
import type {SupportSnapshot} from '../imports/validation'
import {ATTRIBUTED,MAPPED_JOIN} from '../usage/mappings'
import type {ReviewSlide} from './index'

const dayMs=86400000
const utcDay=(stamp:number)=>new Date(stamp).toISOString().slice(0,10)

export function reviewWindow(startInput:unknown,endInput:unknown){
 const end=date(endInput??now().slice(0,10),'Review end')
 const start=date(startInput??utcDay(Date.parse(end)-89*dayMs),'Review start')
 insist(end<=now().slice(0,10)&&start<=end&&(Date.parse(end)-Date.parse(start))/dayMs<=365,
  'Choose an inclusive review window of at most 366 days ending today or earlier.')
 return {start,end}
}
type ReviewWindow=ReturnType<typeof reviewWindow>

const activity=`WITH activity AS (
 SELECT substr(e.observed_at,1,10) AS day,m.person_id AS personId,e.source_id AS sourceId,e.source_reference AS reference
 FROM buoy_usage_events e ${MAPPED_JOIN}
 WHERE m.account_id=? AND ${ATTRIBUTED} AND e.user_id IS NOT NULL AND m.person_id IS NOT NULL
  AND e.type IN ('track','event') AND e.observed_at>=? AND e.observed_at<?
)`
const supportHistory=`SELECT h.document FROM buoy_support_history h
 WHERE h.account_id=? AND h.observed_on BETWEEN ? AND ?
 AND h.id=(SELECT max(id) FROM buoy_support_history WHERE account_id=h.account_id AND observed_on=h.observed_on)
 ORDER BY h.observed_on`

export async function readReviewEvidence(db:D1Database,accountId:string,{start,end}:ReviewWindow,fence:D1PreparedStatement){
 const usage=(select:string)=>stmt(db,activity+select,accountId,start+'T00:00:00.000Z',
  new Date(Date.parse(end)+dayMs).toISOString())
 const [,totals,days,sources,support]=await db.batch([
  fence,
  usage('SELECT count(*) AS events,count(DISTINCT personId) AS people FROM activity'),
  usage('SELECT day,count(*) AS events,count(DISTINCT personId) AS people FROM activity GROUP BY day ORDER BY day'),
  usage(`SELECT s.name,a.reference,count(*) AS events FROM activity a JOIN buoy_usage_sources s ON s.id=a.sourceId
   GROUP BY a.sourceId,a.reference ORDER BY s.name,a.reference,a.sourceId`),
  stmt(db,supportHistory,accountId,start,end),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 return {start,end,usage:{
  totals:totals.results[0] as {events:number;people:number},
  days:days.results as {day:string;events:number;people:number}[],
  sources:sources.results as {name:string;reference:string;events:number}[],
 },support:(support.results as {document:string}[]).map(row=>JSON.parse(row.document) as SupportSnapshot)}
}

export type ReviewEvidence=Awaited<ReturnType<typeof readReviewEvidence>>
export const usageEvidenceCommentary='Activity uses currently reviewed people and account mappings. Counts describe retained track and event observations. Dates with no observations have unknown coverage.'
export const supportEvidenceCommentary='Each date shows its latest retained support snapshot. Dates without a snapshot have unknown ticket counts.'

function missingDates({start,end}:ReviewWindow,days:string[]){
 const observed=new Set(days),ranges:string[]=[]
 let first:string|undefined
 for(let stamp=Date.parse(start);stamp<=Date.parse(end)+dayMs;stamp+=dayMs){
  const day=utcDay(stamp)
  if(day>end||observed.has(day)){
   if(first){
    const last=utcDay(stamp-dayMs)
    ranges.push(first===last?first:first+' through '+last)
    first=undefined
   }
  }else first??=day
 }
 return ranges
}

export function evidenceSlides(accountId:string,evidence:ReviewEvidence):ReviewSlide[]{
 const {start,end,usage,support}=evidence
 const link='/app/reviews?'+new URLSearchParams({evidence:accountId,start,end})
 const usageLink=link+'#review-usage-evidence',supportLink=link+'#review-support-evidence'
 const gaps=(days:string[],href:string,source:string)=>{
  const ranges=missingDates(evidence,days)
  return Array.from({length:Math.ceil(ranges.length/4)},(_,index)=>({
   label:'Dates without observations (UTC)',value:ranges.slice(index*4,index*4+4).join(', '),href,source,
  }))
 }
 const usageSource='Attributed usage · '+start+' through '+end+' UTC'
 return [
  {title:'Product adoption',commentary:usageEvidenceCommentary,facts:[
   {label:'Observed events',value:String(usage.totals.events),href:usageLink,source:usageSource},
   {label:'Observed active users',value:String(usage.totals.people),href:usageLink,source:usageSource},
   ...gaps(usage.days.map(row=>row.day),usageLink,'No attributed activity recorded'),
  ]},
  {title:'Support evidence',commentary:supportEvidenceCommentary,facts:[
   ...support.map(row=>({label:'Support on '+row.observedAt,value:'Open tickets: '+row.openTickets+' · Urgent tickets: '+row.urgentTickets,
    href:supportLink+'-'+row.observedAt,source:row.reference})),
   ...gaps(support.map(row=>row.observedAt),supportLink,'No support snapshot recorded'),
  ]},
 ]
}
