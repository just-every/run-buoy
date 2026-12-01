import { branchDestination, waitReady } from '../play/flow'
import { localTime, taskTiming } from '../settings'
import { stmt } from '../core'
import { DELIVERY_AUDIENCE } from '../usage/mappings'
import type { Mapping } from './model'

type Audience = { campaignId: string } | { sourceId: string; mapping: Mapping }

function audienceFilter(audience?: Audience): [string, string[]] {
 if (!audience) return ['', []]
 if ('campaignId' in audience) return ['AND c.id=?', [audience.campaignId]]
 return ['AND c.source_id=? AND m.account_id=? AND m.person_id=?',
  [audience.sourceId, audience.mapping.accountId, audience.mapping.personId]]
}

export function enrollJourneys(db: D1Database, at: string, audience?: Audience) {
 const [filter, args] = audienceFilter(audience)
 // Discovery can occur on a relay request or on Cron. Start the clock at
 // the first instant the published journey, segment entry and mapping coexist.
 return stmt(db, `WITH audience AS (
  SELECT c.id AS campaignId,m.account_id AS accountId,m.person_id AS personId,se.id AS entryId,
   max(c.created_at,se.entered_at,min(m.reviewed_at)) AS enrolledAt,j.wait_seconds AS waitSeconds
  FROM buoy_inapp_journeys j JOIN buoy_inapp_campaigns c ON c.id=j.campaign_id
  JOIN buoy_inapp_authorized_journeys auth ON auth.campaign_id=c.id
  JOIN buoy_segment_entries se ON se.segment_id=c.segment_id AND se.exited_at IS NULL
  JOIN buoy_usage_mappings m ON m.source_id=c.source_id AND m.account_id=se.account_id AND m.user_id IS NOT NULL
  JOIN buoy_customer_memberships cm ON cm.account_id=m.account_id AND cm.person_id=m.person_id
  LEFT JOIN buoy_classifications cl ON cl.account_id=m.account_id
  WHERE c.enabled=1 AND cl.stage IS NOT 'churned' ${filter}
   AND NOT EXISTS(SELECT 1 FROM buoy_inapp_journey_runs r WHERE r.campaign_id=c.id AND r.account_id=m.account_id AND r.person_id=m.person_id)
  GROUP BY c.id,m.account_id,m.person_id,se.id
 )
 INSERT INTO buoy_inapp_journey_runs(id,campaign_id,account_id,person_id,entry_id,enrolled_at,due_at)
 SELECT lower(hex(randomblob(16))),campaignId,accountId,personId,entryId,enrolledAt,
  strftime('%Y-%m-%dT%H:%M:%fZ',enrolledAt,printf('+%d seconds',waitSeconds))
 FROM audience WHERE enrolledAt<=?
 ON CONFLICT(campaign_id,account_id,person_id) DO NOTHING`, ...args, at)
}

const RUNS = `FROM buoy_inapp_journey_runs r
 JOIN buoy_inapp_journeys j ON j.campaign_id=r.campaign_id
 JOIN buoy_inapp_campaigns c ON c.id=r.campaign_id
 JOIN buoy_inapp_authorized_journeys auth ON auth.campaign_id=c.id`

const ELIGIBLE = `r.exited_at IS NULL AND c.enabled=1
 AND EXISTS(SELECT 1 FROM buoy_segment_entries se WHERE se.id=r.entry_id AND se.exited_at IS NULL)
 AND EXISTS(SELECT 1 FROM buoy_customer_memberships cm WHERE cm.account_id=r.account_id AND cm.person_id=r.person_id)
 AND NOT EXISTS(SELECT 1 FROM buoy_classifications cl WHERE cl.account_id=r.account_id AND cl.stage='churned')
 AND EXISTS(SELECT 1 FROM buoy_usage_mappings m WHERE m.source_id=c.source_id AND m.account_id=r.account_id AND m.person_id=r.person_id AND m.user_id IS NOT NULL)`

// Resolve only evidence attributed to this person in this account and source.
// Limit the observation to the configured wait window even if Cron runs late.
const ADOPTED = `EXISTS(SELECT 1 FROM buoy_usage_mappings m
 JOIN buoy_usage_events e ON e.source_id=m.source_id AND e.user_id=m.user_id AND e.group_id IS m.group_id
 WHERE m.source_id=c.source_id AND m.account_id=r.account_id AND m.person_id=r.person_id
  AND e.type IN ('track','event') AND e.event IN (SELECT value FROM json_each(j.feature_events))
  AND ${DELIVERY_AUDIENCE}
  AND e.observed_at>=r.enrolled_at AND e.observed_at<=r.due_at AND e.received_at<=?)`

export async function advanceJourneys(db: D1Database, clock: Date, audience?: Extract<Audience, { sourceId: string }>, fences: D1PreparedStatement[] = []) {
 const at = clock.toISOString()
 const configured = await stmt(db, `SELECT 1 FROM buoy_inapp_authorized_journeys auth JOIN buoy_inapp_campaigns c ON c.id=auth.campaign_id
  WHERE c.enabled=1 ${audience ? 'AND c.source_id=?' : ''} LIMIT 1`, ...(audience ? [audience.sourceId] : [])).first()
 if (!configured) return
 await db.batch([...fences, enrollJourneys(db, at, audience), stmt(db, 'DELETE FROM buoy_assertions')])
 const filter = audience ? 'AND c.source_id=? AND r.account_id=? AND r.person_id=?' : ''
 const args = audience ? [audience.sourceId, audience.mapping.accountId, audience.mapping.personId] : []
 const pending = await stmt(db, `SELECT r.id,r.due_at AS dueAt,${ADOPTED} AS adopted
  ${RUNS} WHERE ${ELIGIBLE} AND r.branch_at IS NULL AND r.due_at<=? ${filter}
  ORDER BY r.due_at,r.id LIMIT 500`, at, at, ...args).all<{id:string;dueAt:string;adopted:number}>()
 const decisions = pending.results.filter(run => waitReady(at, run.dueAt))
  .map(run => ({ id: run.id, adopted: branchDestination(!!run.adopted, 1, 0) }))
 const dueDate = localTime((await taskTiming(db)).timeZone, clock).date
 // In one transaction recheck the branch evidence, create handoffs for active
 // CSMs and mark them done. The run ID is the stable proposal and task ID.
 await db.batch([...fences,
  stmt(db, `UPDATE buoy_inapp_journey_runs SET adopted=json_extract(d.value,'$.adopted'),branch_at=?
   FROM json_each(?) d
   WHERE buoy_inapp_journey_runs.id=json_extract(d.value,'$.id')
   AND EXISTS(SELECT 1 ${RUNS} WHERE r.id=buoy_inapp_journey_runs.id
    AND ${ELIGIBLE} AND r.branch_at IS NULL AND ${ADOPTED}=json_extract(d.value,'$.adopted'))`,
   at, JSON.stringify(decisions), at),
  stmt(db, `INSERT INTO buoy_proposals(id,account_id,kind,account_revision,snapshot,payload,status,prepared_by,prepared_at,approved_by,approved_at)
   SELECT r.id,a.id,'playbook',a.revision,a.document,
    json_object('title',j.task_title,'dueDate',?,'ownerId',o.id,'priority','medium','type','adoption'),
    'approved','automation:inapp-journey',?,'automation:inapp-journey',?
   ${RUNS} JOIN buoy_accounts a ON a.id=r.account_id
   JOIN buoy_account_owners co ON co.account_id=a.id
   JOIN oa_operators o ON o.id=co.owner_id AND o.status='active'
   WHERE ${ELIGIBLE} AND r.adopted=0 AND r.task_at IS NULL ${filter}`, dueDate, at, at, ...args),
  stmt(db, `INSERT INTO buoy_tasks(id,account_id,proposal_id,title,due_date,owner_id,priority,type)
   SELECT r.id,r.account_id,p.id,j.task_title,?,json_extract(p.payload,'$.ownerId'),'medium','adoption'
   ${RUNS} JOIN buoy_proposals p ON p.id=r.id
   WHERE r.task_at IS NULL AND r.adopted=0 AND r.exited_at IS NULL ${filter}`, dueDate, ...args),
  stmt(db, `INSERT INTO buoy_audit(id,actor,action,subject,detail,occurred_at)
   SELECT lower(hex(randomblob(16))),'system:inapp-journey','journey.task-assigned','journey-run:'||r.id,'',?
   ${RUNS} JOIN buoy_tasks t ON t.id=r.id WHERE r.task_at IS NULL AND r.exited_at IS NULL ${filter}`, at, ...args),
  stmt(db, `UPDATE buoy_accounts SET revision=lower(hex(randomblob(16))) WHERE id IN (
   SELECT r.account_id ${RUNS} JOIN buoy_tasks t ON t.id=r.id WHERE r.task_at IS NULL AND r.exited_at IS NULL ${filter})`, ...args),
  stmt(db, `UPDATE buoy_inapp_journey_runs SET task_at=? WHERE id IN (
   SELECT r.id ${RUNS} JOIN buoy_tasks t ON t.id=r.id WHERE r.task_at IS NULL AND r.exited_at IS NULL ${filter})`, at, ...args),
  stmt(db, 'DELETE FROM buoy_assertions')
 ])
}
