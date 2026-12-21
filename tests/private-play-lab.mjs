import assert from 'node:assert/strict'
import {content} from './retention-fixture.mjs'
import {grants,key,task} from './signed-play-fixture.mjs'

export const publish='publish_private'
export const scopes=grants.replace('playbook.send','playbook.'+publish)
export const write=args=>({...args,idempotency_key:key()})
export const replace=({playbookId,versionId})=>({playbookId,versionId})

// Use a native account and segment without publishing any play as a person.
export async function privatePlay(l,accountId,owner=l.owner,call=(verb,args)=>l.call(verb,args,scopes)){
 const {api}=l
 const ok=async(verb,args)=>content(await call(verb,args))
 const list=()=>ok('list',{accountId})
 await api('/accounts','POST',{id:accountId,name:'Lab '+accountId,renewalDate:'2027-04-01',
  noticeDays:7,renewalEvidence:'Synthetic observation',billing:null,support:null})
 await api('/accounts/'+accountId+'/owner','PUT',{ownerId:owner})
 const segment=await api('/segments','POST',{name:'Manual '+accountId,mode:'static',accountIds:[accountId],
  rules:{match:'all',conditions:[]},tier:null,stage:null,playbook:null})
 const {revision}= (await api('/segments')).segments.find(s=>s.id===segment.id)
 const agentAudience={segmentId:segment.id,segmentRevision:revision}
 const config={name:'Internal review',enabled:true,agentAudience,steps:[task,{...task,id:'notes',title:'Check notes'}]}
 const input=async(extra={},prior)=>write({accountId,accountRevision:(await list()).accountRevision,
  config:{...config,...extra},...(prior?{replace:replace(prior)}:{})})
 const enroll=async book=>{
  const choice=(await list()).plays.find(p=>p.enroll.versionId===book.versionId)
  assert.ok(choice)
  const args=write(choice.enroll),result=await ok('enroll',args)
  const progress=()=>ok('progress',{accountId,runId:result.runId})
  const next=async()=>write((await progress()).next.args)
  return {args,result,progress,next}
 }
 return {accountId,agentAudience,config,ok,call,list,input,enroll}
}
