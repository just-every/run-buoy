import { auditRecord } from '../audit-records'
import { guard, id, insist, now, requirePerson, stmt, text, type Actor } from '../core'
import { adminRead, adminWrite, only } from './model'
import { enrollJourneys } from './journey-engine'

function authorizeJourney(db: D1Database, actor: Actor, journeyId: string) {
 return stmt(db, `INSERT INTO buoy_inapp_journey_authority(campaign_id,operator_id,operator_version)
  SELECT ?,id,version FROM oa_operators WHERE id=?
  ON CONFLICT(campaign_id) DO UPDATE SET operator_id=excluded.operator_id,operator_version=excluded.operator_version`, journeyId, actor.id)
}

export async function publishJourney(db: D1Database, actor: Actor, input: Record<string, unknown>) {
 requirePerson(actor)
 only(input, ['name', 'sourceId', 'segmentId', 'waitSeconds', 'featureKey', 'guideTitle', 'guideBody', 'steps', 'taskTitle'])
 const { waitSeconds, steps } = input
 insist(typeof waitSeconds === 'number' && Number.isInteger(waitSeconds) && waitSeconds >= 1 && waitSeconds <= 31536000,
  'Wait must be between 1 and 31536000 whole seconds.')
 insist(Array.isArray(steps) && steps.length >= 1 && steps.length <= 20, 'Use 1–20 walkthrough steps.')
 const cleanSteps = steps.map(step => text(step, 'Walkthrough step', 500))
 const name = text(input.name, 'Journey name', 100), sourceId = text(input.sourceId, 'Product source', 100),
  segmentId = text(input.segmentId, 'Account segment', 100), featureKey = text(input.featureKey, 'Adoption feature', 100),
  guideTitle = text(input.guideTitle, 'Guide title', 200), guideBody = text(input.guideBody, 'Guide body', 4000),
  taskTitle = text(input.taskTitle, 'CSM task title', 500)
 const key = id(), at = now()
 const [targets, features] = await adminRead(db, actor, [
  stmt(db, 'SELECT 1 WHERE EXISTS(SELECT 1 FROM buoy_usage_sources WHERE id=?) AND EXISTS(SELECT 1 FROM buoy_segments WHERE id=?)', sourceId, segmentId),
  stmt(db, "SELECT name,events FROM buoy_adoption_definitions WHERE kind='feature' AND key=?", featureKey)
 ])
 insist(targets.results.length, 'Choose a current product source and account segment.', 404)
 const feature = features.results[0] as {name:string;events:string} | undefined
 insist(feature, 'Choose a configured adoption feature.', 404)
 await adminWrite(db, actor, [
  guard(db, "EXISTS(SELECT 1 FROM buoy_adoption_definitions WHERE kind='feature' AND key=? AND name=? AND events=?)", featureKey, feature.name, feature.events),
  stmt(db, `INSERT INTO buoy_inapp_campaigns(id,source_id,segment_id,kind,title,body,steps,max_views,window_hours,enabled,created_at)
   VALUES(?,?,?,'walkthrough',?,?,?,1,24,1,?)`, key, sourceId, segmentId, guideTitle, guideBody, JSON.stringify(cleanSteps), at),
  stmt(db, 'INSERT INTO buoy_inapp_journeys(campaign_id,name,feature_name,feature_events,wait_seconds,task_title) VALUES(?,?,?,?,?,?)',
   key, name, feature.name, feature.events, waitSeconds, taskTitle),
  authorizeJourney(db, actor, key),
  enrollJourneys(db, at, { campaignId: key }),
  auditRecord(db, actor, 'journey.published', 'journey:' + key)
 ])
 return { id: key }
}

export const JOURNEY_STATE = `SELECT c.id,c.source_id AS sourceId,c.segment_id AS segmentId,c.enabled,c.created_at AS publishedAt,
 EXISTS(SELECT 1 FROM buoy_inapp_authorized_journeys a WHERE a.campaign_id=c.id) AS authorized,
 j.name,j.feature_name AS featureName,j.wait_seconds AS waitSeconds,j.task_title AS taskTitle,c.title AS guideTitle
 FROM buoy_inapp_journeys j JOIN buoy_inapp_campaigns c ON c.id=j.campaign_id`

export async function toggleJourney(db: D1Database, actor: Actor, journeyId: string, input: Record<string, unknown>) {
 requirePerson(actor)
 only(input, ['enabled'])
 insist(typeof input.enabled === 'boolean', 'Choose whether the journey is enabled.')
 await adminWrite(db, actor, [
  guard(db, 'EXISTS(SELECT 1 FROM buoy_inapp_journeys WHERE campaign_id=?)', journeyId),
  ...(input.enabled ? [authorizeJourney(db, actor, journeyId)] : []),
  stmt(db, 'UPDATE buoy_inapp_campaigns SET enabled=? WHERE id=?', Number(input.enabled), journeyId),
  auditRecord(db, actor, input.enabled ? 'journey.resumed' : 'journey.paused', 'journey:' + journeyId)
 ])
 return { id: journeyId }
}

const RUN_LOG = `WITH deliveries AS (
 SELECT d.id,r.id AS runId FROM buoy_inapp_journey_runs r JOIN buoy_inapp_deliveries d
 ON d.campaign_id=r.campaign_id AND d.account_id=r.account_id AND d.person_id=r.person_id
 WHERE r.campaign_id=?
), receipts AS (
 SELECT d.runId,count(DISTINCT d.id) AS reservations,
  sum(coalesce(p.kind='view',0)) AS views,sum(coalesce(p.kind='completion',0)) AS completions,
  sum(coalesce(p.kind='dismissal',0)) AS dismissals
 FROM deliveries d LEFT JOIN buoy_inapp_receipts p ON p.delivery_id=d.id GROUP BY d.runId
), log AS (
 SELECT r.id,r.account_id AS accountId,r.person_id AS personId,person.name AS personName,r.enrolled_at AS enrolledAt,r.due_at AS dueAt,
  r.branch_at AS branchAt,r.adopted,r.task_at AS taskAt,CASE WHEN r.task_at IS NOT NULL THEN r.id END AS taskId,
  r.exited_at AS exitedAt,r.exit_reason AS exitReason,coalesce(p.reservations,0) AS reservations,
  coalesce(p.views,0) AS views,coalesce(p.completions,0) AS completions,coalesce(p.dismissals,0) AS dismissals
 FROM buoy_inapp_journey_runs r JOIN buoy_customer_people person ON person.id=r.person_id LEFT JOIN receipts p ON p.runId=r.id WHERE r.campaign_id=?
)`

export async function journeyReport(db: D1Database, actor: Actor, journeyId: string, after: string | undefined) {
 const [journeys, definitions, totals, log] = await adminRead(db, actor, [
  stmt(db, JOURNEY_STATE + ' WHERE c.id=?', journeyId),
  stmt(db, `SELECT c.body AS guideBody,c.steps,j.feature_events AS featureEvents
   FROM buoy_inapp_journeys j JOIN buoy_inapp_campaigns c ON c.id=j.campaign_id WHERE c.id=?`, journeyId),
  stmt(db, RUN_LOG + `SELECT count(*) AS enrolled,sum(branchAt IS NULL AND exitedAt IS NULL) AS waiting,
   sum(adopted=1) AS guideBranch,sum(adopted=0) AS taskBranch,sum(taskAt IS NOT NULL) AS tasks,
   sum(adopted=0 AND taskAt IS NULL AND exitedAt IS NULL) AS needsCsm,sum(exitedAt IS NOT NULL) AS exited,
   sum(reservations) AS reservations,sum(views) AS views,sum(completions) AS completions,sum(dismissals) AS dismissals FROM log`, journeyId, journeyId),
  stmt(db, RUN_LOG + 'SELECT * FROM log WHERE id>? ORDER BY id LIMIT 101', journeyId, journeyId, after ?? '')
 ])
 insist(journeys.results.length, 'Journey not found.', 404)
 const definition = definitions.results[0] as {guideBody:string;steps:string;featureEvents:string}
 return { journey: journeys.results[0], counts: Object.fromEntries(Object.entries(totals.results[0] as Record<string, number | null>).map(([key, value]) => [key, value ?? 0])),
  definition: {guideBody:definition.guideBody, steps:JSON.parse(definition.steps), featureEvents:JSON.parse(definition.featureEvents)},
  runs: log.results.slice(0, 100), nextCursor: log.results.length > 100 ? (log.results[99] as {id:string}).id : null }
}
