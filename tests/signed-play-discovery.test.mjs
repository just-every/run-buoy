import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import surface from '../agent-surface.json' with {type:'json'}
import {validateAgentSurface} from '../src/modules/agent-door/conformance/surface.mjs'
import {resolveArgs} from '../src/modules/agent-door/conformance/protocol.mjs'
import {heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import prepare from './agent-door-fixtures.mjs'
import {beforeStep,afterStep} from './agent-door-journey.mjs'
import {lab,grants,key} from './signed-play-fixture.mjs'
import {code,content,rpc} from './retention-fixture.mjs'

test('AGENT-005 discover the declared play journey and follow the exact held steps',async()=>{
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
  for(const step of steps){
   const declared=surface.tools.find(t=>t.name===step.tool)
   const tool=tools.find(t=>t.name===step.tool)
   assert.deepEqual(tool._meta['com.runeditrun/classes'],declared.classes)
   assert.equal(tool._meta['com.runeditrun/scope'],declared.scope)
   assert.deepEqual(tool._meta['com.runeditrun/clauses'],declared.clauses)
   assert.equal(tool.annotations.openWorldHint,declared.classes.includes('external'))
   const context={...worker,step,phase:'held'}
   const args=resolveArgs(step.args,outputs,{fixtures})
   if(!declared.readOnly)args.idempotency_key=key()
   const invoke=input=>l.call(declared.scope.slice('playbook.'.length),input)
   await beforeStep(context)
   let response=await invoke(args)
   const held=step.expect.some(item=>item.class!=='standard')
   if(held){
    assert.equal(code(response),'approval_required')
    const pending=await l.approval(response)
    assert.equal(await pending.approve(),'executed')
    response=await invoke(args)
   }
   const result=content(response,held?'approval':'review')
   const actual=response.result._meta['com.runeditrun/decision'].classes.map(({class:kind,facts})=>({class:kind,facts}))
   assert.deepEqual(actual,step.expect)
   await afterStep({...context,args,result})
   if(step.inject)assert.deepEqual(content(await invoke({...args,...step.inject}),'approval'),result)
   outputs.set(step.id,result)
  }
  assert.equal(l.requests.length,1)
  assert.equal(l.requests[0].body.subject,'Adoption at Play lab')
  const audit=await (await app.request('/agents/api/audit',{cookie:app.cookie})).json()
  assert.equal(audit.differs_from_policy,0)
  for(const step of steps)assert.ok(audit.rows.some(r=>r.tool===step.tool&&r.sponsor.id===l.owner&&r.agent.id==='fixture-reader'&&r.outcome==='done'))
 }finally{await l.close()}
})
