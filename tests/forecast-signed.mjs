import assert from 'node:assert/strict'
import surface from '../agent-surface.json' with {type:'json'}
import {resolveArgs} from '../src/modules/agent-door/conformance/protocol.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {afterStep,beforeStep} from './agent-door-journey.mjs'
import {content,fixture,managerBook,rpc} from './retention-fixture.mjs'
import {fromResource,grants,hold,pipelineLab,read,update} from './pipeline-lab.mjs'
import {compare,forecast,holdForecast,january,name,refused,scope,staff,unconfirmed} from './forecast-lab.mjs'

const noneSetAside={notOfferedCount:0,notOfferedUsdMinor:0,endedCount:0,endedUsdMinor:0,inQuestionCount:0,inQuestionUsdMinor:0}
const inUsd=fields=>[{currency:'USD',count:1,confirmed:unconfirmed,worstMinor:0,atRiskMinor:0,actualCount:0,actualMinor:null,signedTermCount:0,signedTermMinor:null,inQuestionCount:0,inQuestionMinor:0,notOfferedMinor:0,endedMinor:0,...fields}]
export async function signedForecastJourney(){
 let time=Date.parse('2054-01-31T23:59:58Z')
 const app=await pairedWorker({clock:()=>time}),{api,signed,origin,cookie}=app
 try{
  const {owner,row,account,term,close,accountId,end}=await pipelineLab(app,{end:'2054-01-31',start:'2053-02-02'})
  await account('next','2054-02-01',owner)
  await term('next','2054-02-01',27000,{start:'2053-08-02'})
  const token=await signed(scope),writer=await signed(grants)
  const step=surface.journey.find(step=>step.tool===name)
  const args=resolveArgs(step.args,new Map(),{fixtures:{forecast:{start:january.start}}})
  const context={step,origin,cookie,phase:'autonomous',request:(url,options)=>app.dispatch(new Request(url,options))}
  const quarter={...january,period:'quarter'}
  const before=await compare(app,token)
  assert.deepEqual(before.summary,{count:1,currencies:inUsd({expectedMinor:73000}),expectedUsdMinor:73000,worstUsdMinor:0,atRiskUsdMinor:0,actualCount:0,actualUsdMinor:null,signedTermCount:0,signedTermUsdMinor:null,notJudgedCount:1,...noneSetAside,gaps:[]})
  const half=(await compare(app,token,{...january,start:'2054-02-01'})).summary
  assert.deepEqual([half.expectedUsdMinor,half.signedTermUsdMinor],[27000,13500],'Six signed months are worth half the yearly rate')
  const partly=(await compare(app,token,quarter)).summary
  assert.deepEqual([partly.count,partly.signedTermCount,partly.signedTermUsdMinor],[2,1,null],'A total never leaves a term out silently')
  assert.equal(before.comparison,'open')
  assert.equal(before.retained,null)
  assert.equal((await compare(app,token,quarter)).summary.expectedUsdMinor,100000)
  assert.deepEqual((await staff(app)).snapshots,[])
  const snapshot=await api('/renewals/forecast/snapshots','POST',{})
  assert.equal(snapshot.created,true)
  const original=(await staff(app)).baseline
  const uri='buoy://renewals/'+(await row()).id
  const change=fromResource(await read(app,writer,uri))
  const receipt=content(await update(app,writer,change))
  assert.deepEqual(content(await update(app,writer,change)),receipt)
  await beforeStep(context)
  const moved=await compare(app,token,args)
  assert.deepEqual(moved,{...before,summary:{...before.summary,currencies:inUsd({expectedMinor:73000,atRiskMinor:73000}),atRiskUsdMinor:73000,notJudgedCount:0}})
  await afterStep({...context,args,result:moved})
  const extra={...step.inject,on:'2099-01-01',accountId:'next',outcome:'renewed'}
  const {_notice,...noticed}=content(await forecast(app,token,{...args,...extra}))
  assert.deepEqual(noticed,moved)
  for(const name of Object.keys(extra))assert.ok(_notice.includes(name),'A read names what it did not take')
  const broad=await signed(scope+' '+grants+' renewals.retention')
  assert.deepEqual(await compare(app,broad),moved)
  const history=async()=>(await api('/renewals')).fields.history.filter(r=>r.key==='pipeline')
  assert.equal((await history()).length,1)
  time+=4000
  const open=await compare(app,token)
  assert.equal(open.comparison,'incomplete_actuals')
  assert.deepEqual(open.retained,{on:'2054-01-31',count:1,expectedUsdMinor:73000,gaps:[]})
  assert.equal(open.summary.actualUsdMinor,null)
  await close(accountId,end,'renewed-with-contraction',51000)
  const state=await api('/state'),book=await api('/renewals')
  const closed=await compare(app,token)
  assert.equal(closed.comparison,'comparable')
  assert.deepEqual(closed.summary,{count:1,currencies:inUsd({expectedMinor:51000,worstMinor:51000,actualCount:1,actualMinor:51000,
   confirmed:{contracts:1,unresolvedSources:0,renewed:1,churned:0,comparable:1,resolvedDueArrMinor:73000,resultArrMinor:51000,retainedArrMinor:51000,expansionArrMinor:0,contractionArrMinor:22000,lostArrMinor:0}}),expectedUsdMinor:51000,worstUsdMinor:51000,atRiskUsdMinor:0,actualCount:1,actualUsdMinor:51000,signedTermCount:0,signedTermUsdMinor:null,notJudgedCount:0,...noneSetAside,gaps:[]})
  assert.deepEqual(closed.accuracy,{errorUsdMinor:-22000,absoluteErrorUsdMinor:22000})
  assert.deepEqual(closed.retained,open.retained)
  const ongoing=await compare(app,token,quarter)
  assert.equal(ongoing.summary.expectedUsdMinor,78000)
  assert.equal(ongoing.summary.worstUsdMinor,51000)
  assert.equal(ongoing.summary.actualUsdMinor,null)
  assert.equal(ongoing.comparison,'open')
  assert.deepEqual((await staff(app)).baseline,original)
  assert.deepEqual(await api('/renewals'),book)
  const after=await api('/state')
  for(const key of ['accounts','tasks','proposals','decisions','notifications'])assert.deepEqual(after[key],state[key])
  assert.deepEqual(app.outbound,[])
 }finally{await app.close()}
}

export async function forecastScopeJourney(){
 let time=Date.parse('2053-12-31T23:59:58Z')
 const app=await pairedWorker({mailSink:true,clock:()=>time}),{api}=app
 try{
  const {signed,assign,manager,rep,session}=await managerBook(app)
  const team=()=>assign('cs-manager','full',{kind:'team'})
  await team()
  const {account,term,close}=fixture(api),due='2053-12-31',args={period:'quarter',start:'2053-10-01'}
  const owner=(await api('/state')).operator.id
  for(const [id,who,amount] of [['inside',rep,3000],['outside',owner,887766]]){
   await account(id,due,who)
   await term(id,due,amount)
  }
  const token=await signed(scope),tools=async token=>(await rpc(app,token,'tools/list',{})).result.tools
  const list=await tools(token)
  assert.deepEqual(list.map(t=>t.name),[name])
  const [tool]=list
  assert.deepEqual(tool.annotations,{readOnlyHint:true,openWorldHint:false,destructiveHint:false})
  assert.equal(tool._meta['com.runeditrun/scope'],scope)
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(),['period','start'])
  const local=await api('/agent-tokens','POST',{label:'Synthetic reader'})
  for(const other of [local.token,await signed('renewals.list'),await app.signed(grants+' renewals.retention account.inspect workspace.snapshot')]){
   assert.ok(!(await tools(other)).some(t=>t.name===name))
   refused(await forecast(app,other,args),'insufficient_scope')
  }
  for(const other of ['renewals.list','renewals.retention','renewals.update','outreach.send','account.inspect'])
   refused(await rpc(app,token,'tools/call',{name:'buoy.'+other,arguments:{}}),'insufficient_scope')
  refused(await rpc(app,token,'resources/read',{uri:'buoy://renewals/'+(await api('/renewals')).records[0].id}),'insufficient_scope')
  const localRequest=(path,body,token)=>app.request('/api/buoy/'+path,{method:'POST',body,cookie:app.cookie,token})
  assert.equal((await localRequest('agent-tokens',{label:'Refused',scopes:[scope]})).status,400)
  assert.equal((await localRequest('commands',{command:scope,input:args},local.token)).status,400)
  for(const invalid of [{}, {period:'month'}, {...args,period:'year'}, {...args,start:'2053-11-01'}, {...args,start:'2053-10-02'}, {...args,start:'2053-02-29'}])
   refused(await forecast(app,token,invalid),'invalid_arguments')
  const selected=()=>compare(app,token,args,session)
  assert.equal((await selected()).summary.expectedUsdMinor,3000)
  await api('/renewals/forecast/snapshots','POST',{})
  await close('inside',due,'churned',0)
  await close('outside',due,'renewed',887766)
  time+=4000
  const calls=app.outbound.length
  const closed=await selected()
  assert.equal(closed.summary.actualUsdMinor,0)
  assert.equal(closed.retained.expectedUsdMinor,3000)
  assert.equal(closed.accuracy.errorUsdMinor,-3000)
  assert.doesNotMatch(JSON.stringify(closed),/887766|inside|outside|Private/)
  const empty=async()=>{
   const result=await selected()
   assert.equal(result.comparison,'empty')
   assert.deepEqual(result.summary,{count:0,currencies:[],actualCount:0,expectedUsdMinor:null,atRiskUsdMinor:null,worstUsdMinor:null,actualUsdMinor:null,signedTermCount:0,signedTermUsdMinor:null,notJudgedCount:0,...noneSetAside,gaps:[]})
   assert.equal(result.retained,null)
  }
  await api('/accounts/inside/owner','PUT',{ownerId:owner})
  await empty()
  await api('/accounts/inside/owner','PUT',{ownerId:rep})
  assert.deepEqual(await selected(),closed)
  await api('/people/'+rep+'/manager','PUT',{managerId:null})
  await empty()
  await api('/people/'+rep+'/manager','PUT',{managerId:manager})
  await assign('cs-manager','full',{kind:'own'})
  await empty()
  for(const [role,commercial] of [['cs-manager','band'],['cs-manager','none'],['finance','full'],['csm','full'],['support','band']]){
   await assign(role,commercial)
   assert.deepEqual(await tools(token),[])
   refused(await forecast(app,token,args),'insufficient_scope')
  }
  await team()
  assert.deepEqual(await selected(),closed)
  await app.refresh(hold)
  const {approve,retry}=await holdForecast(app,token,args,session)
  assert.equal((await approve()).approval.state,'executed')
  assert.deepEqual(content(await retry(),'approval'),closed)
  // A different visible renewal with the same count cannot borrow the
  // original decision, even when both sides of the new book are complete.
  await api('/accounts/inside/owner','PUT',{ownerId:owner})
  await api('/accounts/outside/owner','PUT',{ownerId:rep})
  const swapped=await staff(app,args,session)
  assert.deepEqual([swapped.summary.count,swapped.previous.count,swapped.accuracy.actualUsdMinor],[1,1,887766])
  refused(await retry(),'native_conflict')
  await assign('cs-manager','band')
  refused(await retry(),'insufficient_scope')
  assert.equal(app.outbound.length,calls)
 }finally{await app.close()}
}
