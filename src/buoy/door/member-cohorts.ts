import {ATTRIBUTED,MAPPED_JOIN} from '../usage/mappings'
import type {MemberQuery} from './cohorts'

type Counts={entries:number;activities:number;linked:number;denominator:number;numerator:number;immature:number}

// Reuse adoption's reviewed person attribution. Keep identifiers in D1 and
// group before joining so repeated events and memberships never multiply people.
// Intake can default observed_at to receipt time. Require a producer timestamp.
export async function memberCounts(db:D1Database,query:MemberQuery){
 const {from,to,asOf,event,sourceId}=query
 const day7=query.metric==='day7'
 const entry=day7?query.signupEvent:event
 const [returnFrom,returnTo]=day7?[null,null]:[query.returnFrom,query.returnTo]
 const counts=await db.prepare(`WITH params AS (
  SELECT ? AS entry,? AS activity,? AS start,? AS stop,? AS later,? AS until,? AS today
 ), events AS (
  SELECT e.event,substr(e.observed_at,1,10) AS day,
   CASE WHEN e.user_id IS NOT NULL AND ${ATTRIBUTED} THEN m.person_id END AS person
  FROM buoy_usage_events e ${MAPPED_JOIN},params
  WHERE e.source_id=? AND e.type IN ('track','event') AND e.event IN (entry,activity)
   AND json_type(e.payload,'$.timestamp')='text' AND e.observed_at<=? AND e.received_at<=?
 ), members AS (
  SELECT person,min(day) AS joined FROM events,params WHERE person IS NOT NULL AND event=entry
   AND (later IS NULL OR day>=start AND day<stop)
  GROUP BY person
 ), cohort AS (
  SELECT person,coalesce(later,date(joined,'+7 days')) AS firstDay,
   coalesce(until,date(joined,'+8 days')) AS afterLastDay
  FROM members,params WHERE joined>=start AND joined<stop
 ), returns AS (
  SELECT DISTINCT person,day FROM events,params WHERE person IS NOT NULL AND event=activity
 )
 SELECT (SELECT count(*) FROM events,params WHERE event=entry) AS entries,
  (SELECT count(*) FROM returns,params WHERE later IS NULL OR day>=later AND day<until) AS activities,
  (SELECT count(*) FROM members) AS linked,
  count(DISTINCT CASE WHEN later IS NOT NULL OR afterLastDay<=today THEN c.person END) AS denominator,
  count(DISTINCT CASE WHEN later IS NOT NULL OR afterLastDay<=today THEN r.person END) AS numerator,
  count(DISTINCT CASE WHEN later IS NULL AND afterLastDay>today THEN c.person END) AS immature
 FROM cohort c CROSS JOIN params LEFT JOIN returns r ON r.person=c.person AND r.day>=firstDay AND r.day<afterLastDay`)
  .bind(entry,event,from,to,returnFrom,returnTo,asOf.slice(0,10),sourceId,asOf,asOf).first<Counts>()
 if(!counts)throw new Error('Missing cohort read')
 const {entries,activities,linked,denominator,numerator,immature}=counts
 if(!entries)return {coverage:'no_source',reason:'No retained entry events for this source and definition.',numerator:null,denominator:null}
 if(!linked)return {coverage:'partial',reason:'No linked cohort entries. Review source coverage and person mappings.',numerator:null,denominator:null}
 const base={denominator,...(day7?{immature}:{})}
 if(!activities)return {...base,coverage:day7?'no_source':'partial',numerator:null,
  reason:day7?'No linked activity evidence for this event.':'No linked participation evidence in the return window.'}
 return {...base,numerator,coverage:'partial',reason:'Observed linked events only. The source does not attest complete entry and activity coverage.'}
}
