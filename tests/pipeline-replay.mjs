import assert from 'node:assert/strict'
import {rm} from 'node:fs/promises'
import surface from '../agent-surface.json' with {type:'json'}
import {resolveArgs,subset} from '../src/modules/agent-door/conformance/protocol.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {beforeStep,afterStep} from './agent-door-journey.mjs'
import {personApi} from './agent-door-http.mjs'
import {pipelineFixture} from './agent-door-fixtures.mjs'
import {restartedWorker} from './restarted-worker.mjs'
import {code,content} from './retention-fixture.mjs'
import {rpc} from './task-fixture.mjs'
import {change,grants,name,read,update} from './pipeline-lab.mjs'

export async function pipelineReplayJourney(){
 let app=await pairedWorker({clock:Date.now,keepPersistence:true})
 const {origin,cookie,directory,trust,signed,api}=app
 try{
  const step=surface.journey.find(s=>s.tool===name)
  const context={origin,cookie,step,phase:'autonomous',request:(url,options)=>app.dispatch(new Request(url,options))}
  const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10)
  const owner=(await api('/state')).operator.id
  const pipeline=await pipelineFixture(personApi(context),owner,day(0),day(7))
  const args=change(resolveArgs(step.args,new Map(),{fixtures:{pipeline}}))
  const token=await signed(grants)
  const row=async()=>(await api('/renewals')).records.find(r=>r.id===args.renewalId)
  const before=await row()
  await beforeStep(context)
  const answer=await update(app,token,args),result=content(answer)
  const {_notice,...replayed}=content(await update(app,token,{...args,...step.inject}))
  assert.deepEqual(replayed,result)
  for(const name of Object.keys(step.inject))assert.ok(_notice.includes(name),'A replay names what it did not take')
  const link=answer.result.content.find(item=>item.type==='resource_link')
  const expected=resolveArgs(step.resource.state,new Map([[step.id,result]]),{fixtures:{pipeline}})
  assert.ok(subset(await read(app,token,link.uri),expected))
  await afterStep({...context,args,result})
  // Reverse the internal change with the current staff revision. Neither
  // replay nor restart can roll the record forward again.
  const {stage,forecast,riskReasons,ownerId}=before
  await api('/renewals/'+args.renewalId,'PUT',{revision:result.renewalRevision,stage,forecast,riskReasons,ownerId})
  const undone=await row()
  assert.notEqual(undone.revision,result.renewalRevision)
  assert.deepEqual(undone,{...before,revision:undone.revision})
  assert.deepEqual(app.outbound,[])
  await app.close()
  app=null
  await restartedWorker(directory,origin,trust,async mf=>{
   async function retry(tool,input){
    const {method,headers,token,body}=rpc(tool,input,await signed(grants))
    return (await mf.dispatchFetch(origin+'/mcp',{method,
     headers:{origin,...headers,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)})).json()
   }
   assert.deepEqual(content(await retry(name,args)),result)
   assert.equal(code(await retry(name,change(args))),'native_conflict')
   const listed=content(await retry('buoy.renewals.list',{}))
   const account=listed.accounts.find(a=>a.id===args.accountId)
   assert.notEqual(account.revision,result.accountRevision)
   const uri='buoy://renewals/'+args.renewalId
   const read=await mf.dispatchFetch(origin+'/mcp',{method:'POST',headers:{origin,
    authorization:'Bearer '+await signed(grants),'content-type':'application/json',
    'MCP-Protocol-Version':'2025-11-25','Mcp-Method':'resources/read','Mcp-Name':uri},
    body:JSON.stringify({jsonrpc:'2.0',id:2,method:'resources/read',params:{uri}})})
   const view=JSON.parse((await read.json()).result.contents[0].text)
   assert.equal(view.pipelineUpdate.accountRevision,account.revision)
   assert.equal(view.revision,undone.revision)
   assert.equal(view.forecast,before.forecast)
   assert.deepEqual(view.riskReasons,before.riskReasons)
  })
 }finally{await app?.close();await rm(directory,{recursive:true,force:true})}
}
