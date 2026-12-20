import assert from 'node:assert/strict'
import {account,content,dueDate,key,rpc} from './task-fixture.mjs'

export const prepare='buoy.experiment.prepare',enroll='buoy.experiment.enroll',complete='buoy.experiment.complete'
export const day=offset=>new Date(Date.parse(dueDate)+offset*86400000).toISOString().slice(0,10)
export const enrollment=({id,revision})=>({id,revision,idempotency_key:key()})
export const agenda=(draft,{id:taskId,accountId,accountRevision})=>({
 ...enrollment(draft),taskId,accountId,accountRevision,
 outcome:'Private agenda prepared. Review the urgent incident and identify a support owner.',
 evidence:'Internal agenda for '+accountId+' based on '+draft.assignments.find(a=>a.accountId===accountId).baseline.arrReference,
})
export const asAgent=async(app,name,args,claims,sub)=>{
 const token=await app.signed(name.slice(5),sub,claims)
 return (await app.request('/mcp',rpc(name,args,token))).json()
}

export async function lab(app,ownerId){
 const {api,call}=app
 const owner=(await api('/state')).operator.id
 const ids=['lab-a','lab-b','lab-c','lab-d']
 const assign=(id,ownerId)=>api('/accounts/'+id+'/owner','PUT',{ownerId})
 const contract=async(id,revision,reference='Synthetic term '+id)=>{
  const currency=ids.indexOf(id)<2?'USD':'JPY'
  return api('/accounts/'+id+'/contract','POST',{revision,contract:{
   currency,contractStart:day(-90),contractEnd:day(60),
   lines:[{product:'Internal lab',quantity:1,amountMinor:120000,frequency:'annual',entitlements:'Service unchanged'}],
   source:{reference,confirmedOn:dueDate}}})
 }
 await api('/fields','POST',{key:'since',label:'Customer since',type:'date'})
 for(const id of ids){
  const {revision}=await api('/accounts','POST',{...account(id),renewalDate:day(60)})
  await contract(id,revision)
  const current=(await api('/fields')).accounts.find(a=>a.id===id)
  await api('/accounts/'+id+'/fields','PUT',{revision:current.revision,values:{since:day(-300)},source:'Reviewed order '+id})
  await assign(id,ownerId??owner)
 }
 const segment={name:'Lab cohort',mode:'static',rules:{match:'all',conditions:[]},accountIds:ids,tier:null,stage:null,playbook:null}
 const {id:segmentId}=await api('/segments','POST',segment)
 const input=()=>({name:'Private review',segmentId,tenureField:'custom.since',pairs:2,windowDays:30,
  successMetric:'healthy',intervention:'additional-check-in',operationKey:key(),idempotency_key:key()})
 const draft=async()=>content(await call(prepare,input()))
 return {ids,owner,segment,segmentId,assign,contract,input,draft}
}

export async function ownerDecision(app,response,name){
 const id=response.result._meta['com.runeditrun/error'].approval.id
 const request=(path,options)=>app.request('/agents/api/'+path,{cookie:app.cookie,...options})
 const approvals=await (await request('approvals')).json()
 const saved=approvals.approvals.find(a=>a.id===id)
 assert.equal(saved.tool,name)
 return async()=>{
  const result=await request('approvals/'+id+'/approve',{method:'POST',body:{revision:saved.revision,summary_sha256:saved.summary_sha256}})
  return (await result.json()).approval.state
 }
}
