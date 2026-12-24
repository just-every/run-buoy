import type {Bindings} from '../../auth.server'
import {auditIfChanged} from '../audit-records'
import {seal} from '../connectors/vault'
import {guard,id,insist,now,stmt,text,type Actor} from '../core'
import {localHealthWebhooks,webhookEndpoint} from './webhook-endpoint'
import {withdrawable} from '../withdrawal'

export const webhookPath = '/api/buoy/v1/health-webhooks'
export const activeWebhook = `s.revoked_at IS NULL AND s.sealed IS NOT NULL AND EXISTS (
 SELECT 1 FROM oa_operators o WHERE o.id=s.owner_id AND o.status='active' AND o.role='owner' AND o.version=s.owner_version
)`

export interface WebhookInventory {
 subscriptions: {id:string;label:string;endpointOrigin:string;accountIds:string[];createdAt:string;state:'active'|'stopped'}[]
 attempts: {eventId:string;subscriptionId:string;accountId:string;number:number;startedAt:number;outcome:string;httpStatus:number|null;nextAttemptAt:number|null}[]
}

export async function subscribeHealthWebhook(env: Bindings, actor: Actor, input: Record<string, unknown>) {
 insist(localHealthWebhooks(env), 'Health webhooks are available only in local development.',403)
 insist(Object.keys(input).every(key => ['label','endpoint','accountIds','signingSecret'].includes(key)), 'Unsupported webhook setting.')
 const label = text(input.label, 'Subscription label', 100)
 const endpoint = webhookEndpoint(text(input.endpoint, 'Webhook URL', 2048), env)
 const signingSecret = input.signingSecret
 insist(typeof signingSecret === 'string' && /^[!-~]{32,256}$/.test(signingSecret), 'Enter a signing secret of 32 to 256 printable ASCII characters without spaces.')
 const selection = input.accountIds
 insist(Array.isArray(selection) && selection.length >= 1 && selection.length <= 50
  && selection.every(value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value)),
 'Select between 1 and 50 existing accounts.')
 const accountIds = JSON.stringify([...new Set(selection)].sort())
 const subscriptionId = id()
 const encrypted = await seal(env.SESSION_SECRET, 'health-webhook:'+subscriptionId, JSON.stringify({endpoint:endpoint.href,signingSecret}))
 const db = env.DB
 await db.batch([
  guard(db, "EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')", actor.id),
  guard(db, `(SELECT count(*) FROM buoy_health_webhook_subscriptions s WHERE ${activeWebhook})<50`),
  guard(db, 'NOT EXISTS(SELECT value FROM json_each(?) EXCEPT SELECT id FROM buoy_accounts)', accountIds),
  stmt(db, `INSERT INTO buoy_health_webhook_subscriptions(id,label,endpoint_origin,sealed,owner_id,owner_version,created_at)
   SELECT ?,?,?,?,id,version,? FROM oa_operators WHERE id=?`, subscriptionId,label,endpoint.origin,encrypted,now(),actor.id),
  auditIfChanged(db,actor,'integration.health-webhook-subscribed','health-webhook:'+subscriptionId),
  stmt(db, 'INSERT INTO buoy_health_webhook_accounts(subscription_id,account_id) SELECT ?,value FROM json_each(?)', subscriptionId,accountIds),
  stmt(db, 'DELETE FROM buoy_assertions')
 ])
 return {id:subscriptionId,label,endpointOrigin:endpoint.origin,accountIds:JSON.parse(accountIds)}
}

export async function stopHealthWebhook(db: D1Database, actor: Actor, subscriptionId: string) {
 await withdrawable(db,'webhook',subscriptionId)
 await db.batch([
  guard(db, "EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')", actor.id),
  stmt(db, 'UPDATE buoy_health_webhook_subscriptions SET revoked_at=?,sealed=NULL WHERE id=? AND revoked_at IS NULL',now(),subscriptionId),
  auditIfChanged(db,actor,'integration.health-webhook-stopped','health-webhook:'+subscriptionId),
  stmt(db, 'DELETE FROM buoy_assertions')
 ])
 return {status:'stopped'}
}

export async function healthWebhookInventory(db: D1Database): Promise<WebhookInventory> {
 const [subscriptions,attempts] = await db.batch([
  stmt(db,`SELECT s.id,s.label,s.endpoint_origin AS endpointOrigin,s.created_at AS createdAt,
   CASE WHEN ${activeWebhook} THEN 'active' ELSE 'stopped' END AS state,
   (SELECT json_group_array(account_id) FROM (SELECT account_id FROM buoy_health_webhook_accounts WHERE subscription_id=s.id ORDER BY account_id)) AS accountIds
   FROM buoy_health_webhook_subscriptions s ORDER BY s.created_at DESC,s.id`),
  stmt(db,`SELECT d.id AS eventId,d.subscription_id AS subscriptionId,d.account_id AS accountId,
   a.number,a.started_at AS startedAt,a.outcome,a.http_status AS httpStatus,
   CASE WHEN ${activeWebhook} AND d.state='pending' AND d.attempt_count=a.number THEN d.next_attempt_at END AS nextAttemptAt
   FROM buoy_health_webhook_attempts a JOIN buoy_health_webhook_deliveries d ON d.id=a.delivery_id
   JOIN buoy_health_webhook_subscriptions s ON s.id=d.subscription_id
   ORDER BY a.started_at DESC,a.delivery_id,a.number DESC LIMIT 100`)
 ])
 return {
  subscriptions:(subscriptions.results as (Omit<WebhookInventory['subscriptions'][number],'accountIds'>&{accountIds:string})[])
   .map(row => ({...row,accountIds:JSON.parse(row.accountIds)})),
  attempts:attempts.results as WebhookInventory['attempts']
 }
}
