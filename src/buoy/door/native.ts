import {nativeAnswers,refusal} from './refusal'
import type {Bindings} from '../../auth.server'
import {ToolRefusal,type ToolContext} from '../../modules/agent-door/index.ts'
import {Problem,type Actor} from '../core'
import {roleAccess, type RoleAccess} from '../roles/access'
import {COMMANDS,requireCommand} from '../agent-policy/policy'
import type {DoorCommand} from './authority'
import {localAgentGrant} from './credentials'
import {UnsureYear} from '../revenue/year'

export async function nativeAuthority(env:Bindings,ctx:Pick<ToolContext,'person'|'agent'|'consent'>,command:DoorCommand,write=false) {
 const person:Actor={id:ctx.person.id,role:ctx.person.role,displayName:ctx.person.name,kind:'person'}
 const access=await roleAccess(env.DB,person)
 if(access.stale || write && access.restricted && !command.startsWith('recovery.') || command.startsWith('experiment.') && (access.restricted || !['owner','admin'].includes(person.role))) throw refusal('native_authority_refused')
 const paused=await env.DB.prepare('SELECT disabled FROM buoy_agent_settings WHERE singleton=1').first<{disabled:number}>()
 if(paused?.disabled)throw refusal('agents_paused')
 const grant=ctx.consent?null:await localAgentGrant(env,ctx.agent.id)
 if(!ctx.consent && (!grant||grant.ownerId!==person.id))throw refusal('unauthenticated')
 if(grant){
  const local=COMMANDS.find(scope=>scope===command)
  if(!local)throw refusal('insufficient_scope')
  requireCommand(grant.policy,local)
 }
 return {person,access,grant}
}

/** The sponsor is used for authorization, never substituted as the effect actor. */
export async function nativeActor(env:Bindings,ctx:ToolContext,command:DoorCommand,write=false):Promise<{actor:Actor;person:Actor;access:RoleAccess}> {
 const {person,access,grant}=await nativeAuthority(env,ctx,command,write)
 const state=await env.DB.prepare('SELECT envelope,local_document,local_revision FROM agent_door_state WHERE id=1').first<{envelope:string|null;local_document:string|null;local_revision:number}>()
 const actor:Actor={...person,kind:'agent',...(grant?{tokenId:grant.id,agentPolicy:grant.policy}:{}),door:{
  sponsorId:person.id,sponsorRole:person.role,sponsorVersion:access.nativeVersion,agentId:ctx.agent.id,
  clientId:ctx.clientId,consent:ctx.consent,operationId:ctx.operationId,scopes:ctx.scopes,label:ctx.actor.label,
  envelope:state?.envelope??null,document:state?.local_document??null,localRevision:state?.local_revision??0,roleRevision:access.revision,
 }}
 return {actor,person,access}
}

export async function nativeCall<T>(call:()=>Promise<T>):Promise<T>{
 try{return await call()}catch(error){
  if(error instanceof UnsureYear)throw new ToolRefusal('invalid_arguments',error.message,{next:'Read the year on the signed paper, or ask whoever has it. If the dates are wrong, send the right ones. If recorded terms have the wrong year, send these with buoy.account.contract and corrects set to the contractStart those are recorded with. Only if the paper really states this year, repeat the call with datesConfirmed true.'})
  // A rejected value or state carries its reason, so the agent can correct the call.
  if(error instanceof Problem&&error.status===409)throw new ToolRefusal('native_conflict',error.message,{next:nativeAnswers.native_conflict.next})
  if(error instanceof Problem&&error.status===400)throw new ToolRefusal('invalid_arguments',error.message)
  if(error instanceof Problem)throw refusal(error.status===404?'resource_unavailable':error.status===403?'native_authority_refused':'invalid_arguments')
  if(error instanceof Error && /constraint|SQLITE_CONSTRAINT/i.test(error.message))throw refusal('native_conflict')
  throw error
 }
}
