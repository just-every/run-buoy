import {stmt} from '../core'
import {reviewedCustomers,yesStays,type ReviewedRecord} from '../migrate/review'
import {askedAgain} from '../outreach/recorded-stops'
import {keptDifferences} from './kept'
import {KIND} from './source'
import type {ImportedAccount} from './validation'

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
/** The plan with its customers in words. The owner approves names and dates, not record keys. */
export async function namingCustomers(db:D1Database,plan:{planId:string;sourceReview?:object;differences:{conflicts:string[]}}){
 const records=await reviewedRecords(db,plan.planId),again=await askedAgain(db),customers=reviewedCustomers(records,again)
 const wishes=new Map(records.flatMap(({kind,payload,sourceId})=>{
  if(kind!==KIND)return []
  const {account}=payload as unknown as {account:ImportedAccount},asked=(account.moveIn?.contacts??[]).filter(contact=>contact.mail==='stopped')
  return [[sourceId,{held:asked.some(contact=>!again(account.id,contact)),again:asked.filter(contact=>again(account.id,contact)).map(contact=>contact.name)}] as const]
 }))
 for(const [id,differs] of await keptDifferences(db,plan.differences.conflicts,records))
  customers[id]=[customers[id].split(' · ')[0],'worked on here since, so nothing changes'+(wishes.get(id)?.held?', except that a wish for no mail holds':''),
   ...yesStays(wishes.get(id)?.again??[]),''].join(' · ')+`${differs.length?'the export says otherwise: '+differs.join(' · '):'the export says the same'}`
 return Object.keys(customers).length?{...plan,sourceReview:{...plan.sourceReview,customers}}:plan
}
