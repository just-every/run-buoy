import type {Bindings} from '../../auth.server'
import {digest,jsonBody} from '../access'
import {id,insist,now,stmt} from '../core'
import {webhookEndpoint} from '../play/webhook'

export const templates=['check-in','review'] as const
export type Template=typeof templates[number]
type PlayDelivery={deliveryId:string;playbookId:string;versionId:string;runId:string;stepId:string;accountId:string;contactId:string;subject:string;body:string}
type Delivery={deliveryId:string;renewalId:string;accountId:string;contactId:string;template:Template}

// Only an installation binding can address the company's template receiver.
// It resolves the account's permitted contact and checks suppression at send.
export const receiver=(env:Bindings)=>channel<Delivery>(env,env.BUOY_OUTREACH_URL,env.BUOY_OUTREACH_SECRET)
export const playReceiver=(env:Bindings)=>channel<PlayDelivery>(env,env.BUOY_PLAY_OUTREACH_URL,env.BUOY_PLAY_OUTREACH_SECRET)

// Surface an unavailable channel before asking for approval. Never infer
// play permission or a destination from an older installation binding.
export const playDestination=(env:Bindings)=>destination(env,env.BUOY_PLAY_OUTREACH_URL,env.BUOY_PLAY_OUTREACH_SECRET)
function destination(env:Bindings,endpoint?:string,secret?:string){
 const url=webhookEndpoint(endpoint,{AUTH_LOCAL:env.AUTH_LOCAL,BUOY_PLAYBOOK_WEBHOOK_URL:endpoint})
 return secret&&secret.length>=32&&env.RER_DEMO!=='1'?url:null
}

async function channel<T extends {deliveryId:string}>(env:Bindings,endpoint?:string,secret?:string){
 const url=destination(env,endpoint,secret)
 insist(url,'Configure the approved outreach receiver.',409)
 const replyKey=id()+id(),replyHash=await digest(replyKey)
 return {replyHash,async send(delivery:T){
  try{
   const response=await fetch(url,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(5000),
    headers:{'content-type':'application/json',authorization:'Bearer '+secret,'idempotency-key':delivery.deliveryId,'buoy-reply-key':replyKey},
    body:JSON.stringify(delivery)})
   await response.body?.cancel().catch(()=>{})
   return response.ok?'accepted':'http-error'
  }catch{return 'unconfirmed'}
 }}
}

// A capability covers one delivery and only a bounded response category.
// A reply can arrive before the dispatch HTTP response, or after a timeout.
export async function recordReply(env:Bindings,request:Request){
 const bearer=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9-]{72})$/)
 insist(bearer&&new URL(request.url).origin===env.AUTH_ORIGIN,'Invalid reply authority.',401)
 const hash=await digest(bearer[1]),body=await jsonBody(request)
 const {deliveryId,response}=body
 if(typeof deliveryId==='string'&&deliveryId.startsWith('play-')&&response==='delivered'&&Object.keys(body).length===2){
  const result=await stmt(env.DB,`UPDATE buoy_delegated_plays SET delivered_at=coalesce(delivered_at,?)
   WHERE delivery_id=? AND reply_hash=?`,now(),deliveryId,hash).run()
  insist(result.meta.changes,'Unknown delivery.',404)
  return new Response(null,{status:204,headers:{'cache-control':'no-store'}})
 }
 insist(Object.keys(body).length===2&&typeof deliveryId==='string'&&typeof response==='string'&&['replied','cancelled','stop'].includes(response),'Invalid response.')
 const play=deliveryId.startsWith('play-')
 const table=play?'buoy_delegated_plays':'buoy_outreach',column=play?'delivery_id':'id'
 const result=await stmt(env.DB,`UPDATE ${table} SET response=?,responded_at=?
  WHERE ${column}=? AND reply_hash=? AND (response IS NULL OR (?='stop' AND response<>'stop'))`,
 response,now(),deliveryId,hash,response).run()
 if(!result.meta.changes){
  const row=await stmt(env.DB,`SELECT response FROM ${table} WHERE ${column}=? AND reply_hash=?`,deliveryId,hash).first<{response:string}>()
  insist(row,'Unknown delivery.',404)
  insist(row.response===response,'Response already recorded.',409)
 }
 return new Response(null,{status:204,headers:{'cache-control':'no-store'}})
}
