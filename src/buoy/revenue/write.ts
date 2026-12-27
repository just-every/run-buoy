import {commitPrivateTasks,type ApprovalBatch} from '../private-task'
import {accountAuthority} from '../door/authority'
import {accountAudit,identity} from '../audit-records'
import {authority,guard,id,insist,now,object,requirePerson,stmt,text,type Actor} from '../core'
import {namedTerms,recordedTerms} from './change'
import {confirmedContract,calculateRevenue,statedBy} from './model'
import {standingTerms} from './terms'
import type {ConfirmedContract} from './types'
import {confirmedYear} from './year'

/** What adds these terms to an account's record. The caller's batch brings authority, the account revision and the audit. No actor only checks. */
export async function contractWrites(db:D1Database,actor:Actor|null,accountId:string,contract:ConfirmedContract,stamp=now()){
 const prior=await stmt(db,'SELECT version_id AS versionId FROM buoy_recurring_contract_current WHERE account_id=?',accountId).first<{versionId:string}>()
 const source=await stmt(db,"SELECT id FROM buoy_recurring_contract_versions WHERE account_id=? AND source_kind<>'person-confirmed' LIMIT 1",accountId).first()
 insist(!source,'Provider revenue records exist. A source authority policy is required before entering manual recurring terms.',409)
 const versionId=id(),contractRevision=id(),recordedBy=actor?identity(actor):''
 return {versionId,contractRevision,recordedBy,sourceKind:statedBy('person-confirmed',recordedBy),writes:[
  guard(db,'(SELECT version_id FROM buoy_recurring_contract_current WHERE account_id=?) IS ?',accountId,prior?.versionId??null),
  // Future provider ingestion must retain its source kind here; absent a real
  // IDENTITY-001 policy, manual terms must never overwrite provider records.
  guard(db,"NOT EXISTS(SELECT 1 FROM buoy_recurring_contract_versions WHERE account_id=? AND source_kind<>'person-confirmed')",accountId),
  stmt(db,'INSERT INTO buoy_recurring_contract_versions(id,account_id,revision,source_kind,document,recorded_by,recorded_at) VALUES(?,?,?,?,?,?,?)',versionId,accountId,contractRevision,'person-confirmed',JSON.stringify(contract),recordedBy,stamp),
  stmt(db,'INSERT INTO buoy_recurring_contract_current(account_id,version_id) VALUES(?,?) ON CONFLICT(account_id) DO UPDATE SET version_id=excluded.version_id',accountId,versionId),
  // A deferred renewal keeps the exact paper it was approved on. Expire
  // old offer forms even though generation does not rewrite that document.
  stmt(db,`UPDATE buoy_renewals SET revision=lower(hex(randomblob(16))) WHERE account_id=?
   AND json_extract(document,'$.sourceKind') IS NULL AND json_extract(document,'$.outcome')='deferred'`,accountId),
 ]}
}

export async function saveContract(db:D1Database,actor:Actor,accountId:string,input:Record<string,unknown>,approvalBatch?:ApprovalBatch){
 if(!actor.door)requirePerson(actor)
 const body=object(input);insist(Object.keys(body).every(key=>['revision','contract','datesConfirmed'].includes(key)),'Unsupported recurring contract save property.')
 const revision=text(body.revision,'Account revision',200),contract=confirmedContract(body.contract),stamp=now()
 const prior=await stmt(db,"SELECT revision,json_extract(document,'$.renewalDate') AS renewalDate FROM buoy_accounts WHERE id=?",accountId).first<{revision:string;renewalDate:string}>()
 insist(prior,'Account not found.',404)
 insist(prior.revision===revision,'Account changed. Reload before saving recurring terms.',409)
 const versions=await recordedTerms(db,accountId)
 namedTerms(versions,contract)
 confirmedYear(body.datesConfirmed,standingTerms(versions).map(v=>v.contract),prior.renewalDate,contract,stamp.slice(0,10))
 const {writes,versionId,contractRevision,recordedBy,sourceKind}=await contractWrites(db,actor,accountId,contract,stamp),nextRevision=id()
 await commitPrivateTasks(db,approvalBatch,[...(actor.door?accountAuthority(db,actor,'account.contract',accountId,revision):[authority(db,actor,true)]),
  guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?)',accountId,revision),
  ...writes,
  // Pending approvals and other editors must observe the new source revision.
  stmt(db,'UPDATE buoy_accounts SET revision=? WHERE id=?',nextRevision,accountId),
  ...accountAudit(db,actor,accountId,'revenue.contract-confirmed'),stmt(db,'DELETE FROM buoy_assertions')])
 return {accountId,revision:nextRevision,versionId,contractRevision,contract,sourceKind,recordedBy,recordedAt:stamp,revenue:calculateRevenue(contract,stamp.slice(0,10),sourceKind)}
}
