import {guard,stmt} from '../core'

const personEmail=`(SELECT nullif(lower(trim(json_extract(v.document,'$.email'))),'') FROM buoy_customer_values v WHERE v.person_id=p.id)`
/** Someone who asked the previous product for no mail stays stopped here: by
 * address on every account, and by name on the account that asked. */
export const carriedStop=(person:string,accountId:string)=>`EXISTS(SELECT 1 FROM buoy_customer_people p,buoy_accounts m,json_each(m.document,'$.moveIn.contacts') c
 WHERE p.id=${person} AND json_extract(c.value,'$.mail')='stopped'
 AND (json_extract(c.value,'$.email')=${personEmail} OR m.id=${accountId} AND lower(trim(json_extract(c.value,'$.name')))=lower(trim(p.name))))`
const check=carriedStop('?','?')
export const carriedStopped=(db:D1Database,contactId:string,accountId:string)=>stmt(db,'SELECT '+check+' AS stopped',contactId,accountId).first<number>('stopped')
export const notCarriedStopped=(db:D1Database,contactId:string,accountId:string)=>guard(db,'NOT '+check,contactId,accountId)
