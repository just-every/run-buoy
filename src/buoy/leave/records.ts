import {DECISION_DATE,PRIOR_DEFERRALS} from '../renewals/deferred'
import type {Account} from '../health'
import {messageOf} from '../outreach/joined'
import {STOPS_SQL} from '../outreach/recorded-stops'
import {YES_SQL} from '../outreach/stops'
import type {Pairing} from '../renewals/agreements'
import type {ConfirmedContract,RenewalPaperwork} from '../revenue/types'
import {ANY_CONFIRMATION,lastSql,standingTerms,termsOn} from '../revenue/terms'
import {today} from '../sentiment'

export type Row=Record<string,string|null>
const list=(sql:string)=>(db:D1Database)=>db.prepare(sql).all<Row>().then(({results})=>results)
const person=(id:string)=>`(SELECT display_name FROM oa_operators WHERE id=${id})`
const dealtWith=(id:string,row:string)=>`(SELECT x.answered_at FROM buoy_contact_answers x WHERE x.delivery_id=${id} AND x.asked_at=${row}.responded_at AND ${row}.response='replied')`

const reads={
 accounts:list(`SELECT a.id,a.document,p.display_name AS owner,p.email AS ownerEmail FROM buoy_accounts a
  LEFT JOIN buoy_account_owners o ON o.account_id=a.id LEFT JOIN oa_operators p ON p.id=o.owner_id ORDER BY a.id`),
 contracts:list(`SELECT v.id,v.account_id AS accountId,v.document,v.source_kind AS sourceKind,v.recorded_at AS recordedAt,${lastSql('v')} AS last
  FROM buoy_recurring_contract_versions v ORDER BY v.account_id,v.recorded_at,v.id`),
 // One answer a renewal: a final one before a deferral. One recorded from the account page names no renewal, so its date says which one it answers.
 renewals:list(`SELECT r.account_id AS accountId,r.document,r.paperwork,d.reason,d.evidence,COALESCE(o.outcome,d.outcome) AS answer,d.recorded_at AS answeredAt FROM buoy_renewals r
  LEFT JOIN buoy_decisions d ON d.id=(SELECT x.id FROM buoy_decisions x JOIN buoy_proposals p ON p.id=x.proposal_id WHERE x.account_id=r.account_id
   AND (json_extract(p.payload,'$.renewalId')=r.id OR json_extract(p.payload,'$.renewalId') IS NULL AND x.renewal_date=json_extract(r.document,'$.renewalDate'))
   ORDER BY x.outcome='deferred',json_extract(p.payload,'$.renewalId') IS NULL,x.recorded_at DESC,x.id LIMIT 1)
  LEFT JOIN buoy_decision_outcomes o ON o.decision_id=d.id ORDER BY json_extract(r.document,'$.renewalDate'),r.id`),
 // Every recorded answer with the last day of the terms it is about, the furthest day first and a final answer before a deferral.
 outcomes:list(`SELECT d.account_id AS accountId,COALESCE(o.outcome,d.outcome) AS outcome,d.renewal_date AS accountDate,${DECISION_DATE} AS endsOn
  FROM buoy_decisions d LEFT JOIN buoy_decision_outcomes o ON o.decision_id=d.id LEFT JOIN buoy_proposals p ON p.id=d.proposal_id LEFT JOIN buoy_renewals r ON r.id=json_extract(p.payload,'$.renewalId')
   LEFT JOIN (${PRIOR_DEFERRALS}) wait ON wait.record_id=r.id AND d.outcome='deferred'
  ORDER BY endsOn DESC,d.outcome='deferred',d.recorded_at DESC,d.id`),
 tasks:list(`SELECT t.id,t.account_id AS accountId,t.title,t.due_date AS dueOn,${person('t.owner_id')} AS owner,t.completed_at AS completedAt,t.outcome,t.evidence
  FROM buoy_tasks t ORDER BY t.due_date,t.id`),
 people:list(`SELECT p.id,p.name,m.account_id AS accountId,json_extract(v.document,'$.email') AS email,
  EXISTS(SELECT 1 FROM buoy_outreach o WHERE o.contact_id=p.id AND o.response='stop')
   OR EXISTS(SELECT 1 FROM buoy_delegated_plays d WHERE d.contact_id=p.id AND d.response='stop')
   OR EXISTS(SELECT 1 FROM buoy_mail_optouts x WHERE x.contact_id=p.id) AS stopped
  FROM buoy_customer_people p JOIN buoy_customer_memberships m ON m.person_id=p.id LEFT JOIN buoy_customer_values v ON v.person_id=p.id
  WHERE p.kind='contact' ORDER BY m.account_id,p.name`),
 stops:list(STOPS_SQL),
 yes:list(YES_SQL),
 surveyStops:list('SELECT key FROM buoy_survey_stops'),
 judgements:list(`SELECT account_id AS accountId,recorded_at AS at,rating,reason,recorded_by AS by FROM buoy_sentiments ORDER BY recorded_at,id`),
 handovers:list(`SELECT account_id AS accountId,recorded_at AS at,note,${person('from_id')} AS giver,${person('to_id')} AS taker FROM buoy_handovers ORDER BY recorded_at,id`),
 // What was done for each customer who asked for contact, also for an earlier request of the same message.
 answers:list(`SELECT account_id AS accountId,answered_at AS at,done,answered_by AS by FROM buoy_contact_answers ORDER BY answered_at,id`),
 messages:list(`SELECT r.account_id AS accountId,o.requested_at AS requestedAt,'Renewal '||o.template AS message,p.name AS person,o.route,o.status,o.reason,o.response,o.responded_at AS respondedAt,${dealtWith('o.id','o')} AS dealtWithAt
  FROM buoy_outreach o JOIN buoy_renewals r ON ${messageOf('r.id')} LEFT JOIN buoy_customer_people p ON p.id=o.contact_id
  UNION ALL SELECT r.account_id,d.requested_at,'Playbook message',p.name,d.route,d.status,d.reason,d.response,d.responded_at,${dealtWith('d.delivery_id','d')}
  FROM buoy_delegated_plays d JOIN buoy_playbook_runs r ON r.id=d.run_id LEFT JOIN buoy_customer_people p ON p.id=d.contact_id WHERE d.delivery_id IS NOT NULL ORDER BY 2`),
}

/** Only terms in force count as income, by the rule the reports use. Corrected and restated versions are replaced, whatever their days. */
function contractStates(versions:{id:string;accountId:string;recordedAt:string;last:number;contract:ConfirmedContract}[],on:string){
 const states=new Map<string,string>(),byAccount=new Map<string,typeof versions>()
 for(const version of versions)byAccount.set(version.accountId,[...byAccount.get(version.accountId)??[],version])
 for(const terms of byAccount.values()){
  const {current}=termsOn(terms,on,ANY_CONFIRMATION)
  for(const version of standingTerms(terms)){
   const {contractStart,contractEnd}=version.contract
   states.set(version.id,contractStart>on?'not started':contractEnd<on?'ended':version===current?'in force':'replaced')
  }
 }
 return states
}

export async function companyRecords(db:D1Database){
 const names=Object.keys(reads) as (keyof typeof reads)[]
 const rows=Object.fromEntries(await Promise.all(names.map(async name=>[name,await reads[name](db)]))) as Record<keyof typeof reads,Row[]>
 const accounts=rows.accounts.map(({document,owner,ownerEmail})=>({...JSON.parse(document!) as Account,owner,ownerEmail}))
 const versions=rows.contracts.map(row=>({id:row.id!,accountId:row.accountId!,recordedAt:row.recordedAt!,last:Number(row.last),contract:JSON.parse(row.document!) as ConfirmedContract})),states=contractStates(versions,today())
 return {...rows,accounts,named:new Map(accounts.map(account=>[account.id,account.name])),stops:new Set(rows.stops.map(row=>row.hash!)),yes:new Set(rows.yes.map(row=>row.hash!)),surveyStops:new Set(rows.surveyStops.map(row=>row.key!)),
  contracts:versions.map(version=>({...version,state:states.get(version.id)??'replaced'})),
  renewals:rows.renewals.map(({accountId,reason,evidence,answer,answeredAt,document,paperwork})=>({accountId,reason,evidence,answer,answeredAt,term:JSON.parse(document!) as Term,paperwork:(paperwork?JSON.parse(paperwork):{}) as RenewalPaperwork}))}
}
export type CompanyRecords=Awaited<ReturnType<typeof companyRecords>>
interface Term extends Pairing {sourceKind?:string;sourceSubscriptionId?:string;contractStart:string;renewalDate:string;currency:string;expectedArrMinor:number;forecast:string;riskReasons:string[];outcome:string|null;resultArrMinor:number|null;approvedAt:string|null}
