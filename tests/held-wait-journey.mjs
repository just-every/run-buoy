// A held request waits for the person's answer, not for the key that asked.
// The act is a customer email: it leaves once, or never.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import surface from '../agent-surface.json' with {type:'json'}
import {days,heldWaitBench,hour,minute} from './held-wait-bench.mjs'

export async function heldWaitJourney(){
 await answeredLateOrEnded()
 await endedByUnpairing()
}

async function answeredLateOrEnded(){
 const waiting=['six','day','month','late']
 const bench=await heldWaitBench([...waiting,'no','stop','key','agent','consent','forbidden','business'])
 const {app,mails,person,view,decide,hold,again,at,next,revoked}=bench
 try{
  const held={}
  for(const label of waiting){
   held[label]=await hold(label)
   assert.ok(held[label].waits>30*days-minute&&held[label].waits<=30*days,'The request waits thirty days, not five minutes')
  }
  for(const [label,elapsed] of [['six',6*minute],['day',25*hour],['month',29*days]]){
   await at(elapsed)
   assert.equal(await again(held[label]),'approval_required')
   const sent=mails.length
   assert.equal(await decide(held[label]),'executed',label)
   assert.equal(await decide(held[label]),'executed','A second yes')
   await next()
   const receipt=await again(held[label])
   assert.equal(receipt.status,'accepted')
   assert.deepEqual(await again(held[label]),receipt)
   assert.equal(mails.length,sent+1,label)
  }
  await at(31*days)
  assert.equal(await decide(held.late),'approval_expired')
  assert.equal(await again(held.late),'approval_expired')
  assert.equal((await view(held.late)).state,'expired')
  assert.equal(mails.length,3)

  // Each of these ends a waiting request at once, and undoing it revives nothing.
  const ended=async(label,end,{claims,undo=async()=>{}}={})=>{
   const request=await hold(label,claims)
   await end(request)
   const {state}=await view(request)
   await undo()
   assert.notEqual(await decide(request),'executed',label)
   assert.equal((await view(request)).state,state,label)
   assert.equal(mails.length,3,label)
   return state
  }
  const stop=async disabled=>assert.ok((await person('/api/buoy/agents/settings',{method:'PUT',body:{disabled}})).ok)
  // A signed revocation stays in every later envelope, so these two use their own identities.
  const second={sub:'second-reader',name:'Second reader',specialist:surface.specialist},consent=randomUUID()
  const revoke=(kind,id)=>{revoked[kind].push(id);return next()}
  assert.deepEqual({
   no:await ended('no',async request=>assert.equal(await decide(request,'reject'),'rejected')),
   stop:await ended('stop',()=>stop(true),{undo:()=>stop(false)}),
   key:await ended('key',request=>app.revokeKey(request.token)),
   agent:await ended('agent',()=>revoke('agents',second.sub),{claims:{act:second,consent:randomUUID()}}),
   consent:await ended('consent',()=>revoke('consents',consent),{claims:{consent}}),
  },{no:'rejected',stop:'refused',key:'refused',agent:'refused',consent:'refused'})

  // A policy that now forbids the act stops it at the yes.
  const forbidden=await hold('forbidden')
  await next({do:'blocked'})
  assert.equal(await decide(forbidden),'refused')
  assert.equal((await view(forbidden)).code,'policy_blocked')
  assert.equal(mails.length,3)

  // Business Stop is final.
  await next()
  assert.equal(await ended('business',()=>app.stopBusiness()),'refused')
 }finally{await bench.close()}
}

async function endedByUnpairing(){
 const bench=await heldWaitBench(['unpaired'])
 const {mails,stray,view,decide,hold}=bench
 try{
  const request=await hold('unpaired')
  await bench.unpair()
  const {state,code}=await view(request)
  assert.deepEqual([state,code],['refused','approval_authority_lost'])
  // Pairing the same Business again revives nothing.
  await bench.pair()
  assert.equal(await decide(request),'refused')
  assert.deepEqual([mails.length,stray],[0,[]])
 }finally{await bench.close()}
}
