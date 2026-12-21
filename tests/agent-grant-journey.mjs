import assert from 'node:assert/strict'
import {pairedWorker} from './cohort-journey.mjs'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'

export async function grantJourney(){
 const app=await pairedWorker()
 try{
  const mint=body=>app.request('/api/buoy/agent-tokens',{method:'POST',cookie:app.cookie,body:{label:'Local reader',...body}})
  const old=await (await mint({})).json()
  const days=366,rate=10001
  const response=await mint({expiresDays:days,requestsPerMinute:rate,scopes:['renewals.list'],dataClasses:['account']})
  assert.equal(response.status,201)
  const grant=await response.json()
  assert.equal(grant.expiresAt,Date.parse('2054-01-20T12:00:00Z')+days*86400000)
  const inventory=(await app.api('/agents')).agents
  assert.equal(inventory.find(a=>a.id===grant.id).requestsPerMinute,rate)
  assert.deepEqual(inventory.find(a=>a.id===old.id).scopes,['renewals.list','playbook.prepare','renewal.prepare'])
  const method='tools/call',name='buoy.account.inspect'
  const denied=await app.request('/mcp',{method:'POST',token:old.token,
   headers:{'MCP-Protocol-Version':'2025-11-25','Mcp-Method':method,'Mcp-Name':name},
   body:{jsonrpc:'2.0',id:1,method,params:{name,arguments:{accountId:'private'}}}})
  assert.equal(denied.status,403)
  assert.equal((await denied.json()).error.data.code,'insufficient_scope')
  for(const invalid of [{scopes:null},{expiresDays:0},{expiresDays:1.5},{expiresDays:100000000},{requestsPerMinute:0},
   {requestsPerMinute:Number.MAX_SAFE_INTEGER+1},{scopes:['recovery.plan']}])assert.equal((await mint(invalid)).status,400)
  const limited=await (await mint({requestsPerMinute:1,scopes:['renewals.list']})).json()
  const list=token=>app.request('/api/buoy/commands',{token})
  assert.equal((await list(limited.token)).status,200)
  assert.equal((await list(limited.token)).status,429)
  await app.api('/agent-tokens/'+grant.id,'DELETE')
  assert.equal((await list(grant.token)).status,401)
  await app.refresh({...autonomousPolicy(),rules:[{id:'external',class:'external',do:'blocked'}]})
  const unset=await app.call('buoy.sponsor.read',{accountId:'unanswered'})
  assert.equal(unset.result._meta['com.runeditrun/error'].code,'policy_unset')
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}
