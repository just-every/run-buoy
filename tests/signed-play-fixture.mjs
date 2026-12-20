import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {pairedWorker} from './cohort-journey.mjs'
import {publishPlay} from './signed-play-publication.mjs'
export {publishPlay,draft,task,branch,wait} from './signed-play-publication.mjs'
import {rpc,content,code} from './retention-fixture.mjs'

export const key=()=>randomUUID()
export const verbs=['list','enroll','progress','advance','send','stop']
export const grants=verbs.map(v=>'playbook.'+v).join(' ')
export async function lab({legacyOnly=false,...options}={}){
 const requests=[],url='https://outreach.example.test/play',secret=randomUUID(),renewalSecret=randomUUID()
 let respond=(_body,res)=>res.writeHead(202).end()
 const sink=createServer(async(req,res)=>{
  const body=await new Response(req).json()
  if(req.headers.authorization!=='Bearer '+(body.renewalId?renewalSecret:secret)||req.headers['idempotency-key']!==body.deliveryId)return res.writeHead(403).end()
  requests.push({body,reply:req.headers['buoy-reply-key']})
  respond(body,res)
 })
 sink.listen(0,'127.0.0.1')
 await once(sink,'listening')
 let app,clock=Date.now()
 const bindings={BUOY_OUTREACH_URL:url,BUOY_OUTREACH_SECRET:renewalSecret,
  ...(!legacyOnly?{BUOY_PLAY_OUTREACH_URL:url,BUOY_PLAY_OUTREACH_SECRET:secret}:{})}
 const close=async()=>{try{await app?.close()}finally{sink.closeAllConnections();await new Promise(resolve=>sink.close(resolve))}}
 try{
  app=await pairedWorker({clock:()=>clock,...options,bindings:()=>bindings,
   webhookReceiver:{url,localUrl:'http://127.0.0.1:'+sink.address().port}})
  const {api,signed}=app,owner=(await api('/state')).operator.id
  const call=async(verb,args,scope=grants,claims={})=>rpc(app,await signed(scope,undefined,claims),'tools/call',{name:'buoy.playbook.'+verb,arguments:args})
  const ok=async(verb,args)=>content(await call(verb,args))
  const setup=async(accountId,steps)=>{
   await api('/accounts','POST',{id:accountId,name:'Lab '+accountId,renewalDate:new Date(clock+30*86400000).toISOString().slice(0,10),
    noticeDays:7,renewalEvidence:'Synthetic observation',billing:null,support:null})
   await api('/accounts/'+accountId+'/owner','PUT',{ownerId:owner})
   const config=await publishPlay(api,owner,accountId,steps)
   const list=()=>ok('list',{accountId})
   const enroll=async()=>{
    const view=await list()
    const play=view.plays.find(p=>p.enroll.playbookId===config.book.id)
    assert.ok(play,'Eligible published play is discoverable')
    const input={...play.enroll,idempotency_key:key()}
    const result=await ok('enroll',input),runId=result.runId
    const progress=()=>ok('progress',{accountId,runId})
    const next=async()=>({...((await progress()).next?.args),idempotency_key:key()})
    const native=async()=>(await api('/playbooks?accountId='+accountId)).runs.find(r=>r.id===runId)
    const stop=async()=>api('/playbook-runs/'+runId+'/action','POST',{action:'stop',revision:(await native()).revision})
    return {input,result,runId,progress,next,native,stop}
   }
   return {...config,list,enroll}
  }
  const reply=(i,response,deliveryId=requests[i].body.deliveryId)=>app.request('/api/buoy/outreach/reply',
   {method:'POST',token:requests[i].reply,body:{deliveryId,response}})
  const approval=async pending=>{
   assert.equal(code(pending),'approval_required')
   const id=pending.result._meta['com.runeditrun/error'].approval.id,path='/agents/api/approvals/'+id
   const {approval}=await (await app.request(path,{cookie:app.cookie})).json()
   const {revision,summary_sha256}=approval
   const approve=()=>app.request(path+'/approve',{method:'POST',cookie:app.cookie,body:{revision,summary_sha256}})
   return {approval,approve:async()=>{const result=await (await approve()).json();return result.approval?.state??result.code}}
  }
  return {app,api,owner,setup,call,ok,requests,reply,approval,close,bindings,url,
   tick:ms=>{clock+=ms;return clock},respond:fn=>{respond=fn}}
 }catch(error){await close();throw error}
}
