import {stmt} from '../core'
import {nameKey} from '../migrate/addresses'
import {ownKeys} from '../outreach/stops'

/** Whether this person asked the previous product for no surveys: under the address
 * to be used, the one recorded for them, or their name on one of their accounts. */
export async function surveyStopped(db:D1Database,personId:string,email:string){
 const {results}=await stmt(db,`SELECT p.name,m.account_id AS accountId,json_extract(v.document,'$.email') AS email FROM buoy_customer_people p
  JOIN buoy_customer_memberships m ON m.person_id=p.id LEFT JOIN buoy_customer_values v ON v.person_id=p.id WHERE p.id=?`,personId).all<{name:string;accountId:string;email:string|null}>()
 const keys=[...ownKeys(email),...results.flatMap(row=>[...ownKeys(row.email),nameKey(row.accountId,row.name)])]
 return !!await stmt(db,'SELECT 1 FROM buoy_survey_stops WHERE key IN (SELECT value FROM json_each(?))',JSON.stringify(keys)).first()
}
