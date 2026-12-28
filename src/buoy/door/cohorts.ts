import {refusal} from './refusal'
import {outreachReport,reportAccounts,type OutreachQuery} from '../outreach/report'
import {templates} from '../outreach/receiver'
import type {Bindings} from '../../auth.server'
import {type ToolContext,type JsonSchemaObject} from '../../modules/agent-door/index.ts'
import {date,insist,now,text} from '../core'
import {nativeAuthority} from './native'
import {evidenceAccess,observationUri} from './resources'
import {identifier,objectSchema} from './schema'
import {renewalCash} from '../revenue/retention'
import {termCounts} from './term-cohorts'
import {memberCounts} from './member-cohorts'
import {state} from '../accounts'
import {noticeMailOn} from '../notice/mail'
import {DATA_CLASSES} from '../agent-policy/policy'
import {noticeDefinition,noticeFields,noticeRows} from './notice-list'
import {decisionFields,decisions,weekDefinitions,worklist,worklistFields} from './renewal-week'

const day={type:'string',format:'date',description:'UTC calendar date. Start inclusive, end exclusive.'}
const dates={from:day,to:day}
const event={type:'string',minLength:1,maxLength:200}
const usage={...dates,sourceId:identifier,event}
export const termInput=objectSchema({
 cohort:{description:'One object, not a name: metric, from and to go inside it, for example {"metric":"worklist","from":"2026-01-01","to":"2026-02-01"}. Leave cohort out for every recorded customer.',oneOf:[
  objectSchema({metric:{enum:['worklist','notice_days','decisions','renewals','churn','renewal_cash','renewal_recovery']},...dates},['metric','from','to']),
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
const metadata={
 ...dates,reason:{type:'string'},coverage:{enum:['complete','no_source','partial','read_failure']},
 asOf:{type:'string',format:'date-time'},timezone:{const:'UTC'},source:{type:'string'},definition:{type:'string'},
}
const required=['metric','from','to','asOf','timezone','source','definition','coverage','reason']
const cohortOutput=objectSchema({cohort:objectSchema({
 ...metadata,metric:{enum:['renewals','churn','retained','day7','outreach']},returnFrom:day,returnTo:day,
 sourceId:identifier,event,signupEvent:event,numerator:value,denominator:value,forecasts:count,missingAccounts:count,unknown:count,immature:count,
 template:{enum:[...templates]},requested:count,churned:count,responses:count,cancellations:count,stops:count,unconfirmed:count,httpErrors:count,refused:count,
 refusals:{type:'array',items:objectSchema({reason:{type:'string'},count},['reason','count'])},
},[...required,'numerator','denominator'])},['cohort'])
const currency={type:'string',pattern:'^[A-Z]{3}$'}
const money=objectSchema({
 currency,payments:count,refunds:count,collectedMinor:count,refundedMinor:count,netMinor:{type:'integer'},
},['currency','payments','refunds','collectedMinor','refundedMinor','netMinor'])
export const cashOutput=objectSchema({cohort:objectSchema({
 ...metadata,metric:{const:'renewal_cash'},native:{type:'array',items:money},missingAccounts:count,reducedAccounts:count,unverified:count,
},[...required,'native'])},['cohort'])
const instant={type:'string',format:'date-time'},reference={type:'string'}
const refund={refundId:reference,at:instant,minor:count,observationUri:reference}
const failure={
 accountId:identifier,invoiceId:reference,paymentIntentId:reference,currency,
 firstObservedAt:instant,failedMinor:count,failureUri:reference,latestObservedAt:instant,latestUri:reference,reduced:{type:'boolean'},
 status:{enum:['open','collected','unknown']},paidAt:{type:['string','null']},paymentUri:{type:['string','null']},
 collectedMinor:value,refundedMinor:value,netMinor:value,refunds:{type:'array',items:objectSchema(refund,Object.keys(refund))},
}
export const recoveryOutput=objectSchema({cohort:objectSchema({
 ...metadata,metric:{const:'renewal_recovery'},failures:{type:'array',items:objectSchema(failure,Object.keys(failure))},
 missingAccounts:count,reducedAccounts:count,unverified:count,
},[...required,'failures'])},['cohort'])
export const worklistOutput=objectSchema({cohort:objectSchema({...metadata,metric:{const:'worklist'},...worklistFields},[...required,...Object.keys(worklistFields)])},['cohort'])
export const noticeOutput=objectSchema({cohort:objectSchema({...metadata,metric:{const:'notice_days'},...noticeFields},[...required,...Object.keys(noticeFields)])},['cohort'])
export const decisionsOutput=objectSchema({cohort:objectSchema({...metadata,metric:{const:'decisions'},...decisionFields},[...required,...Object.keys(decisionFields)])},['cohort'])
export const withCohort=(ordinary:JsonSchemaObject,...additional:JsonSchemaObject[])=>({type:'object',oneOf:[ordinary,cohortOutput,...additional]})

type Window={from:string;to:string;asOf:string}
export type TermQuery=Window & {metric:'renewals'|'churn'}
export type MemberQuery=Window & {sourceId:string;event:string} & (
 {metric:'retained';returnFrom:string;returnTo:string}|{metric:'day7';signupEvent:string}
)
type WeekQuery=Window & {metric:keyof typeof weekReads}
type Query=WeekQuery|TermQuery|MemberQuery|(Window & {metric:'renewal_cash'})|(Window & {metric:'renewal_recovery'})
/** Read over the whole book, joining every evidence class on an account. */
const weekReads={worklist,decisions,notice_days:noticeRows}
const definitions={
 ...weekDefinitions,notice_days:noticeDefinition,
 renewal_recovery:'Distinct cycle invoices in each reviewed binding first observed failed in [from,to). Follow verified payments and refunds through asOf in native minor units. Open means still observed failed. No ARR, renewal decision or causal attribution.',
 renewal_cash:'Native minor units in [from,to). Succeeded subscription-cycle payments by invoice paid time, less linked successful refunds by refund creation time. Excludes ARR and renewal decisions.',
 renewals:'Distinct recorded account terms due in [from,to) with an approved renewal, including expansion or contraction, over all due terms. forecasts counts the due terms still open, judged or not.',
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
// account access. Churn and cash also require billing. Usage mapping and
// source access require a Business sponsor with the native admin read.
async function cohortAuthority(env:Bindings,ctx:ToolContext,metric:Query['metric']|'outreach'){
 const {person,access,grant}=await nativeAuthority(env,ctx,'renewals.list')
 if(metric==='outreach'){
  if(grant&&(!grant.policy.dataClasses.includes('account')||!grant.policy.dataClasses.includes('billing')))throw refusal('native_authority_refused')
  return reportAccounts(env.DB,person,access)
 }
 const permissions=evidenceAccess(person,access,grant?.policy)
 const week=metric in weekReads
 if(week&&(!permissions.billing||grant&&!DATA_CLASSES.every(kind=>grant.policy.dataClasses.includes(kind))))throw refusal('native_authority_refused')
 if(!permissions.account || (metric==='churn'||metric==='renewal_cash'||metric==='renewal_recovery')&&!permissions.billing ||
    (metric==='retained'||metric==='day7')&&(!ctx.consent||!['owner','admin'].includes(person.role)))
  throw refusal('native_authority_refused')
 return week?{book:await state(env.DB,person)}:undefined
}

export async function cohortMeasure(env:Bindings,ctx:ToolContext,input:unknown){
 const authority=await cohortAuthority(env,ctx,(input as Query|OutreachQuery).metric)
 if(authority)return 'book' in authority?authority.book.accounts.length:authority.length
 const total=await env.DB.prepare('SELECT count(*) AS total FROM buoy_accounts').first<number>('total')
 if(total===null)throw refusal('read_failure')
 return total
}

export async function cohortRead(env:Bindings,ctx:ToolContext,input:unknown){
 const query={...input as Query|OutreachQuery,asOf:now()}
 const authority=await cohortAuthority(env,ctx,query.metric)
 if(query.metric==='outreach'){
  const visible=Array.isArray(authority)?authority:null
  insist(visible,'Manager access required.',403)
  return {result:{cohort:await outreachReport(env.DB,visible,query)}}
 }
 validate(query)
 const book=authority&&'book' in authority?authority.book:null
 const report={...query,timezone:'UTC',definition:definitions[query.metric],
  source:query.metric==='notice_days'?'Recorded renewal evidence, notice history, task reminder settings and mail configuration':
   book?'Recorded account, renewal and approval evidence':query.metric==='renewal_cash'||query.metric==='renewal_recovery'?'Reviewed Stripe billing observations':'event' in query?'Reviewed product usage events':'Recorded contracts and native renewal decisions'}
 if(book)try{
  const mail=query.metric==='notice_days'?{mailConfigured:noticeMailOn(env)}:{}
  return {result:{cohort:{...report,...mail,...await weekReads[(query as WeekQuery).metric](env.DB,book,query)}}}
 }catch{throw refusal('read_failure')}
 try{
  if(query.metric==='renewal_cash'||query.metric==='renewal_recovery'){
   const cash=await renewalCash(env.DB,query)
   if(!('failures' in cash))return {result:{cohort:{...report,...cash}}}
   const links=new Set<string>()
   const link=(id:string|null)=>{
    const uri=observationUri(id)
    if(uri)links.add(uri)
    return uri
   }
   const failures=cash.failures.map(({failureId,latestId,paymentSourceId,refunds,...row})=>({
    ...row,failureUri:link(failureId),latestUri:link(latestId),paymentUri:link(paymentSourceId),
    refunds:refunds.map(({sourceId,...refund})=>({...refund,observationUri:link(sourceId)})),
   }))
   return {result:{cohort:{...report,...cash,failures}},resources:[...links].map(uri=>({uri,name:'Retained Stripe billing observation'}))}
  }
  const counts='event' in query?await memberCounts(env.DB,query):await termCounts(env.DB,query as TermQuery)
  return {result:{cohort:{...report,...counts}}}
 }catch{
  return {result:{cohort:{...report,coverage:'read_failure',reason:'Retained evidence could not be read.',...(query.metric==='renewal_cash'?{native:[]}:query.metric==='renewal_recovery'?{failures:[]}:{numerator:null,denominator:null})}}}
 }
}
