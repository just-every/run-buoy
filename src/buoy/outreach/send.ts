import type {Bindings} from '../../auth.server'
import {accountAudit} from '../audit-records'
import {authority,guard,id,insist,now,stmt,type Actor} from '../core'
import {receiver,type Template} from './receiver'

// Consent is manual, source-backed and held on the exact opportunity. Old
// opportunities stay readable after a new contract replaces the active one.
const permitted=`SELECT r.account_id AS accountId,p.id AS contactId,p.revision AS contactRevision,
  substr(json_extract(v.document,'$.renewal_outreach'),length(r.id)+2) AS template FROM buoy_renewals r
 JOIN buoy_recurring_contract_current c ON c.account_id=r.account_id AND c.version_id=json_extract(r.document,'$.sourceVersionId')
 JOIN buoy_customer_memberships m ON m.account_id=r.account_id
 JOIN buoy_customer_people p ON p.id=m.person_id AND p.kind='contact'
 JOIN buoy_customer_values v ON v.person_id=p.id
 JOIN buoy_customer_value_sources s ON s.person_id=p.id AND s.field_key='renewal_outreach' AND s.account_id=r.account_id
 WHERE r.id=? AND r.revision=? AND json_extract(v.document,'$.renewal_outreach') IN (r.id||':check-in',r.id||':review')
 AND json_extract(r.document,'$.forecast')='at-risk' AND json_extract(r.document,'$.outcome') IS NULL
 AND json_extract(r.document,'$.renewalDate')>=?
 AND NOT EXISTS(SELECT 1 FROM buoy_decisions d JOIN buoy_proposals p ON p.id=d.proposal_id
   WHERE d.account_id=r.account_id AND d.outcome IN ('renewed','churned')
   AND d.renewal_date=json_extract(r.document,'$.renewalDate') AND json_extract(p.payload,'$.renewalId') IS NULL)
 AND NOT EXISTS(SELECT 1 FROM buoy_outreach o JOIN buoy_renewals past ON past.id=o.renewal_id
   WHERE past.account_id=r.account_id AND o.response='stop')
 AND NOT EXISTS(SELECT 1 FROM buoy_delegated_plays d JOIN buoy_playbook_runs p ON p.id=d.run_id
   WHERE p.account_id=r.account_id AND d.response='stop')`

const eligible=`SELECT * FROM (${permitted}) WHERE contactRevision=? AND template=?`

export async function outreachEvidence(db:D1Database,renewalId:string,revision:string){
 const delivery=await stmt(db,`SELECT id AS deliveryId,template,status,requested_at AS requestedAt,response,responded_at AS respondedAt
  FROM buoy_outreach WHERE renewal_id=?`,renewalId).first()
 const permissions=delivery?[]:(await stmt(db,`SELECT template,contactRevision FROM (${permitted})`,renewalId,revision,now().slice(0,10)).all()).results
 return {delivery,permissions}
}

export async function sendOutreach(env:Bindings,actor:Actor,renewalId:string,revision:string,contactRevision:string,template:Template){
 const db=env.DB,channel=await receiver(env),stamp=now(),deliveryId=id()
 const params=[renewalId,revision,stamp.slice(0,10),contactRevision,template]
 const row=await stmt(db,eligible,...params).first<{accountId:string;contactId:string}>()
 insist(row,'Renewal changed, closed or lacks current permission.',409)
 // The unique term claim survives a crash or a different operation key.
 // Never automatically repeat an ambiguous external effect.
 await db.batch([
  authority(db,actor,false,'outreach.send'),guard(db,`EXISTS(${eligible})`,...params),
  stmt(db,`INSERT INTO buoy_outreach(id,renewal_id,renewal_revision,template,requested_at,reply_hash,status)
    VALUES(?,?,?,?,?,?,'unconfirmed')`,deliveryId,renewalId,revision,template,stamp,channel.replyHash),
  ...accountAudit(db,actor,row.accountId,'outreach.requested'),stmt(db,'DELETE FROM buoy_assertions'),
 ])
 const status=await channel.send({deliveryId,renewalId,accountId:row.accountId,contactId:row.contactId,template})
 await stmt(db,'UPDATE buoy_outreach SET status=? WHERE id=?',status,deliveryId).run()
 return {deliveryId,renewalId,template,status}
}
