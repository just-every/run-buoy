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
  definition:'Approved renewals over distinct accepted messages requested in [from,to) UTC for this template. Replies also confirm handoff. A mail refusal sent nothing and can be requested again, so each renewal counts once at its latest request. Acceptance does not establish delivery or causation.'}
 // Admission is unique per opportunity. Decisions may arrive after the
 // outreach window, but must belong to this exact opportunity.
 const counts=await stmt(db,`WITH exposure AS (
  SELECT o.status,o.response,o.route,o.reason,(o.status='accepted' OR o.response IS NOT NULL) AS accepted,
   CASE WHEN json_extract(r.document,'$.approvedAt') BETWEEN o.requested_at AND ?
    AND ${APPROVER_SQL} THEN json_extract(r.document,'$.outcome') END AS outcome
  FROM buoy_outreach o JOIN buoy_renewals r ON ${messageOf('r.id')}
  WHERE o.template=? AND o.requested_at>=? AND o.requested_at<? AND o.requested_at<=?
   AND r.account_id IN (SELECT value FROM json_each(?)))
 SELECT count(*) AS requested,count(*) FILTER(WHERE accepted) AS denominator,
  count(*) FILTER(WHERE accepted AND outcome IN ('renewed','renewed-with-expansion','renewed-with-contraction')) AS numerator,
  count(*) FILTER(WHERE accepted AND outcome='churned') AS churned,
  count(response) AS responses,count(*) FILTER(WHERE response='cancelled') AS cancellations,
  count(*) FILTER(WHERE response='stop') AS stops,
  count(*) FILTER(WHERE NOT accepted AND status='unconfirmed') AS unconfirmed,
  count(*) FILTER(WHERE NOT accepted AND status='http-error' AND route='receiver') AS httpErrors,
  count(*) FILTER(WHERE NOT accepted AND status='http-error' AND route='mail') AS refused,
  (SELECT json_group_array(json_object('reason',reason,'count',n)) FROM (SELECT coalesce(reason,'provider_rejected') AS reason,count(*) AS n
   FROM exposure WHERE NOT accepted AND status='http-error' AND route='mail' GROUP BY 1 ORDER BY 1)) AS refusals FROM exposure`,
 asOf,template,from,to,asOf,JSON.stringify(accounts)).first<Record<string,number>&{refusals:string}>()
 insist(counts,'Unable to read outreach.',503)
 const unknown=counts.denominator-counts.numerator-counts.churned
 const partial=unknown||counts.unconfirmed||to>asOf.slice(0,10)
 return {...report,...counts,refusals:JSON.parse(counts.refusals) as {reason:string;count:number}[],unknown,coverage:partial?'partial':'complete',
  reason:partial?'Open decisions, uncertain handoffs or an unfinished window limit coverage.':'All observed handoffs in the window assessed.'}
}

export async function managerOutreach(db:D1Database,person:Actor,access:RoleAccess,params:URLSearchParams){
 const accounts=await reportAccounts(db,person,access)
 return outreachReport(db,accounts,{metric:'outreach',template:params.get('template') as Template,from:params.get('from')!,to:params.get('to')!,asOf:now()})
}
