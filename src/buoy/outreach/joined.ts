import {guard,stmt} from '../core'

// The mail service's own refusal proves nothing was sent. Only that leaves
// the opportunity open to a fresh request. Every other outcome is final.
export const REOPENED="route='mail' AND status='http-error' AND response IS NULL"

/** The renewal a message belongs to: its own, or the one its renewal was joined into. */
export const messageOf=(renewalId:string)=>`${renewalId} IN (o.renewal_id,o.joined_id)`

/** The renewals that a permission for this one can name: itself, and any that became part of it. */
export const namedBy=(renewalId:string)=>`SELECT ${renewalId} UNION SELECT json_extract(h.old_value,'$.id') FROM buoy_renewal_history h WHERE h.record_id=${renewalId} AND h.field_key='joined'`

const IMAGE=`SELECT json_group_array(json_object('id',id,'renewalId',renewal_id,'at',requested_at,'open',${REOPENED})) FROM (SELECT * FROM buoy_outreach WHERE renewal_id IN (?,?) ORDER BY id)`

/**
 * Two renewals that become one bring their messages along, with every answer
 * link. One message holds the renewal's place: the one that went out, or the
 * later of two. The others stay beside it, and each that went out counts.
 */
export async function joinMessages(db:D1Database,keep:string,gone:string){
 const raw=(await stmt(db,'SELECT ('+IMAGE+') AS image',keep,gone).first<{image:string}>())!.image
 const rows=(JSON.parse(raw) as {id:string;renewalId:string;at:string;open:number|null}[]).sort((a,b)=>Number(!!a.open)-Number(!!b.open)||b.at.localeCompare(a.at))
 const permitted=!!await stmt(db,"SELECT 1 FROM buoy_customer_values WHERE substr(json_extract(document,'$.renewal_outreach'),1,length(?)+1)=?||':' LIMIT 1",gone,gone).first()
 const [first,...others]=rows,sent=!!first&&!first.open
 return {
  guards:[guard(db,`(${IMAGE})=?`,keep,gone,raw)],
  writes:[
   ...others.map(row=>stmt(db,'UPDATE buoy_outreach SET renewal_id=NULL,joined_id=? WHERE id=?',keep,row.id)),
   ...(first&&first.renewalId!==keep?[stmt(db,'UPDATE buoy_outreach SET renewal_id=? WHERE id=?',keep,first.id)]:[]),
   stmt(db,'UPDATE buoy_outreach SET joined_id=? WHERE joined_id=?',keep,gone),
  ],
  words:[
   ...(rows.length>1?['. Both had a message to the customer, and both are kept']:[]),
   ...(permitted?[sent?'. A permission to write named the other one. A message has gone out already, so it only holds for somebody else there, and only when it was recorded after that message':'. A permission to write named the other one. It holds here for the same person, the same text and one message in all']:[]),
  ].join(''),
 }
}
