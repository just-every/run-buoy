import assert from 'node:assert/strict'

export const window={from:'2053-12-01',to:'2054-01-01'}
export const name='buoy.renewals.retention',scope='renewals.retention'
export const code=answer=>answer.error?.data?.code??answer.result?._meta?.['com.runeditrun/error']?.code
export function content(answer,disposition='autonomous'){
 assert.equal(code(answer),undefined)
 const {result}=answer
 assert.equal(result.isError,false)
 assert.equal(result._meta['com.runeditrun/untrusted'],true)
 assert.equal(result._meta['com.runeditrun/decision'].disposition,disposition)
 assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent)
 return result.structuredContent
}
export async function rpc(app,token,method,params){
 const target=params.name??params.uri
 const response=await app.request('/mcp',{method:'POST',token,headers:{
  'MCP-Protocol-Version':'2025-11-25','Mcp-Method':method,...(target?{'Mcp-Name':target}:{}),
 },body:{jsonrpc:'2.0',id:1,method,params}})
 return response.json()
}
export const report=(app,token,args=window,requestState)=>rpc(app,token,'tools/call',{name,arguments:args,requestState})

export async function managerBook(app){
 const {api}=app
 const staff=['manager','rep'].map(id=>({id,email:id+'@example.test',role:'member',name:'Lab '+id,invite:1}))
 await app.setTeam(staff)
 const ids=[],sessions=[]
 for(const {email} of staff){
  sessions.push(await app.signIn(email))
  const response=await app.request('/api/buoy/state',{cookie:sessions.at(-1)})
  assert.equal(response.status,200)
  ids.push((await response.json()).operator.id)
 }
 const [manager,rep]=ids
 const assign=async(roleId='cs-manager',commercial='full',scope={kind:'all'})=>api('/roles/assignments','PUT',{
  revision:(await api('/roles')).revision,personId:manager,roleId,scope,commercial,
 })
 await assign()
 await api('/people/'+rep+'/manager','PUT',{managerId:manager})
 const signed=(grant=scope)=>app.signed(grant,staff[0].id,{email:staff[0].email,act:{sub:'manager-agent',name:'Book reader'}})
 return {assign,signed,manager,rep,session:sessions[0]}
}

export function fixture(api){
 const account=async(id,renewalDate,ownerId,billing=null)=>{
  await api('/accounts','POST',{id,name:'Lab '+id,renewalDate,noticeDays:7,renewalEvidence:'Private terms',billing,support:null})
  if(ownerId)await api('/accounts/'+id+'/owner','PUT',{ownerId})
 }
 const term=async(id,contractEnd,amountMinor,{currency='USD',start='2053-01-01',confirmedOn=start,frequency='annual'}={})=>{
  const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
  return api('/accounts/'+id+'/contract','POST',{revision,contract:{
   currency,contractStart:start,contractEnd,source:{confirmedOn,reference:'Private order'},
   lines:[{product:'Workspace',quantity:2,amountMinor,frequency,entitlements:'Private entitlements'}],
  }})
 }
 const close=async(accountId,end,outcome,resultArrMinor)=>{
  const renewal=(await api('/renewals')).records.find(r=>r.accountId===accountId&&r.renewalDate===end)
  const payload={renewalId:renewal.id,outcome,resultArrMinor,reason:'customer-confirmed',evidence:'Private evidence'}
  const {id}=await api('/proposals','POST',{accountId,kind:'renewal',payload})
  const approve=()=>api('/proposals/'+id+'/approve','POST',{})
  assert.deepEqual(await approve(),await approve())
  return renewal
 }
 return {account,term,close}
}

export async function mixedBook(api,rep){
 const {account,term,close}=fixture(api)
 await account('repeat-term',window.from,rep)
 await term('repeat-term',window.from,100,{frequency:'monthly'})
 await close('repeat-term',window.from,'renewed',1200)
 await term('repeat-term','2053-12-31',400,{start:'2053-12-02'})
 await close('repeat-term','2053-12-31','churned',0)
 await account('grow','2053-12-10',rep)
 const prior=await term('grow','2053-12-10',1600)
 const revised=await term('grow','2053-12-10',2000,{confirmedOn:'2053-12-02'})
 const growth=await close('grow','2053-12-10','renewed-with-expansion',2600)
 for(const [id,day,amount,outcome,after] of [
  ['less','2053-12-11',1500,'renewed-with-contraction',900],
  ['open','2053-12-12',500],
  ['wait','2053-12-13',700,'deferred',700],
  ['euro','2053-12-16',800,'renewed-with-expansion',900],
  ['right',window.to,1900,'renewed',1900],
  ['outside','2053-12-20',887766,'renewed',887766],
 ]){
  await account(id,day,id==='outside'?null:rep)
  await term(id,day,amount,id==='euro'?{currency:'EUR',confirmedOn:'2053-12-14'}:{})
  if(outcome)await close(id,day,outcome,after)
 }
 await account('date-only','2053-12-14',rep,{observedAt:'2053-12-01',currency:'USD',reference:'Private invoice',
  totalMinor:999999,allocatedMinor:999999,creditsMinor:0,dueDate:'2053-12-05'})
 const legacy=await api('/proposals','POST',{accountId:'date-only',kind:'renewal',payload:{outcome:'renewed',reason:'confirmed',evidence:'Private note'}})
 await api('/proposals/'+legacy.id+'/approve','POST',{})
 return {prior,revised,growth}
}
