import type {Bindings} from '../../auth.server'
import {auditRecord} from '../audit-records'
import {authority,guard,insist,now,Problem,requirePerson,stmt,type Actor} from '../core'

// Whoever pauses or stops the agents stops what Buoy does by itself too: its own AI, playbook webhooks and
// onboarding follow-up. This file alone decides that, and every such write carries the same SQL again.

/** 'switch': Pause all agents under Audit, which clears a Pause at /agents too. 'here': Pause at /agents, which a Stop closes to the owner. 'business': the signed pause of this installation's
 * own Business. 'stopped': the link to the Business was stopped. No Resume can come from there, so the owner goes on here. */
export type Hold='switch'|'here'|'business'|'stopped'
const KEY='ai-after-stop'
const quoted=(value='')=>"'"+value.replaceAll("'","''")+"'"

/** Who holds it now, or NULL. A policy that ran out or never came holds nothing, and neither does another installation's.
 * The owner's go-on ends one Stop together with every pause signed before it. */
export const holdSql=(env:Bindings)=>`(SELECT CASE
 WHEN h.stopped AND (h.ended IS NULL OR h.paused>h.ended) THEN 'stopped'
 WHEN EXISTS(SELECT 1 FROM buoy_agent_settings WHERE singleton=1 AND disabled=1) THEN 'switch'
 WHEN EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused<>0) THEN CASE WHEN h.stopped THEN 'switch' ELSE 'here' END
 WHEN h.paused IS NOT NULL AND NOT h.stopped THEN 'business' END
 FROM (SELECT EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1) AS stopped,
  (SELECT json_extract(y.value,'$.seq') FROM buoy_settings y JOIN bs_settings b ON b.singleton=1 AND json_extract(y.value,'$.stop')=b.token WHERE y.key='${KEY}') AS ended,
  (SELECT COALESCE(json_extract(envelope,'$.seq'),0) FROM agent_door_state WHERE id=1 AND json_extract(envelope,'$.paused')=1
   AND json_extract(envelope,'$.iss')=${quoted(env.RER_OWNER_CLAIM_ISSUER)} AND json_extract(envelope,'$.sub')=${quoted(env.RER_OWNER_CLAIM_INSTALLATION_ID)}) AS paused) h)`
export const runsSql=(env:Bindings)=>holdSql(env)+' IS NULL'

const ALSO='Playbook webhooks and onboarding follow-up wait too.'
const WHY:Record<Hold,string>={
 switch:'All agents are paused under Audit, so Buoy’s own AI is paused too. It goes on when the owner clears Pause all agents there.',
 here:'Agents are paused in this Buoy, so Buoy’s own AI is paused too. It goes on when the owner resumes agents under Agents.',
 business:'Your Business paused its agents, so Buoy’s own AI is paused too. It goes on when agents are resumed there.',
 stopped:'The link to your Business was stopped, so Buoy’s own AI stopped too. It goes on when the owner lets it go on under AI settings.',
}
export interface HoldState {by:Hold;why:string;also:string}
export async function holdState(env:Bindings):Promise<HoldState|null>{
 const by=await env.DB.prepare(`SELECT ${holdSql(env)} AS hold`).first<Hold>('hold')
 return by&&{by,why:WHY[by],also:ALSO}
}

/** `called`: the model had already been asked, so its cost stands and nothing asks it again. */
export class Held extends Problem {
 constructor(why:string,public called:boolean){super(409,called?why+' The model’s answer was not kept. Its cost is recorded.':why)}
}
/** One plain sentence for whoever asks for AI help while it stands still. */
export async function needAi(env:Bindings,called=false){
 const hold=await holdState(env);if(hold)throw new Held(hold.why,called)
}
/** Commits only while nothing holds Buoy's AI at that moment. */
export async function landAi(env:Bindings,statements:D1PreparedStatement[],called=true){
 try{return await env.DB.batch([guard(env.DB,runsSql(env)),...statements])}catch(error){await needAi(env,called);throw error}
}

/** After a Stop the owner alone lets it go on, here. A later pause of any kind holds again. */
export async function goOn(env:Bindings,actor:Actor){
 requirePerson(actor,true)
 const db=env.DB
 insist((await holdState(env))?.by==='stopped','Only a stopped link to your Business is ended here.',409)
 await db.batch([authority(db,actor,true),guard(db,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role='owner')",actor.id),guard(db,holdSql(env)+"='stopped'"),
  stmt(db,`INSERT INTO buoy_settings(key,value,updated_by,updated_at) SELECT '${KEY}',json_object('stop',b.token,'seq',COALESCE((SELECT json_extract(envelope,'$.seq') FROM agent_door_state WHERE id=1),0)),?,? FROM bs_settings b WHERE b.singleton=1
   ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,'person:'+actor.id+':'+actor.displayName,now()),
  auditRecord(db,actor,'ai.went-on-after-stop','ai:settings'),stmt(db,'DELETE FROM buoy_assertions')])
 return {hold:await holdState(env)}
}
