import type {JsonSchema} from '../../modules/agent-door/index.ts'
import {objectSchema,identifier,string} from './schema'
import {RENEWAL_OUTCOMES} from '../renewals/outcomes'

const day={type:'string',format:'date'}
export const retentionInput=objectSchema({
 from:{...day,description:'First UTC due date, inclusive.'},
 to:{...day,description:'UTC due date upper bound, exclusive.'},
 ownerId:{...identifier,description:'Optional current account owner within your financial report scope.'},
},['from','to'])

const fields=(properties:Record<string,JsonSchema>)=>objectSchema(properties,Object.keys(properties))
const list=(items:object)=>({type:'array',items})
const count={type:'integer',minimum:0}
const money={...count,type:['integer','null']}
const nullable={type:['string','null']}
const currency={type:'string',pattern:'^[A-Z]{3}$'}
const group=fields({commitments:count,accounts:count})
const counts=fields({
 due:group,retained:group,expanded:group,contracted:group,lost:group,unresolved:group,renewed:group,
 decidedByEnd:count,decidedLater:count,
})
const pairs={comparable:count,resolvedDueArrMinor:money,retainedArrMinor:money,
 expansionArrMinor:money,contractionArrMinor:money,lostArrMinor:money,resultArrMinor:money}
export const confirmedSchema=fields({contracts:count,unresolvedSources:count,renewed:count,churned:count,...pairs})
const totals=fields({
 currency,counts,knownDue:count,dueArrMinor:money,knownOpening:count,openingArrMinor:money,unresolvedArrMinor:money,...pairs,
})
const source={oneOf:[{type:'null'},fields({id:identifier,on:string,recordedAt:string,currency,arrMinor:count})]}
const row=fields({
 accountId:identifier,href:string,renewalId:nullable,revision:nullable,sourceKind:{enum:['person-confirmed','agent-recorded','stripe-test']},
 contractStart:day,dueOn:day,currency,outcome:{enum:[...RENEWAL_OUTCOMES,null]},approvedAt:nullable,
 timing:{enum:['open','current_only','by_end','after_end']},bucket:{enum:['retained','expanded','contracted','lost','unresolved']},
 source,opening:source,conflictingSource:source,billing:source,differenceMinor:{type:['integer','null']},
 dueArrMinor:money,approvedArrMinor:money,resultArrMinor:money,gaps:list(string),
})
const excluded=fields({accountId:identifier,dueOn:day,reason:string,renewalId:nullable,sourceId:nullable,replacementId:nullable})
const accountEvidence=fields({
 accountId:identifier,revision:string,
 billed:{oneOf:[{type:'null'},fields({observedAt:day,currency,totalMinor:count})]},
 unlinkedDecisions:list(fields({id:identifier,dueOn:day,outcome:string,recordedAt:string})),
})
export const retentionOutput=fields({
 from:day,to:day,ownerId:nullable,asOf:{type:'string',format:'date-time'},timezone:{const:'UTC'},
 definition:string,coverage:{enum:['complete','partial','no_source']},reason:string,unfinished:{type:'boolean'},
 scopeAccounts:count,missingHistoryAccounts:count,counts,native:list(totals),rows:list(row),excluded:list(excluded),
 accountEvidence:{oneOf:[{type:'null'},list(accountEvidence)]},
})
