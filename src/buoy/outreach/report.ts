import {decisionSnapshot} from '../renewals/decisions'
import {APPROVER_SQL} from '../renewals/outcomes'
import {date,insist,now,stmt,type Actor} from '../core'
import {commercialFor,readableIds,scopeImage,type RoleAccess} from '../roles/access'
import {messageOf} from './joined'
import {templates,type Template} from './receiver'

export async function reportAccounts(db:D1Database,person:Actor,access:RoleAccess){
 insist(!access.stale&&(!access.restricted?['owner','admin'].includes(person.role):access.roleId==='cs-manager'),'Manager access required.',403)
 const {value}=await scopeImage(db)
 const visible=new Set(readableIds(value,person,access))
 return value.accounts.filter(a=>visible.has(a.id)&&commercialFor(access,person,a.ownerId)==='full').map(a=>a.id)
}

export type OutreachQuery={metric:'outreach';template:Template;from:string;to:string;asOf:string}
export async function outreachReport(db:D1Database,accounts:string[],query:OutreachQuery){
 const {template,from,to,asOf}=query
 insist(templates.includes(template)&&date(from,'From')<date(to,'To'),'Choose a template and nonempty UTC window.')
 const report={...query,timezone:'UTC',source:'Renewal messages by receiver or mail service, recorded replies and approved renewal decisions',
  definition:'Approved renewals over distinct renewals with an accepted message requested in [from,to) UTC for this template. Replies also confirm handoff. Each renewal counts once, also when a second person there got a message: with an accepted message before one that was not, with an opt-out or another answer before none, and otherwise at its latest request. Acceptance does not establish delivery or causation.'}
 // A renewal has at most two messages and is one opportunity. Decisions may arrive
 // after the outreach window, but must belong to this exact opportunity.
 const book=await decisionSnapshot(db,accounts,asOf)
 const [,reportRows]=await db.batch<Record<string,number>&{refusals:string}>([book.fence(),stmt(db,`WITH messages AS (
  SELECT r.id IN (SELECT value FROM json_each(?)) AS disputed,o.status,o.response,o.route,o.reason,(o.status='accepted' OR o.response IS NOT NULL) AS accepted,
   row_number() OVER(PARTITION BY r.id ORDER BY o.status='accepted' OR o.response IS NOT NULL DESC,coalesce(o.response='stop',0) DESC,o.response IS NOT NULL DESC,o.requested_at DESC) AS place,
   CASE WHEN json_extract(r.document,'$.approvedAt') BETWEEN o.requested_at AND ?
    AND ${APPROVER_SQL} THEN json_extract(r.document,'$.outcome') END AS outcome
  FROM buoy_outreach o JOIN buoy_renewals r ON ${messageOf('r.id')}
  WHERE o.template=? AND o.requested_at>=? AND o.requested_at<? AND o.requested_at<=?
   AND r.account_id IN (SELECT value FROM json_each(?))),
 exposure AS (SELECT * FROM messages WHERE place=1)
 SELECT count(*) AS requested,count(*) FILTER(WHERE accepted) AS denominator,
  count(*) FILTER(WHERE accepted AND disputed) AS conflicts,
  count(*) FILTER(WHERE accepted AND NOT disputed AND outcome IN ('renewed','renewed-with-expansion','renewed-with-contraction')) AS numerator,
  count(*) FILTER(WHERE accepted AND NOT disputed AND outcome='churned') AS churned,
  count(response) AS responses,count(*) FILTER(WHERE response='cancelled') AS cancellations,
  count(*) FILTER(WHERE response='stop') AS stops,
  count(*) FILTER(WHERE NOT accepted AND status='unconfirmed') AS unconfirmed,
  count(*) FILTER(WHERE NOT accepted AND status='http-error' AND route='receiver') AS httpErrors,
  count(*) FILTER(WHERE NOT accepted AND status='http-error' AND route='mail') AS refused,
  (SELECT json_group_array(json_object('reason',reason,'count',n)) FROM (SELECT coalesce(reason,'provider_rejected') AS reason,count(*) AS n
   FROM exposure WHERE NOT accepted AND status='http-error' AND route='mail' GROUP BY 1 ORDER BY 1)) AS refusals FROM exposure`,
 JSON.stringify([...book.disputedIds]),asOf,template,from,to,asOf,JSON.stringify(accounts)),db.prepare('DELETE FROM buoy_assertions')])
 const {conflicts,...counts}=reportRows.results[0]
 const unknown=counts.denominator-counts.numerator-counts.churned
 const partial=unknown||counts.unconfirmed||to>asOf.slice(0,10)
 return {...report,...counts,refusals:JSON.parse(counts.refusals) as {reason:string;count:number}[],unknown,coverage:partial?'partial':'complete',
  reason:conflicts?'Conflicting decisions leave outcomes unknown. Review the original approvals.':partial?'Open decisions, uncertain handoffs or an unfinished window limit coverage.':'All observed handoffs in the window assessed.'}
}

export async function managerOutreach(db:D1Database,person:Actor,access:RoleAccess,params:URLSearchParams){
 const accounts=await reportAccounts(db,person,access)
 return outreachReport(db,accounts,{metric:'outreach',template:params.get('template') as Template,from:params.get('from')!,to:params.get('to')!,asOf:now()})
}
