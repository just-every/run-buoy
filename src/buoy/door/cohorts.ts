import {outreachReport,reportAccounts,type OutreachQuery} from '../outreach/report'
import {templates} from '../outreach/receiver'
import type {Bindings} from '../../auth.server'
import {ToolRefusal,type ToolContext,type JsonSchemaObject} from '../../modules/agent-door/index.ts'
import {date,insist,now,text} from '../core'
import {nativeAuthority} from './native'
import {evidenceAccess} from './resources'
import {identifier,objectSchema} from './schema'
import {termCounts} from './term-cohorts'
import {memberCounts} from './member-cohorts'

const day={type:'string',format:'date',description:'UTC calendar date. Start inclusive, end exclusive.'}
const dates={from:day,to:day}
const event={type:'string',minLength:1,maxLength:200}
const usage={...dates,sourceId:identifier,event}
export const termInput=objectSchema({
 cohort:{oneOf:[
  objectSchema({metric:{enum:['renewals','churn']},...dates},['metric','from','to']),
  objectSchema({metric:{const:'outreach'},template:{enum:[...templates]},...dates},['metric','template','from','to']),
 ]},
})
export const memberInput=objectSchema({
 cohort:{oneOf:[
  objectSchema({metric:{const:'retained'},...usage,returnFrom:day,returnTo:day},['metric','from','to','sourceId','event','returnFrom','returnTo']),
  objectSchema({metric:{const:'day7'},...usage,signupEvent:event},['metric','from','to','sourceId','event','signupEvent']),
 ]},
})
const count={type:'integer',minimum:0}
const value={...count,type:['integer','null']}
const cohortOutput=objectSchema({cohort:objectSchema({
 metric:{enum:['renewals','churn','retained','day7','outreach']},...dates,returnFrom:day,returnTo:day,
 asOf:{type:'string',format:'date-time'},timezone:{const:'UTC'},source:{type:'string'},definition:{type:'string'},
 sourceId:identifier,event,signupEvent:event,coverage:{enum:['complete','no_source','partial','read_failure']},
 reason:{type:'string'},numerator:value,denominator:value,forecasts:count,missingAccounts:count,unknown:count,immature:count,
 template:{enum:[...templates]},requested:count,churned:count,responses:count,cancellations:count,stops:count,unconfirmed:count,httpErrors:count,
},['metric','from','to','asOf','timezone','source','definition','coverage','reason','numerator','denominator'])},['cohort'])
export const withCohort=(ordinary:JsonSchemaObject)=>({type:'object',oneOf:[ordinary,cohortOutput]})

type Window={from:string;to:string;asOf:string}
export type TermQuery=Window & {metric:'renewals'|'churn'}
export type MemberQuery=Window & {sourceId:string;event:string} & (
 {metric:'retained';returnFrom:string;returnTo:string}|{metric:'day7';signupEvent:string}
)
type Query=TermQuery|MemberQuery
const definitions={
 renewals:'Distinct confirmed account terms due in [from,to) with an approved renewal, including expansion or contraction, over all due terms. Open forecasts are separate.',
 churn:'Distinct effective losses in [from,to) over positive accounts active immediately before from. Approved churn takes effect the UTC day after the inclusive end, without continuing coverage.',
 retained:'Distinct linked people repeating the participation event in [returnFrom,returnTo) over those participating in [from,to).',
 day7:'Distinct linked people active on UTC calendar day +7 over first observed signups in [from,to) whose entire day +7 has elapsed.',
}

// The door validates the closed metric-specific schema before dispatch.
function validate(query:Query){
 const {from,to}=query
 insist(date(from,'From')<date(to,'To'),'Choose a nonempty UTC window.')
 if('event' in query){
  insist(text(query.sourceId,'Source',100)===query.sourceId&&text(query.event,'Event',200)===query.event,'Use exact source and event names.')
  if(query.metric==='retained'){
   const start=date(query.returnFrom,'Return from'),end=date(query.returnTo,'Return to')
   insist(start>=to&&start<end,'Choose a later, non-overlapping return window.')
  }else insist(text(query.signupEvent,'Signup event',200)===query.signupEvent&&query.signupEvent!==query.event,'Choose distinct signup and activity events.')
 }
}

// Native pipeline evidence is available only to unrestricted staff with
// account access. Churn also uses commercial history. Usage mapping and
// source access require a Business sponsor with the native admin read.
async function cohortAuthority(env:Bindings,ctx:ToolContext,metric:Query['metric']|'outreach'){
 const {person,access,grant}=await nativeAuthority(env,ctx,'renewals.list')
 if(metric==='outreach'){
  if(grant&&(!grant.policy.dataClasses.includes('account')||!grant.policy.dataClasses.includes('billing')))throw new ToolRefusal('native_authority_refused')
  return reportAccounts(env.DB,person,access)
 }
 const permissions=evidenceAccess(person,access,grant?.policy)
 if(!permissions.account || metric==='churn'&&!permissions.billing ||
    (metric==='retained'||metric==='day7')&&(!ctx.consent||!['owner','admin'].includes(person.role)))
  throw new ToolRefusal('native_authority_refused')
}

export async function cohortMeasure(env:Bindings,ctx:ToolContext,input:unknown){
 const visible=await cohortAuthority(env,ctx,(input as TermQuery|OutreachQuery).metric)
 if(visible)return visible.length
 const total=await env.DB.prepare('SELECT count(*) AS total FROM buoy_accounts').first<number>('total')
 if(total===null)throw new ToolRefusal('read_failure')
 return total
}

export async function cohortRead(env:Bindings,ctx:ToolContext,input:unknown){
 const query={...input as Query|OutreachQuery,asOf:now()}
 const visible=await cohortAuthority(env,ctx,query.metric)
 if(query.metric==='outreach'){
  insist(visible,'Manager access required.',403)
  return {result:{cohort:await outreachReport(env.DB,visible,query)}}
 }
 validate(query)
 const report={...query,timezone:'UTC',definition:definitions[query.metric],
  source:'event' in query?'Reviewed product usage events':'Person-confirmed contracts and native renewal approvals'}
 try{
  const counts='event' in query?await memberCounts(env.DB,query):await termCounts(env.DB,query)
  return {result:{cohort:{...report,...counts}}}
 }catch{
  return {result:{cohort:{...report,coverage:'read_failure',reason:'Retained evidence could not be read.',numerator:null,denominator:null}}}
 }
}
