import { auditIfChanged } from '../audit-records'
import { CAMPAIGN_COLUMNS, id, now, stmt, type Campaign, type Mapping } from './model'
// A five-minute pending reservation prevents concurrent fetches overspending a
// cap. Only actual view receipts count as views; expired reservations do not.
export async function deliveries(db:D1Database,sourceId:string,m:Mapping|null,credentialGuard:D1PreparedStatement,mappingGuard:D1PreparedStatement,credentialId:string,erasureGuard:D1PreparedStatement){
 const stamp=now(),expires=new Date(Date.parse(stamp)+300000).toISOString()
 const raw=m?await stmt(db,`SELECT ${CAMPAIGN_COLUMNS},j.campaign_id IS NOT NULL AS journey
  FROM buoy_inapp_campaigns LEFT JOIN buoy_inapp_journeys j ON j.campaign_id=buoy_inapp_campaigns.id
  WHERE source_id=? AND enabled=1 AND (j.campaign_id IS NULL OR EXISTS(
   SELECT 1 FROM buoy_inapp_journey_runs r JOIN buoy_inapp_authorized_journeys auth ON auth.campaign_id=r.campaign_id
   WHERE r.campaign_id=j.campaign_id AND r.account_id=? AND r.person_id=?
   AND r.adopted=1 AND r.exited_at IS NULL)) ORDER BY created_at,id`,sourceId,m.accountId,m.personId).all():{results:[]}
 const candidates=raw.results.map(c=>({...c,steps:JSON.parse(String(c.steps)),enabled:!!c.enabled,deliveryId:id()})) as unknown as (Campaign&{deliveryId:string;journey:number})[]
 const statements=[credentialGuard,mappingGuard,erasureGuard]
 const deliveryIndexes:number[]=[]
 if(m)for(const c of candidates){
  const after=new Date(Date.parse(stamp)-c.windowHours*3600000).toISOString()
  deliveryIndexes.push(statements.length)
  const audience = c.journey ? `EXISTS(
   SELECT 1 FROM buoy_inapp_journey_runs run JOIN buoy_inapp_authorized_journeys auth ON auth.campaign_id=run.campaign_id
   WHERE run.campaign_id=c.id AND run.account_id=? AND run.person_id=?
   AND run.adopted=1 AND run.exited_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM buoy_inapp_deliveries d WHERE d.campaign_id=c.id
    AND d.account_id=run.account_id AND d.person_id=run.person_id
    AND (d.expires_at>? OR EXISTS(SELECT 1 FROM buoy_inapp_receipts r WHERE r.delivery_id=d.id AND r.kind='view'))))`
   : `NOT EXISTS(SELECT 1 FROM buoy_inapp_receipts r JOIN buoy_usage_events e ON e.id=r.event_id JOIN buoy_usage_mappings um ON um.source_id=e.source_id AND um.user_id IS e.user_id AND um.group_id IS e.group_id WHERE r.campaign_id=c.id AND um.person_id=? AND r.kind IN ('completion','dismissal'))
   AND (SELECT count(*) FROM buoy_inapp_receipts r JOIN buoy_usage_events e ON e.id=r.event_id JOIN buoy_usage_mappings um ON um.source_id=e.source_id AND um.user_id IS e.user_id AND um.group_id IS e.group_id WHERE r.campaign_id=c.id AND um.person_id=? AND r.kind='view' AND e.observed_at>?)
    +(SELECT count(*) FROM buoy_inapp_deliveries d WHERE d.campaign_id=c.id AND d.person_id=? AND d.expires_at>? AND NOT EXISTS(SELECT 1 FROM buoy_inapp_receipts r WHERE r.delivery_id=d.id AND r.kind='view'))<c.max_views`
  const args = c.journey ? [m.accountId,m.personId,stamp] : [m.personId,m.personId,after,m.personId,stamp]
  statements.push(stmt(db,`INSERT INTO buoy_inapp_deliveries(id,campaign_id,account_id,person_id,source_id,claim_key,created_at,expires_at)
   SELECT ?,c.id,?,?,?,?,?,? FROM buoy_inapp_campaigns c WHERE c.id=? AND c.enabled=1
   AND EXISTS(SELECT 1 FROM buoy_segment_entries se WHERE se.segment_id=c.segment_id AND se.account_id=? AND se.exited_at IS NULL)
   AND ${audience}`,c.deliveryId,m.accountId,m.personId,sourceId,m.claimKey,stamp,expires,c.id,m.accountId,...args))
  if(c.journey)statements.push(auditIfChanged(db,{kind:'system',id:'inapp-journey'},'journey.guide-delivered','inapp-delivery:'+c.deliveryId))
 }
 statements.push(stmt(db,'UPDATE buoy_inapp_credentials SET last_used_at=? WHERE id=?',stamp,credentialId),stmt(db,'DELETE FROM buoy_assertions'))
 const results=await db.batch(statements)
 return {messages:candidates.filter((_,i)=>results[deliveryIndexes[i]].meta.changes===1).map(c=>({id:c.id,kind:c.kind,title:c.title,body:c.body,steps:c.steps,deliveryId:c.deliveryId}))}
}
