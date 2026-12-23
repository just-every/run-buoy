import {guard,stmt} from '../core'
import {recordedAfterSql} from '../revenue/terms'
import type {RenewalPaperwork} from '../revenue/types'
import {localTime} from '../settings'
import type {Renewal} from './index'

// A retained opportunity can outlive its term or subscription. Check that its own
// version is still the last word on the customer's terms, with none corrected or agreed
// after it, and the live binding, without refreshing any billing data.
const source=`(
 (json_type(r.document,'$.sourceKind') IS NULL AND EXISTS(
  SELECT 1 FROM buoy_recurring_contract_versions c
  WHERE c.account_id=a.id AND c.id=json_extract(r.document,'$.sourceVersionId') AND NOT EXISTS(
   SELECT 1 FROM buoy_recurring_contract_versions n WHERE n.account_id=c.account_id
   AND CASE WHEN ${recordedAfterSql('n','c')} THEN json_extract(n.document,'$.corrects')=json_extract(c.document,'$.contractStart')
     OR json_extract(n.document,'$.contractEnd')>=json_extract(c.document,'$.contractStart')
    ELSE json_extract(n.document,'$.contractStart')>json_extract(c.document,'$.contractEnd') AND json_extract(n.document,'$.contractStart') IS NOT json_extract(c.document,'$.corrects') END)))
 OR (json_extract(r.document,'$.sourceKind')='stripe-test' AND EXISTS(
  SELECT 1 FROM buoy_billing_current p
  JOIN buoy_billing_snapshots v ON v.account_id=p.account_id AND v.id=p.snapshot_id
  JOIN buoy_billing_bindings m ON m.id=v.binding_id AND m.account_id=v.account_id
   AND m.connection_id=v.connection_id AND m.customer_id=v.customer_id
  JOIN buoy_connections c ON c.id=m.connection_id AND c.disconnected_at IS NULL
  JOIN buoy_connection_credentials k ON k.connection_id=c.id
  JOIN buoy_billing_settings b ON b.connection_id=c.id AND b.last_error IS NULL
  WHERE p.account_id=a.id AND p.snapshot_id=json_extract(r.document,'$.sourceVersionId')
   AND m.customer_id=json_extract(r.document,'$.sourceCustomerId')
   AND julianday(?) - julianday(substr(v.observed_at,1,10)) BETWEEN 0 AND b.stale_days))
)`

// The same predicate supplies the signed read hints, admission and the final
// batch guard. Neither assignment follows automatically from the other.
const assigned=`FROM buoy_renewals r JOIN buoy_accounts a ON a.id=r.account_id
 JOIN buoy_account_owners o ON o.account_id=a.id
 JOIN oa_operators u ON u.id=o.owner_id AND u.status='active'
 JOIN buoy_renewal_settings s ON s.singleton=1
 JOIN bs_settings b ON b.singleton=1 AND b.stopped=0
 JOIN agent_door_state d ON d.id=1 AND json_extract(d.envelope,'$.business')=json_extract(b.document,'$.business')
 WHERE r.id=? AND u.id=? AND json_extract(r.document,'$.ownerId')=u.id
 AND (u.role='owner' OR (u.role='admin' AND EXISTS(
  SELECT 1 FROM bs_team WHERE operator_id=u.id AND state IN ('active','invited')
  AND business_role='admin' AND business_id IS NOT NULL)))
 AND NOT EXISTS(SELECT 1 FROM buoy_away WHERE person_id=u.id AND ? BETWEEN starts_on AND ends_on)
 AND json_extract(r.document,'$.accountId')=a.id AND json_type(r.document,'$.outcome')='null'
 AND NOT EXISTS(SELECT 1 FROM buoy_decisions x JOIN buoy_proposals p ON p.id=x.proposal_id
  WHERE x.account_id=a.id AND x.renewal_date=json_extract(r.document,'$.renewalDate')
  AND json_extract(p.payload,'$.renewalId') IS NULL)
 AND ${source}`

type Row={document:string;paperwork:string|null;revision:string;accountRevision:string;settings:string;settingsRevision:string}
export async function assignedPipeline(db:D1Database,sponsorId:string,renewalId:string){
 const timing=await db.prepare("SELECT value FROM buoy_settings WHERE key='tasks'").first<string>('value')
 const at=new Date(),day=localTime(timing?JSON.parse(timing).timeZone:null,at).date
 const params=[renewalId,sponsorId,day,at.toISOString().slice(0,10)]
 const row=await stmt(db,`SELECT r.document,r.paperwork,r.revision,a.revision AS accountRevision,
  s.document AS settings,s.revision AS settingsRevision ${assigned}`,...params).first<Row>()
 if(!row)return null
 const {revision,accountRevision,settingsRevision}=row
 const stages=JSON.parse(row.settings).stages as string[]
 const prior=JSON.parse(row.document) as Renewal
 const fence=()=>guard(db,`EXISTS(SELECT 1 ${assigned}
  AND a.id=? AND json_extract(r.document,'$.sourceVersionId')=?
  AND r.revision=? AND a.revision=? AND s.revision=?
  AND (SELECT value FROM buoy_settings WHERE key='tasks') IS ?)`,
  ...params,prior.accountId,prior.sourceVersionId,revision,accountRevision,settingsRevision,timing)
 return {prior,paperwork:(row.paperwork?JSON.parse(row.paperwork):{}) as RenewalPaperwork,revision,accountRevision,settingsRevision,stages,fence}
}
