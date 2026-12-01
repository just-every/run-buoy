import type {Bindings} from '../../auth.server'

export type WebhookBindings = Pick<Bindings,'AUTH_LOCAL'|'BUOY_PLAYBOOK_WEBHOOK_URL'>

export function webhookEndpoint(value: string | undefined, bindings?: WebhookBindings) {
 const url = value && URL.canParse(value) ? new URL(value) : null
 if (!url || url.username || url.password || url.href.includes('?') || url.href.includes('#')) return null
 const local = bindings?.AUTH_LOCAL === 'true' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
 if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null
 const approved = bindings?.BUOY_PLAYBOOK_WEBHOOK_URL
 return approved && URL.canParse(approved) && url.href === new URL(approved).href ? url.href : null
}

type Delivery = {deliveryId:string;playbookId:string;versionId:string;runId:string;stepId:string;accountId:string}
export type WebhookResult = {webhookOutcome:'accepted'|'http-error'|'unconfirmed'|'blocked';httpStatus?:number;error?:string}
export const unconfirmedWebhook: WebhookResult = {
 webhookOutcome:'unconfirmed',
 error:'Webhook outcome unconfirmed. Check the delivery ID with the receiver before retrying.',
}

export async function deliverWebhook(url: string, delivery: Delivery): Promise<WebhookResult> {
 let response: Response
 try {
  response = await fetch(url,{
   method:'POST',
   redirect:'manual',
   signal:AbortSignal.timeout(5000),
   headers:{'content-type':'application/json','idempotency-key':delivery.deliveryId},
   body:JSON.stringify(delivery),
  })
 } catch {
  return unconfirmedWebhook
 }
 const httpStatus = response.status
 await response.body?.cancel().catch(() => {})
 if (response.ok) return {webhookOutcome:'accepted',httpStatus}
 return {webhookOutcome:'http-error',httpStatus,error:`Webhook returned HTTP ${httpStatus}. Check the delivery ID with the receiver before retrying.`}
}
