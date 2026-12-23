import {stmt} from '../core'
import type {ImportedAccount} from './validation'

export type ReviewedRecord={kind:string;payload:unknown}
/** The records of one plan exactly as they were reviewed. Empty once they were withdrawn. */
export async function reviewedRecords(db:D1Database,planId:string):Promise<ReviewedRecord[]>{
 const chunks:string[]=[]
 for(;;){
  const {results}=await stmt(db,'SELECT body FROM ik_door_plan_chunks WHERE plan_id=? ORDER BY ordinal LIMIT 48 OFFSET ?',planId,chunks.length).all<{body:string}>()
  chunks.push(...results.map(row=>row.body))
  if(results.length<48)break
 }
 return chunks.length?(JSON.parse(chunks.join('')) as {plan:{source:{records:ReviewedRecord[]}}}).plan.source.records:[]
}
/** What the owner agrees to, customer by customer, soonest renewal first. */
export async function reviewedCustomers(db:D1Database,planId:string){
 return (await reviewedRecords(db,planId)).flatMap(({kind,payload})=>{
  if(kind!=='customer-account')return []
  const {name,renewalDate,noticeDays,moveIn}=(payload as {account:ImportedAccount}).account
  return [{name,renewalDate,noticeDays,askedForNoMail:(moveIn?.contacts??[]).filter(contact=>contact.mail==='stopped').map(contact=>contact.name)}]
 }).sort((a,b)=>a.renewalDate.localeCompare(b.renewalDate)||a.name.localeCompare(b.name))
}
