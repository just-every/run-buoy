import {stmt} from '../core'
import {reviewedCustomers,type ReviewedRecord} from '../migrate/review'
import {keptDifferences} from './kept'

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
 const records=await reviewedRecords(db,plan.planId),customers=reviewedCustomers(records)
 for(const [id,differs] of await keptDifferences(db,plan.differences.conflicts,records))
  customers[id]=`${customers[id].split(' · ')[0]} · worked on here since, so nothing changes · ${differs.length?'the export says otherwise: '+differs.join(' · '):'the export says the same'}`
 return Object.keys(customers).length?{...plan,sourceReview:{...plan.sourceReview,customers}}:plan
}
