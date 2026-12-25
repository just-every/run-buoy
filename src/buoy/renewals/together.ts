import type {Bindings} from '../../auth.server'
import {insist,object,Problem,requirePerson,stmt,text,type Actor} from '../core'
import {preparedOutcomes,yesToOutcome,type OutcomeRow} from './together-outcomes'
import {askedOffers,isLetter,yesToOffer,type AskedOffer,type OfferRow} from './together-offers'
import {NOT_REACHED,notSaved,type Said,type Told} from './together-said'

/** How many one page shows and one press answers. Each keeps its own full check and its own batch. */
export const TOGETHER_LIMIT=20
/** The same when a message goes with one of them. A message takes about 60 queries and up to 3 outside calls, and the page itself
 * about 100 queries. Cloudflare's free plan allows 1,000 queries and 50 outside calls in one request. */
export const LETTERS_LIMIT=10
export const pageSize=(asked:AskedOffer[])=>asked.some(isLetter)?LETTERS_LIMIT:TOGETHER_LIMIT
export type TogetherRow=OutcomeRow|OfferRow
export type TogetherResult=Said&{account:string;renewalId:string|null}

const list=(value:unknown,label:string)=>{insist(Array.isArray(value)&&value.length>0&&value.length<=TOGETHER_LIMIT,`${label} 1 to ${TOGETHER_LIMIT} at a time.`);return value.map(object)}
const parsed=(value:string)=>{try{return JSON.parse(value) as unknown}catch{throw new Problem(400,'Give the offers as a JSON list.')}}

/** What one page asks: the offers of a filled-in link, or every prepared answer that waits. Reading saves nothing. */
export async function togetherState(env:Bindings,actor:Actor,query:URLSearchParams){
 requirePerson(actor)
 const offers=query.get('offers')
 if(offers===null)return preparedOutcomes(env.DB,Number(query.get('from'))||0,TOGETHER_LIMIT)
 const rows:TogetherRow[]=await askedOffers(env,actor,list(parsed(offers),'Read'))
 return {rows,total:rows.length,from:0,outdated:[]}
}
export type Together=Awaited<ReturnType<typeof togetherState>>

/** The names of the customers, read once before the first yes, so that every answer has one whatever happens later. */
async function names(db:D1Database,items:{renewalId:string;accountId?:string}[]){
 const {results}=await stmt(db,`SELECT id,json_extract(document,'$.name') AS name FROM buoy_accounts WHERE id IN (SELECT value FROM json_each(?))
  UNION ALL SELECT r.id,json_extract(a.document,'$.name') FROM buoy_renewals r JOIN buoy_accounts a ON a.id=r.account_id WHERE r.id IN (SELECT value FROM json_each(?))`,
  JSON.stringify(items.flatMap(item=>item.accountId??[])),JSON.stringify(items.map(item=>item.renewalId))).all<{id:string;name:string}>()
 return new Map(results.map(row=>[row.id,row.name]))
}

/** One yes to each thing that was read and ticked. Each is checked, saved and named on its own, one after the other. */
export async function approveTogether(env:Bindings,actor:Actor,input:Record<string,unknown>):Promise<{results:TogetherResult[]}>{
 requirePerson(actor)
 insist(Object.keys(input).every(key=>key==='items'),'Give the items to approve.')
 const items=list(input.items,'Tick').map(({kind,seal,renewalId,accountId,proposalId,asked})=>{
  const read={seal:text(seal,'What was read',100),renewalId:text(renewalId,'Renewal',100)}
  if(kind==='outcome')return {...read,kind:'outcome' as const,accountId:text(accountId,'Customer',100),proposalId:text(proposalId,'Prepared answer',100)}
  insist(kind==='offer','Approve prepared answers and offers only.')
  return {...read,kind:'offer' as const,asked:{...object(asked),renewalId:read.renewalId} as AskedOffer}
 })
 insist(items.length<=pageSize(items.flatMap(item=>item.kind==='offer'?[item.asked]:[])),`Tick 1 to ${LETTERS_LIMIT} at a time when a message goes with one of them.`)
 const db=env.DB,results:TogetherResult[]=[],answered=new Set<string>(),named=await names(db,items)
 let out=false
 for(const item of items){
  let told:Told
  // What went wrong with one never stops or hides the others. Only a request without a query left ends here, and says so for each.
  try{told=out?NOT_REACHED:item.kind==='outcome'?await yesToOutcome(db,actor,item,answered):await yesToOffer(env,actor,item)}catch(error){told=notSaved(error)}
  const {spent,...said}=told
  out||=!!spent
  results.push({account:named.get(item.kind==='outcome'?item.accountId:item.renewalId)??'A customer who is no longer here',renewalId:item.renewalId,...said})
 }
 return {results}
}
