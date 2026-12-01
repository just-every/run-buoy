import type {Bindings} from '../../auth.server'
import {unseal} from '../connectors/vault'
import {id,stmt} from '../core'
import {localHealthWebhooks,webhookEndpoint} from './webhook-endpoint'
import {activeWebhook} from './webhooks'

const hour = 60 * 60 * 1000
const maxAttempts = 4
const utf8 = new TextEncoder()
const subscriptionActive = `EXISTS(SELECT 1 FROM buoy_health_webhook_subscriptions s WHERE s.id=d.subscription_id AND ${activeWebhook})`
type Delivery = {id:string;subscriptionId:string;sealed:string;body:string;attemptCount:number}
type Attempt = {outcome:'delivered'|'http_error'|'transport_error'|'interrupted';status:number|null}

async function post(env: Bindings, delivery: Delivery, lease: string): Promise<Attempt> {
 try {
  const {endpoint,signingSecret} = JSON.parse(await unseal(env.SESSION_SECRET, 'health-webhook:'+delivery.subscriptionId, delivery.sealed))
  const target = webhookEndpoint(endpoint, env)
  const timestamp = String(Math.floor(Date.now() / 1000))
  const key = await crypto.subtle.importKey('raw', utf8.encode(signingSecret), {name:'HMAC',hash:'SHA-256'}, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', key, utf8.encode(timestamp+'.'+delivery.id+'.'+delivery.body))
  const signature = [...new Uint8Array(mac)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  // Recheck after decryption and signing so a stop or erasure cancels claimed
  // work up to the point where the HTTP request is in flight.
  if (!await stmt(env.DB,`SELECT 1 FROM buoy_health_webhook_deliveries d WHERE d.id=? AND d.lease_id=? AND ${subscriptionActive}`,delivery.id,lease).first()) {
   return {outcome:'interrupted',status:null}
  }
  const response = await fetch(target, {
   method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),body:delivery.body,
   headers:{'content-type':'application/json','buoy-event-id':delivery.id,'buoy-timestamp':timestamp,'buoy-signature':'v1='+signature}
  })
  await response.body?.cancel().catch(() => {})
  return {outcome:response.ok ? 'delivered' : 'http_error',status:response.status}
 } catch {
  return {outcome:'transport_error',status:null}
 }
}

async function deliver(env: Bindings, delivery: Delivery) {
 const db = env.DB, lease = id(), number = delivery.attemptCount + 1
 const at = Date.now(), delay = hour * 2 ** (number-1)
 const [claimed] = await db.batch([
  stmt(db,`UPDATE buoy_health_webhook_deliveries AS d SET state='sending',attempt_count=?,next_attempt_at=?,lease_id=?,lease_until=?
   WHERE d.id=? AND d.state='pending' AND d.attempt_count=? AND d.next_attempt_at<=? AND ${subscriptionActive}`,
   number,at+delay,lease,at+120000,delivery.id,delivery.attemptCount,at),
  stmt(db,`INSERT INTO buoy_health_webhook_attempts(delivery_id,number,started_at,outcome)
   SELECT id,attempt_count,?,'sending' FROM buoy_health_webhook_deliveries WHERE id=? AND lease_id=?`,at,delivery.id,lease)
 ])
 if (claimed.meta.changes !== 1) return
 const result = await post(env,delivery,lease)
 const state = result.outcome === 'delivered' ? 'delivered' : number === maxAttempts ? 'failed' : 'pending'
 await db.batch([
  stmt(db,`UPDATE buoy_health_webhook_attempts SET outcome=?,http_status=? WHERE delivery_id=? AND number=?
   AND EXISTS(SELECT 1 FROM buoy_health_webhook_deliveries WHERE id=? AND lease_id=?)`,
   result.outcome,result.status,delivery.id,number,delivery.id,lease),
  stmt(db,`UPDATE buoy_health_webhook_deliveries SET state=?,next_attempt_at=?,lease_id=NULL,lease_until=NULL
   WHERE id=? AND lease_id=?`,state,Date.now()+delay,delivery.id,lease)
 ])
}

export async function dispatchHealthWebhooks(env: Bindings) {
 if (!localHealthWebhooks(env)) return
 const db = env.DB, now = Date.now()
 // An invocation may end after a receiver accepted the request. Recover the
 // lease and retain the attempt; the receiver can deduplicate by event ID.
 await db.batch([
  stmt(db,`UPDATE buoy_health_webhook_attempts AS a SET outcome='interrupted' WHERE a.outcome='sending' AND EXISTS(
   SELECT 1 FROM buoy_health_webhook_deliveries d WHERE d.id=a.delivery_id AND d.attempt_count=a.number AND d.state='sending' AND d.lease_until<=?)`,now),
  stmt(db,`UPDATE buoy_health_webhook_deliveries SET state=CASE WHEN attempt_count>=? THEN 'failed' ELSE 'pending' END,
   lease_id=NULL,lease_until=NULL WHERE state='sending' AND lease_until<=?`,maxAttempts,now)
 ])
 const {results} = await stmt(db,`SELECT d.id,d.subscription_id AS subscriptionId,s.sealed,
  json_set(d.body,'$.id',d.id) AS body,d.attempt_count AS attemptCount
  FROM buoy_health_webhook_deliveries d JOIN buoy_health_webhook_subscriptions s ON s.id=d.subscription_id
  WHERE d.state='pending' AND d.next_attempt_at<=? AND ${activeWebhook}
  ORDER BY d.next_attempt_at,d.id LIMIT 10`,now).all<Delivery>()
 await Promise.all(results.map(delivery => deliver(env,delivery)))
}
