import type {Bindings} from '../../auth.server'
import {insist,object,Problem,requirePerson,stmt,text,type Actor} from '../core'
import {preparedOutcomes,yesToOutcome,type OutcomeRow} from './together-outcomes'
import {askedOffers,yesToOffer,type OfferRow} from './together-offers'
import type {Said} from './together-said'

/** How many one page shows and one press answers. Each keeps its own full check and its own batch. */
export const TOGETHER_LIMIT=20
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

const OF_ACCOUNT="SELECT json_extract(document,'$.name') AS name FROM buoy_accounts WHERE id=?"
const OF_RENEWAL="SELECT json_extract(a.document,'$.name') AS name FROM buoy_renewals r JOIN buoy_accounts a ON a.id=r.account_id WHERE r.id=?"

/** One yes to each thing that was read and ticked. Each is checked, saved and named on its own, one after the other. */
export async function approveTogether(env:Bindings,actor:Actor,input:Record<string,unknown>):Promise<{results:TogetherResult[]}>{
 requirePerson(actor)
 insist(Object.keys(input).every(key=>key==='items'),'Give the items to approve.')
 const items=list(input.items,'Tick').map(({kind,seal,renewalId,accountId,proposalId,asked})=>{
  const read={seal:text(seal,'What was read',100),renewalId:text(renewalId,'Renewal',100)}
  if(kind==='outcome')return {...read,kind:'outcome' as const,accountId:text(accountId,'Customer',100),proposalId:text(proposalId,'Prepared answer',100)}
  insist(kind==='offer','Approve prepared answers and offers only.')
  return {...read,kind:'offer' as const,asked:{...object(asked),renewalId:read.renewalId}}
 })
 const db=env.DB,results:TogetherResult[]=[],answered=new Set<string>()
 for(const item of items){
  const {renewalId}=item
  let account='A customer'
  try{
   account=await stmt(db,...(item.kind==='outcome'?[OF_ACCOUNT,item.accountId]:[OF_RENEWAL,renewalId]) as [string,string]).first<string>('name')??'A customer who is no longer here'
   results.push({account,renewalId,...item.kind==='outcome'?await yesToOutcome(db,actor,item,answered):await yesToOffer(env,actor,item)})
  }catch(error){
   // What went wrong with one never stops or hides the others. Nobody guesses here whether it was saved.
   console.error('One of several approvals failed',error instanceof Error?error.name:'')
   results.push({account,renewalId,status:'failed',message:'Buoy cannot tell whether this one was saved. Open the renewal and look before you answer again.'})
  }
 }
 return {results}
}
