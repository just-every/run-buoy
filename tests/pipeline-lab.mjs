import assert from 'node:assert/strict'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {code,fixture,rpc} from './retention-fixture.mjs'

export const name='buoy.renewals.update',scope='renewals.update',grants='renewals.list '+scope
export const key=()=>crypto.randomUUID()
export const hold={...autonomousPolicy(),rules:[{id:'ask',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'}]}
export const risk={stage:'Escalated',forecast:'at-risk',riskReasons:['Incident still under investigation']}
export const change=(args,extra={})=>({...args,idempotency_key:key(),...extra})
export const update=(app,token,args)=>rpc(app,token,'tools/call',{name,arguments:args})
export const read=async(app,token,uri)=>{
 const answer=await rpc(app,token,'resources/read',{uri})
 assert.equal(code(answer),undefined)
 const [row]=answer.result.contents
 assert.equal(row.uri,uri)
 assert.equal(row._meta['com.runeditrun/untrusted'],true)
 return JSON.parse(row.text)
}
export function fromResource(view,pipeline=risk){
 const {accountRevision,settingsRevision,stages}=view.pipelineUpdate
 assert.ok(stages.includes(pipeline.stage))
 return {accountId:view.accountId,accountRevision,renewalId:view.id,renewalRevision:view.revision,
  sourceVersionId:view.sourceVersionId,settingsRevision,pipeline,idempotency_key:key()}
}

export async function pipelineLab(app,{end='2054-01-25',...dates}={}){
 const {api}=app,{account,term,close}=fixture(api)
 const owner=(await api('/state')).operator.id,accountId='pipeline'
 const settings=(await api('/renewals')).settings
 await api('/renewals/settings','PUT',{...settings,stages:[...settings.stages,risk.stage]})
 await account(accountId,end,owner)
 await term(accountId,end,73000,dates)
 const row=async()=>(await api('/renewals')).records.find(r=>r.accountId===accountId&&r.renewalDate===end)
 const save=async values=>{
  const {id,revision,ownerId,stage,forecast,riskReasons}=await row()
  return api('/renewals/'+id,'PUT',{revision,ownerId,stage,forecast,riskReasons,...values})
 }
 const native=async(path,options={})=>(await app.request('/agents/api/'+path,{cookie:app.cookie,...options})).json()
 const approve=async response=>{
  assert.equal(code(response),'approval_required')
  const id=response.result._meta['com.runeditrun/error'].approval.id
  const {approval}=await native('approvals/'+id)
  assert.equal(approval.tool,name)
  assert.equal(approval.state,'pending')
  const {revision,summary_sha256}=approval
  return async()=>{
   const result=await native('approvals/'+id+'/approve',{method:'POST',body:{revision,summary_sha256}})
   return result.approval?.state??result.code
  }
 }
 return {owner,accountId,end,row,save,native,approve,account,term,close}
}
