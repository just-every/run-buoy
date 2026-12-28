import assert from 'node:assert/strict'
import {startWorker} from './worker.mjs'
import {accessToken,autonomousPolicy,policyEnvelope,signJws} from '../src/modules/agent-door/conformance/crypto.mjs'
import surface from '../agent-surface.json' with {type:'json'}
import {BuoyUsage} from '../sdk/usage.mjs'

const asOf='2054-01-20T12:00:00.000Z',clock=Date.parse(asOf)
const renewals='buoy.renewals.list',workspace='buoy.workspace.snapshot'

// Use the shipped Business conformance signer against the emitted Worker.
// Ordinary local agent grants have no workspace.snapshot scope.
export async function pairedWorker({mailSink=false,bindings=()=>({}),initialPolicy=autonomousPolicy(),...options}={}){
 const time=()=>options.clock?.()??clock
 const {publicKey,privateKey}=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
 const keys={test:await crypto.subtle.exportKey('jwk',publicKey)},issuer='https://business.example.test',installationId='test-cohorts'
 const trust=origin=>({
  RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify(keys),RER_OWNER_CLAIM_ISSUER:issuer,RER_OWNER_CLAIM_INSTALLATION_ID:installationId,RER_OWNER_CLAIM_APP_ORIGIN:origin,
  RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer,audience:origin,subject:installationId,keys}),
 })
 const app=await startWorker({clock,...options,bindings:origin=>({...bindings(origin),...trust(origin),...(mailSink?{}:{MAIL_PROVIDER:'none'})})})
 try{
  const {origin}=app,person={email:'owner@example.test',sub:'fixture-owner'},business='test-business'
  const context={now:time(),origin,person,business,surface,signer:{issuer,installationId,kid:'test',privateKey},agentId:'fixture-reader',consent:crypto.randomUUID(),seq:0,revision:0}
  const iat=Math.floor(time()/1000)
  const settingsDocument={
   v:1,iss:issuer,aud:origin,sub:installationId,business,email:person.email,owner_id:person.sub,
   jti:crypto.randomUUID(),iat,exp:iat+300,rev:1,values:{},logo:null,team:null,
  }
  const applySettings=async document=>{
   const settings=await signJws(privateKey,'test','rer-business-settings+jwt',document)
   assert.equal((await app.request('/api/rer/business-settings',{method:'POST',body:{settings}})).status,200)
  }
  await applySettings(settingsDocument)
  let revision=settingsDocument.rev
  const settings=fields=>{
   const iat=Math.floor(time()/1000)
   return applySettings({...settingsDocument,rev:++revision,jti:crypto.randomUUID(),iat,exp:iat+300,...fields})
  }
  const stopBusiness=()=>settings({detached:true})
  const setTeam=team=>settings({team})
  const refresh=async(document=autonomousPolicy(),options={},restarted)=>{
   context.now=time()
   const {policy}=await policyEnvelope(context,document,{seq:++context.seq,revision:++context.revision,...options})
   const path='/api/rer/agent-policy'
   const response=restarted?await restarted.dispatchFetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({policy})})
    :await app.request(path,{method:'POST',body:{policy}})
   assert.equal(response.status,200)
  }
  // A lab clock before D1's wall clock cannot adopt a signed head; such a journey adopts one after it returns.
  if(initialPolicy)await refresh(initialPolicy)
  const call=async(name,args,scope=name.slice(5))=>{
   const method='tools/call',token=await accessToken(context,{scope})
   const response=await app.request('/mcp',{method:'POST',token,headers:{'MCP-Protocol-Version':'2025-11-25','Mcp-Method':method,'Mcp-Name':name},body:{jsonrpc:'2.0',id:1,method,params:{name,arguments:args}}})
   return response.json()
  }
  const api=async(path,method='GET',body)=>{
   const response=await app.request('/api/buoy'+path,{cookie:app.cookie,method,body})
   assert.ok(response.ok,method+' '+path+' returned '+response.status)
   return response.json()
  }
  const read=async(name,cohort)=>{
   const {result}=await call(name,{cohort})
   assert.equal(result?.isError,false,result?._meta?.['com.runeditrun/error']?.code)
   assert.deepEqual(Object.keys(result.structuredContent),['cohort'])
   assert.equal(result.content.length,1)
   const summary=result.structuredContent.cohort
   for(const [field,value] of Object.entries({...cohort,asOf,timezone:'UTC'}))assert.equal(summary[field],value,field)
   assert.ok(summary.definition&&summary.source&&summary.reason)
   return summary
  }
  // Business ends one key early by signing its identifier.
  const revokeKey=async token=>{
   const {business:company,jti,exp}=JSON.parse(Buffer.from(token.split('.')[1],'base64url')),now=Math.floor(time()/1000)
   const revocation=await signJws(privateKey,'test','rer-agent-access-revocation+jwt',
    {iss:issuer,aud:origin,installation_id:installationId,business:company,token_id:jti,token_exp:exp,iat:now,exp:now+200})
   assert.equal((await app.request('/api/rer/agent-access/revoke',{method:'POST',body:{revocation}})).status,200)
  }
  // The Business reads what waits for its owner, to show it on their Today.
  const pull=async(name,claims)=>{
   const iat=Math.floor(time()/1000),token=await signJws(privateKey,'test','rer-'+name+'+jwt',
    {v:1,iss:issuer,aud:origin,sub:installationId,business,owner:person.sub,...claims,jti:crypto.randomUUID(),iat,exp:iat+60})
   const response=await app.request('/api/rer/'+name,{method:'POST',body:{pull:token},
    headers:{'Rer-Native-Approval-Owner-Authority':'v1','Rer-Native-Approval-Policy-Change':'v1','Rer-Business-Today':'v1'}})
   return {status:response.status,...await response.json()}
  }
  return {...app,api,call,read,refresh,stopBusiness,setTeam,revokeKey,pull,consent:context.consent,trust:trust(origin),signed:(scope,sub=person.sub,claims={})=>accessToken({...context,now:time()},{scope,sub,...claims})}
 }catch(error){await app.close();throw error}
}

const errorCode=answer=>answer.error?.data?.code??answer.result?._meta?.['com.runeditrun/error']?.code
function totals(summary,coverage,numerator,denominator){
 assert.equal(summary.coverage,coverage,summary.reason)
 assert.deepEqual([summary.numerator,summary.denominator],[numerator,denominator])
}
const window={from:'2054-01-01',to:'2054-01-10'}
export async function termCohortJourney(){
 const app=await pairedWorker(),{api,read,call}=app
 try{
  const due={metric:'renewals',...window},churn={metric:'churn',...window}
  for(const cohort of [due,churn])totals(await read(renewals,cohort),'no_source',null,null)
  assert.equal(errorCode(await call(renewals,{cohort:{...due,from:due.to}})),'invalid_arguments')
  const saveTerm=async(id,contractStart,contractEnd)=>{
   const {revision}=(await api('/state')).accounts.find(row=>row.id===id)
   const contract={currency:'USD',contractStart,contractEnd,lines:[{product:'Seats',quantity:1,amountMinor:1000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed term',confirmedOn:contractStart}}
   await api('/accounts/'+id+'/contract','POST',{revision,contract})
  }
  const add=async(id,end,outcome,start='2053-01-01')=>{
   await api('/accounts','POST',{id,name:'Fixture '+id,renewalDate:end,noticeDays:7,renewalEvidence:'Confirmed term',billing:null,support:null})
   await saveTerm(id,start,end)
   if(id==='repeat')await saveTerm(id,start,end)
   const renewal=(await api('/renewals')).records.find(row=>row.accountId===id)
   if(!outcome)return
   const resultArrMinor=outcome==='churned'?0:outcome==='renewed-with-expansion'?1200:outcome==='renewed-with-contraction'?800:1000
   const proposal=await api('/proposals','POST',{accountId:id,kind:'renewal',payload:{renewalId:renewal.id,outcome,resultArrMinor,reason:'customer-confirmed',evidence:'Signed customer outcome evidence'}})
   await api('/proposals/'+proposal.id+'/approve','POST',{})
   await api('/proposals/'+proposal.id+'/approve','POST',{})
  }
  // Inclusive end on Dec 31 loses the account at the left boundary.
  await add('lost','2053-12-31','churned')
  totals(await read(renewals,due),'complete',0,0)
  totals(await read(renewals,churn),'complete',1,1)
  await add('repeat','2054-01-01','renewed')
  await add('more','2054-01-02','renewed-with-expansion')
  await add('less','2054-01-03','renewed-with-contraction')
  await add('right','2054-01-09','churned')
  await add('outside','2054-01-10','renewed')
  totals(await read(renewals,due),'complete',3,4)
  totals(await read(renewals,churn),'complete',1,6)
  totals(await read(renewals,{...due,from:'2054-01-09'}),'complete',0,1)
  totals(await read(renewals,{...churn,from:'2054-01-02'}),'complete',0,5)
  await add('pending','2054-01-04')
  await add('deferred','2054-01-05','deferred')
  await add('new','2054-01-06','churned','2054-01-02')
  await add('scheduled','2054-01-25','churned')
  const summary=await read(renewals,due)
  totals(summary,'partial',3,7)
  assert.equal(summary.forecasts,1)
  assert.equal(summary.unknown,1)
  totals(await read(renewals,churn),'partial',1,9)
  totals(await read(renewals,{...churn,to:'2054-02-01'}),'partial',2,9)
  const denied=await call(renewals,{cohort:due},'workspace.snapshot')
  assert.equal(errorCode(denied),'insufficient_scope')
  assert.doesNotMatch(JSON.stringify(denied),/numerator|denominator|forecasts/)
  for(const dataClass of ['support','account']){
   const local=await api('/agent-tokens','POST',{label:'Narrow '+dataClass+' reader',scopes:['renewals.list'],dataClasses:[dataClass]})
   const command=cohort=>app.request('/api/buoy/commands',{method:'POST',token:local.token,body:{command:'renewals.list',input:{cohort}}})
   const response=await command(dataClass==='account'?churn:due)
   assert.equal(response.status,403)
   const refusal=await response.json()
   assert.equal(refusal.code,'native_authority_refused')
   assert.doesNotMatch(JSON.stringify(refusal),/numerator|denominator|forecasts/)
   const notices=await command({metric:'notice_days',...window})
   assert.equal(notices.status,403)
   assert.doesNotMatch(await notices.text(),/noticeMail|mailConfigured|goesTo/)
   if(dataClass==='account')assert.deepEqual((await (await command(due)).json()).cohort,summary)
  }
  assert.deepEqual(await read(renewals,due),summary)
  // An adjacent positive term prevents a logo loss even with a closed churn decision.
  await saveTerm('lost','2054-01-01','2054-03-31')
  totals(await read(renewals,churn),'partial',0,9)
  const ordinary=await call(renewals,{})
  assert.equal(ordinary.result.structuredContent.accounts.length,10)
  assert.equal(ordinary.result.structuredContent.cohort,undefined)
  assert.equal(app.outbound.length,0)
 }finally{await app.close()}
}

export async function memberCohortJourney(){
 const app=await pairedWorker(),{api,call,read}=app
 try{
  const source=await api('/usage/sources','POST',{kind:'native',name:'Synthetic product',reference:'Reviewed event log'})
  const sourceId=source.id,event='Report published',signupEvent='Registration completed'
  const retained={metric:'retained',...window,sourceId,event,returnFrom:window.to,returnTo:'2054-01-15'}
  const day7={metric:'day7',from:window.from,to:'2054-01-14',sourceId,event,signupEvent}
  for(const cohort of [retained,day7]){
   totals(await read(workspace,cohort),'no_source',null,null)
   const denied=await call(workspace,{cohort},'renewals.list')
   assert.equal(errorCode(denied),'insufficient_scope')
   assert.doesNotMatch(JSON.stringify(denied),/numerator|denominator|immature/)
  }
  for(const cohort of [{...retained,returnFrom:'2054-01-09'},{...retained,returnTo:undefined},{...day7,signupEvent:event},{...day7,to:'2054-02-30'}])
   assert.equal(errorCode(await call(workspace,{cohort})),'invalid_arguments')
  const accountId='cohort-fixture'
  await api('/accounts','POST',{id:accountId,name:'Fixture',renewalDate:'2054-01-31',noticeDays:7,renewalEvidence:'Signed term',billing:null,support:null})
  for(const userId of ['repeat','edge','young','prior','last']){
   const person=await api('/customer-people','POST',{kind:'user',name:'Fixture '+userId,accountIds:[accountId],source:'Reviewed customer directory'})
   const mapping={sourceId,userId,groupId:null,accountId,personId:person.id}
   const {fingerprint}=await api('/usage/mappings/preview','POST',mapping)
   await api('/usage/mappings','POST',{...mapping,fingerprint})
  }
  const issued=await api('/usage/sources/'+sourceId+'/credentials','POST',{label:'Fixture producer',scope:['event']})
  const sdk=new BuoyUsage({origin:app.origin,sourceId,credential:issued.secret,fetch:(url,options)=>app.dispatch(new Request(url,options))})
  const events=[]
  function record(userId,time,name=event){
   events.push({type:'event',messageId:'message-'+events.length,userId,event:name,timestamp:'2054-01-'+time+'Z'})
  }
  record('repeat','01T23:59:59',signupEvent)
  record('repeat','02T00:00:00',signupEvent)
  record('edge','01T00:00:00',signupEvent)
  record('last','12T00:00:00',signupEvent)
  record('young','13T00:00:00',signupEvent)
  record('prior','14T00:00:00',signupEvent)
  record('unmapped','01T00:00:00',signupEvent)
  await sdk.batch(events)
  totals(await read(workspace,day7),'no_source',null,3)
  record('repeat','01T00:00:00')
  record('repeat','08T00:00:00')
  record('repeat','08T23:59:59')
  record('repeat','10T00:00:00')
  record('repeat','10T01:00:00')
  record('edge','07T23:59:59')
  record('edge','09T00:00:00')
  record('edge','15T00:00:00')
  record('last','19T23:59:59')
  record('young','20T00:00:00')
  record('prior','10T00:00:00')
  record('unmapped','08T00:00:00')
  record('unmapped','12T00:00:00')
  assert.equal((await sdk.batch(events)).duplicates,7)
  assert.equal((await sdk.batch(events)).duplicates,events.length)
  totals(await read(workspace,{...retained,returnFrom:'2054-01-16',returnTo:'2054-01-18'}),'partial',null,2)
  totals(await read(workspace,{...day7,sourceId:'unconnected'}),'no_source',null,null)
  // A second notice inside a narrower window cannot move first signup.
  totals(await read(workspace,{...day7,from:'2054-01-02'}),'partial',1,1)
  const retainedResult=await read(workspace,retained)
  totals(retainedResult,'partial',1,2)
  const returned=await read(workspace,day7)
  totals(returned,'partial',2,3)
  assert.equal(returned.immature,1,'Today is day +7 for the last signup, so it cannot count yet')
  assert.match(returned.definition,/UTC calendar day \+7/)
  assert.doesNotMatch(JSON.stringify([retainedResult,returned]),/cohort-fixture|message-|unmapped/)
  assert.deepEqual(await read(workspace,day7),returned)
  const ordinary=await call(workspace,{})
  assert.deepEqual(Object.keys(ordinary.result.structuredContent).sort(),['accounts','experiments','proposals'])
  // Make the real source temporarily unavailable in this disposable D1 only.
  await app.db.prepare('ALTER TABLE buoy_usage_events RENAME TO unavailable_events').run()
  try{
   totals(await read(workspace,retained),'read_failure',null,null)
  }finally{await app.db.prepare('ALTER TABLE unavailable_events RENAME TO buoy_usage_events').run()}
  assert.deepEqual(await read(workspace,retained),retainedResult)
  assert.equal(app.outbound.length,0)
 }finally{await app.close()}
}
