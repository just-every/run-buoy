import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import surface from '../agent-surface.json' with {type:'json'}
import {validateAgentSurface} from '../src/modules/agent-door/conformance/surface.mjs'
import {resolveArgs} from '../src/modules/agent-door/conformance/protocol.mjs'
import {heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import prepare from './agent-door-fixtures.mjs'
import {beforeStep,afterStep} from './agent-door-journey.mjs'
import {lab,grants as runGrants,key} from './signed-play-fixture.mjs'
import {code,content,rpc} from './retention-fixture.mjs'

test('AGENT-005 discover the declared play journey and follow the exact held steps',async()=>{
 const grants=runGrants+' playbook.publish_private playbook.publish_private_waits'
 const contract=await readFile('CONTRACT.md','utf8')
 const validation=validateAgentSurface(surface,{contract})
 assert.deepEqual(validation.points.filter(p=>!p.ok),[])
 const l=await lab({initialPolicy:heldPolicy()}),{app}=l
 try{
  const tools=(await rpc(app,await app.signed(grants),'tools/list',{})).result.tools
  const discover=(await rpc(app,await app.signed(grants),'server/discover',{})).result
  assert.match(discover.instructions,/buoy\.playbook\.progress/)
  const worker={origin:app.origin,cookie:app.cookie,request:(url,options)=>app.dispatch(new Request(url,options))}
  const {values:fixtures}=await prepare(worker),outputs=new Map()
  const steps=surface.journey.filter(s=>tools.some(tool=>tool.name===s.tool))
  assert.deepEqual(new Set(steps.map(s=>s.tool)),new Set(tools.map(t=>t.name)))
  const runs=async()=>(await app.api('/playbooks?accountId='+fixtures.playAccount)).runs
  const argsFor=(step,prior,unresolved=false)=>{
   const args=resolveArgs(step.args,prior,{fixtures,unresolved})
   if(!surface.tools.find(t=>t.name===step.tool).readOnly)args.idempotency_key=key()
   return args
  }
  // The unset and Pause probes call each tool without any prior journey outputs.
  for(const [policy,options,expected] of [[null,{},'policy_unset'],[heldPolicy(),{paused:true},'agents_paused']]){
   await app.refresh(policy,options)
   for(const step of steps){
    const args=argsFor(step,new Map(),true)
    const refused=await rpc(app,await app.signed(grants),'tools/call',{name:step.tool,arguments:args})
    assert.equal(code(refused),expected,step.id)
   }
   assert.deepEqual(await runs(),[])
   assert.deepEqual(app.outbound,[])
  }
  await app.refresh(heldPolicy())
  for(const step of steps){
   const declared=surface.tools.find(t=>t.name===step.tool)
   const tool=tools.find(t=>t.name===step.tool)
   assert.deepEqual(tool._meta['com.runeditrun/classes'],declared.classes)
   assert.equal(tool._meta['com.runeditrun/scope'],declared.scope)
   assert.deepEqual(tool._meta['com.runeditrun/clauses'],declared.clauses)
   assert.equal(tool.annotations.openWorldHint,declared.classes.includes('external'))
   const context={...worker,step,phase:'held'}
   const args=argsFor(step,outputs)
   const invoke=input=>l.call(declared.scope.slice('playbook.'.length),input,grants)
   await beforeStep(context)
   const held=step.expect.some(item=>item.class!=='standard')
   const prior=held?await runs():null
   const requests=l.requests.length
   let response=await invoke(args)
   if(held){
    assert.equal(code(response),'approval_required')
    assert.deepEqual(await runs(),prior,'Pending approval must leave the native run unchanged')
    assert.equal(l.requests.length,requests,'Pending approval must not reach the receiver')
    const pending=await l.approval(response)
    assert.equal(await pending.approve(),'executed')
    response=await invoke(args)
   }
   const result=content(response,held?'approval':'review')
   const actual=response.result._meta['com.runeditrun/decision'].classes.map(({class:kind,facts})=>({class:kind,facts}))
   assert.deepEqual(actual,step.expect)
   await afterStep({...context,args,result})
   if(step.inject){
    const {_notice,...replayed}=content(await invoke({...args,...step.inject}),'approval')
    assert.deepEqual(replayed,result)
    for(const name of Object.keys(step.inject))assert.ok(_notice.includes(name),'A replay names what it did not take')
   }
   outputs.set(step.id,result)
  }
  assert.equal(l.requests.length,1)
  assert.equal(l.requests[0].body.subject,'Adoption at Play lab')
  const stopped=content(await l.call('progress',{accountId:fixtures.playAccount,runId:l.requests[0].body.runId}),'review')
  assert.equal(stopped.status,'exited')
  assert.equal(stopped.next,null)
  assert.equal(stopped.stop,null)
  assert.deepEqual(app.outbound,[l.url])
  const audit=await (await app.request('/agents/api/audit',{cookie:app.cookie})).json()
  assert.equal(audit.differs_from_policy,0)
  for(const step of steps)assert.ok(audit.rows.some(r=>r.tool===step.tool&&r.sponsor.id===l.owner&&r.agent.id==='fixture-reader'&&r.outcome==='done'))
 }finally{await l.close()}
})
