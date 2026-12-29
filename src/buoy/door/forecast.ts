import type {Bindings} from '../../auth.server'
import {preparedRead,type ToolContext,type ToolDefinition} from '../../modules/agent-door/index.ts'
import {digest} from '../access'
import {guard} from '../core'
import {prepareForecast,type ForecastRecord} from '../renewals/forecast'
import {commercialFor} from '../roles/access'
import {doorAuthority} from './authority'
import {forecastInput,forecastOutput,forecastSummary} from './forecast-summary'
import {nativeActor,nativeCall} from './native'
import {refusal} from './refusal'

const scope='renewals.forecast'
const name='buoy.'+scope
// A closed renewal keeps its revision when the original contract is
// corrected. Even equal totals can now cover a different set of pairs.
const revisions=(rows:ForecastRecord[])=>rows.map(r=>[r.id,r.revision,r.sourceIssue?.gap,r.sourceIssue?.latest?.id])

async function read(env:Bindings,args:Record<string,unknown>,ctx:ToolContext){
 if(ctx.door!=='mcp'||!ctx.consent)throw refusal('insufficient_scope')
 const db=env.DB,{actor,person,access}=await nativeActor(env,ctx,scope)
 if(!(access.restricted?access.roleId==='cs-manager':['owner','admin'].includes(person.role))
  ||commercialFor(access,person,person.id)!=='full')throw refusal('native_authority_refused')
 const query=new URLSearchParams({period:String(args.period),start:String(args.start)})
 const prepared=await prepareForecast(db,person,query,access)
 const result=forecastSummary(prepared),{records,baseline,snapshot}=prepared.book
 const prior=result.retained?baseline:[]
 // The native target binds a held decision to the projection and both cohorts.
 // Only its digest reaches the approval summary, review and audit.
 const id=await digest(JSON.stringify([result,revisions(records),result.retained?snapshot?.id:null,revisions(prior)]))
 const measure=new Set([...records,...prior].map(r=>r.id)).size
 const verify=(...extra:D1PreparedStatement[])=>prepared.verify(doorAuthority(db,actor,false,scope),...extra)
 return {id,measure,result,verify}
}

export function forecastTool(env:Bindings):ToolDefinition{
 // Pass the scoped calculation through target, classification and dispatch
 // once per call. Revalidate its fences at classification and disclosure.
 const targeted=preparedRead((args:Record<string,unknown>,ctx:ToolContext)=>read(env,args,ctx))
 const admitted=preparedRead(targeted.take)
 return {
  name,scope,title:'Forecast renewal ARR and check closed-period accuracy',
  description:'Private UTC month or quarter totals for a signed CS manager, owner or admin. currencies gives them in each currency the customers pay in, without an exchange rate; the Usd fields are USD cents at renewal-date rates. ARR is a yearly rate, also for a contract signed for fewer months: read signedTermUsdMinor for what the contracts bring over their own terms. notJudgedCount is renewals nobody has given a forecast. One agreement counts once; inQuestionCount, inQuestionUsdMinor and inQuestionMinor of each currency give apart what may be a second agreement until somebody says so. Renewals the owner decided not to offer, and ended ones without an answer, count at zero and are given apart. Read confirmed in each currency for the comparable recorded contracts and their yearly rates before and after renewal. Worst case includes commits and known closed actuals. Closed error is actual minus the last eligible weekly forecast for the same complete book. Null means unavailable. No collections or guaranteed prediction.',
  readOnly:true,classes:['standard'],clauses:['RENEW-004','SURFACE-001'],untrusted:true,
  inputSchema:forecastInput,outputSchema:forecastOutput,
  target:(args,ctx)=>nativeCall(async()=>({kind:'renewal-forecast',id:(await targeted.prepare(args,ctx)).id})),
  classify:(args,ctx)=>nativeCall(async()=>{
   const {measure,verify}=await admitted.prepare(args,ctx)
   await verify()
   return [{class:'standard',facts:{measure}}]
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const {id,measure,result,verify}=await admitted.take(args,ctx)
   // On a completed read retry the door passes the original operation ID.
   // Never exchange one reservation for a different book or fresh figures.
   await verify(guard(env.DB,`EXISTS(SELECT 1 FROM agent_door_audit WHERE id=? AND agent=?
    AND json_extract(row,'$.tool')=? AND json_extract(row,'$.sponsor.id')=? AND json_extract(row,'$.consent')=?
    AND json_extract(row,'$.resource.id')=? AND json_extract(row,'$.classes[0].facts.measure')=?)`,
    ctx.operationId,ctx.agent.id,name,ctx.person.id,ctx.consent,id,measure))
   return {result}
  }),
 }
}
