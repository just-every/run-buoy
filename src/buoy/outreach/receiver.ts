import type {Bindings} from '../../auth.server'
import {digest,jsonBody} from '../access'
import {accountAudit} from '../audit-records'
import {id,insist,now,requirePerson,stmt,type Actor} from '../core'
import {webhookEndpoint} from '../play/webhook'
import {messageOf} from './joined'
import {keepAnswer} from './stops'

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
export const renewalDestination=(env:Bindings)=>destination(env,env.BUOY_OUTREACH_URL,env.BUOY_OUTREACH_SECRET)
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
   return {status:response.ok?'accepted' as const:'http-error' as const,reason:null}
  }catch{return {status:'unconfirmed' as const,reason:null}}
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
 // A receiver repeats a delivery without its time, so a repeat is never a later stop.
 const recorded=await respond(env.DB,deliveryId,response,hash,'Buoy, an answer through the company’s receiver',false)
 insist(recorded!=='conflict','Response already recorded.',409)
 return new Response(null,{status:204,headers:{'cache-control':'no-store'}})
}

export const ledger=(deliveryId:string)=>deliveryId.startsWith('play-')?{table:'buoy_delegated_plays',column:'delivery_id'}:{table:'buoy_outreach',column:'id'}
// The first answer stands, and an opt-out replaces any of them. The hash is
// absent only for a signed-in person recording an answer given elsewhere.
// What goes with a newly recorded answer directly follows it, so it can ask changes().
export async function respond(db:D1Database,deliveryId:string,response:string,hash:string|null,said_to:string,again=true,withAnswer:D1PreparedStatement[]=[]){
 const {table,column}=ledger(deliveryId),match=column+'=? AND (? IS NULL OR reply_hash=?)',at=now()
 // The day and the words are kept first: the trigger adds a stop only where none is.
 const kept=response==='stop'?[keepAnswer(db,table,column,deliveryId,hash,at,said_to,again)]:[]
 const results=await db.batch([...kept,stmt(db,`UPDATE ${table} SET response=?,responded_at=?
  WHERE ${match} AND (response IS NULL OR (?='stop' AND response<>'stop'))`,response,at,deliveryId,hash,hash,response),...withAnswer])
 if(results[kept.length].meta.changes)return 'recorded'
 const row=await stmt(db,`SELECT response FROM ${table} WHERE ${match}`,deliveryId,hash,hash).first<{response:string}>()
 insist(row,'Unknown delivery.',404)
 return row.response===response?'repeated':'conflict'
}

/** A customer can also answer by phone or to the sender's own mailbox. */
export async function recordAnswer(db:D1Database,actor:Actor,deliveryId:string,input:Record<string,unknown>){
 requirePerson(actor)
 const {response}=input
 insist(Object.keys(input).length===1&&typeof response==='string'&&['replied','cancelled','stop'].includes(response),'Choose replied, cancelled or stop.')
 const {table,column}=ledger(deliveryId)
 const row=await stmt(db,table==='buoy_outreach'?`SELECT r.account_id AS accountId FROM buoy_outreach o JOIN buoy_renewals r ON ${messageOf('r.id')} WHERE o.id=?`
  :'SELECT r.account_id AS accountId FROM buoy_delegated_plays d JOIN buoy_playbook_runs r ON r.id=d.run_id WHERE d.delivery_id=?',deliveryId).first<{accountId:string}>()
 insist(row,'Unknown delivery.',404)
 // Whoever records this already heard the customer. Only the customer's own answer leaves a request for contact open.
 const heard=response==='replied'?[stmt(db,`INSERT INTO buoy_contact_answers(id,delivery_id,asked_at,account_id,contact_id,done,answered_by,answered_at)
  SELECT ?,${column},responded_at,?,contact_id,?,?,? FROM ${table} WHERE ${column}=? AND changes()=1`,
  id(),row.accountId,'Staff recorded an answer given elsewhere.',`person:${actor.id}:${actor.displayName}`,now(),deliveryId)]:[]
 const result=await respond(db,deliveryId,response,null,'Buoy, an answer that staff recorded',true,heard)
 insist(result!=='conflict','Response already recorded.',409)
 if(result==='recorded')await db.batch(accountAudit(db,actor,row.accountId,'outreach.answer-recorded',response))
 return {deliveryId,response}
}
