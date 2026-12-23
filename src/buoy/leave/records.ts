import type {Account} from '../health'
import type {ConfirmedContract,RenewalPaperwork} from '../revenue/types'
import {today} from '../sentiment'

export type Row=Record<string,string|null>
const list=(sql:string)=>(db:D1Database)=>db.prepare(sql).all<Row>().then(({results})=>results)
const person=(id:string)=>`(SELECT display_name FROM oa_operators WHERE id=${id})`

const reads={
 accounts:list(`SELECT a.id,a.document,p.display_name AS owner,p.email AS ownerEmail FROM buoy_accounts a
  LEFT JOIN buoy_account_owners o ON o.account_id=a.id LEFT JOIN oa_operators p ON p.id=o.owner_id ORDER BY a.id`),
 contracts:list(`SELECT v.account_id AS accountId,v.document,v.source_kind AS sourceKind,v.recorded_at AS recordedAt,c.version_id IS NOT NULL AS latest
  FROM buoy_recurring_contract_versions v LEFT JOIN buoy_recurring_contract_current c ON c.account_id=v.account_id AND c.version_id=v.id ORDER BY v.account_id,v.recorded_at,v.id`),
 renewals:list(`SELECT r.account_id AS accountId,r.document,r.paperwork,d.reason,d.evidence FROM buoy_renewals r
  LEFT JOIN buoy_proposals p ON p.account_id=r.account_id AND p.kind='renewal' AND p.status='approved' AND json_extract(p.payload,'$.renewalId')=r.id
  LEFT JOIN buoy_decisions d ON d.proposal_id=p.id ORDER BY json_extract(r.document,'$.renewalDate'),r.id,d.recorded_at`),
 tasks:list(`SELECT t.id,t.account_id AS accountId,t.title,t.due_date AS dueOn,${person('t.owner_id')} AS owner,t.completed_at AS completedAt,t.outcome,t.evidence
  FROM buoy_tasks t ORDER BY t.due_date,t.id`),
 people:list(`SELECT p.id,p.name,m.account_id AS accountId,json_extract(v.document,'$.email') AS email,
  EXISTS(SELECT 1 FROM buoy_outreach o WHERE o.contact_id=p.id AND o.response='stop')
   OR EXISTS(SELECT 1 FROM buoy_delegated_plays d WHERE d.contact_id=p.id AND d.response='stop') AS stopped
  FROM buoy_customer_people p JOIN buoy_customer_memberships m ON m.person_id=p.id LEFT JOIN buoy_customer_values v ON v.person_id=p.id
  WHERE p.kind='contact' ORDER BY m.account_id,p.name`),
 stops:list(`SELECT address_hash AS hash FROM buoy_mail_optouts UNION SELECT address_hash FROM buoy_outreach WHERE response='stop' AND address_hash IS NOT NULL
  UNION SELECT address_hash FROM buoy_delegated_plays WHERE response='stop' AND address_hash IS NOT NULL`),
 judgements:list(`SELECT account_id AS accountId,recorded_at AS at,rating,reason,recorded_by AS by FROM buoy_sentiments ORDER BY recorded_at,id`),
 handovers:list(`SELECT account_id AS accountId,recorded_at AS at,note,${person('from_id')} AS giver,${person('to_id')} AS taker FROM buoy_handovers ORDER BY recorded_at,id`),
 messages:list(`SELECT r.account_id AS accountId,o.requested_at AS requestedAt,'Renewal '||o.template AS message,p.name AS person,o.route,o.status,o.reason,o.response,o.responded_at AS respondedAt
  FROM buoy_outreach o JOIN buoy_renewals r ON r.id=o.renewal_id LEFT JOIN buoy_customer_people p ON p.id=o.contact_id
  UNION ALL SELECT r.account_id,d.requested_at,'Playbook message',p.name,d.route,d.status,d.reason,d.response,d.responded_at
  FROM buoy_delegated_plays d JOIN buoy_playbook_runs r ON r.id=d.run_id LEFT JOIN buoy_customer_people p ON p.id=d.contact_id WHERE d.delivery_id IS NOT NULL ORDER BY 2`),
}

/** Only terms in force count as income. A corrected version of the same days is replaced. */
const contractState=({contractStart,contractEnd}:ConfirmedContract,latest:boolean,on:string)=>
 contractStart>on?'not started':contractEnd<on?'ended':latest?'in force':'replaced'

export async function companyRecords(db:D1Database){
 const names=Object.keys(reads) as (keyof typeof reads)[]
 const rows=Object.fromEntries(await Promise.all(names.map(async name=>[name,await reads[name](db)]))) as Record<keyof typeof reads,Row[]>
 const accounts=rows.accounts.map(({document,owner,ownerEmail})=>({...JSON.parse(document!) as Account,owner,ownerEmail}))
 return {...rows,accounts,named:new Map(accounts.map(account=>[account.id,account.name])),stops:new Set(rows.stops.map(row=>row.hash!)),
  contracts:rows.contracts.map(({accountId,latest,recordedAt,document})=>{
   const contract=JSON.parse(document!) as ConfirmedContract
   return {accountId,recordedAt,contract,state:contractState(contract,!!latest,today())}
  }),
  renewals:rows.renewals.map(({accountId,reason,evidence,document,paperwork})=>({accountId,reason,evidence,term:JSON.parse(document!) as Term,paperwork:(paperwork?JSON.parse(paperwork):{}) as RenewalPaperwork}))}
}
export type CompanyRecords=Awaited<ReturnType<typeof companyRecords>>
interface Term {contractStart:string;renewalDate:string;currency:string;expectedArrMinor:number;forecast:string;riskReasons:string[];outcome:string|null;resultArrMinor:number|null;approvedAt:string|null}
