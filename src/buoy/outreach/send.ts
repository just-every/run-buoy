import type {Bindings} from '../../auth.server'
import {accountAudit} from '../audit-records'
import {authority,guard,id,insist,now,stmt,type Actor} from '../core'
import {fillEmailDraft,type EmailTemplate} from '../play/email-drafts'
import {blockedReasons,mailChannel,outcomeName,outreachRoute,recipientCheck,routeView,type Recipient} from './mail'
import {nextStepFor} from './refusals'
import {receiver,templates,type Template} from './receiver'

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

// The mail service's own refusal proves nothing was sent. Only that leaves
// the opportunity open to a fresh request. Every other outcome is final.
const reopened=`route='mail' AND status='http-error' AND response IS NULL`
type Sent={deliveryId:string;template:Template;route:string;status:string;reason:string|null;requestedAt:string;response:string|null;respondedAt:string|null;open:number}
const sent=async(db:D1Database,renewalId:string)=>{
 const row=await stmt(db,`SELECT id AS deliveryId,template,route,status,reason,requested_at AS requestedAt,response,responded_at AS respondedAt,${reopened} AS open
  FROM buoy_outreach WHERE renewal_id=?`,renewalId).first<Sent>()
 if(!row)return null
 const {open,...delivery}=row
 const status=outcomeName(row.status,row.route)
 return {open:!!open,delivery:{...delivery,status,next:nextStepFor(status,row.route,row.reason)}}
}
const recipient=(renewalId:string,template:string,row:{accountId:string;contactId:string}):Recipient=>
 ({accountId:row.accountId,contactId:row.contactId,field:'renewal_outreach',permission:renewalId+':'+template})

export async function outreachEvidence(env:Bindings,renewalId:string,revision:string){
 const db=env.DB,prior=await sent(db,renewalId),route=await outreachRoute(env,'renewals')
 const rows=prior&&!prior.open?[]:(await stmt(db,permitted,renewalId,revision,now().slice(0,10)).all<{accountId:string;contactId:string;contactRevision:string;template:Template}>()).results
 const permissions=await Promise.all(rows.map(async row=>{
  const {template,contactRevision}=row
  const {blocked:reason}=await recipientCheck(db,recipient(renewalId,template,row),route.route==='mail'?'mail':'receiver')
  if(route.route!=='mail')return {template,contactRevision,...(reason?{blocked:blockedReasons[reason]}:{})}
  const approved=route.templates[template],text=approved?await merged(db,renewalId,row,approved):null
  return {template,contactRevision,templateRevision:approved?.revision??null,subject:text?.subject??null,body:text?.body??null,
   blocked:!approved?'The owner has not approved the '+template+' text.':reason?blockedReasons[reason]:null}
 }))
 return {route:routeView(route),delivery:prior?.delivery??null,permissions,
  permit:{field:'renewal_outreach',values:templates.map(t=>renewalId+':'+t),...(route.route==='mail'?{addressField:'email'}:{}),
   by:'Only staff can record permission, on a linked customer contact with this account as its source. The renewal must be forecast at-risk.'}}
}

async function approvedText(env:Bindings,template:Template,revision:unknown){
 const route=await outreachRoute(env,'renewals')
 insist(route.ready,route.reason??'',409)
 if(route.route!=='mail'){
  insist(revision===undefined,'The route changed. Read the renewal resource again.',409)
  return null
 }
 const approved=route.templates[template]
 insist(approved,'The owner has not approved the '+template+' text.',409)
 insist(approved.revision===revision,'Read the renewal resource again and pass its current templateRevision with the approved text.',409)
 return {approved,unchanged:route.unchanged}
}

const permission=async(db:D1Database,params:unknown[])=>{
 const row=await stmt(db,eligible,...params).first<{accountId:string;contactId:string}>()
 insist(row,'Renewal changed, closed or lacks current permission.',409)
 return row
}

/** What an approver reads and binds on the mail route: the contact and the exact words. */
export async function outreachPreview(env:Bindings,renewalId:string,revision:string,contactRevision:string,template:Template,templateRevision?:unknown){
 const mail=await approvedText(env,template,templateRevision)
 if(!mail)return null
 const row=await permission(env.DB,[renewalId,revision,now().slice(0,10),contactRevision,template])
 return {contactId:row.contactId,...await merged(env.DB,renewalId,row,mail.approved)}
}

export async function sendOutreach(env:Bindings,actor:Actor,renewalId:string,revision:string,contactRevision:string,template:Template,templateRevision?:unknown){
 const db=env.DB,stamp=now(),deliveryId=id(),mail=await approvedText(env,template,templateRevision)
 const prior=await sent(db,renewalId)
 insist(!prior||prior.open,'This renewal already has request '+prior?.delivery.deliveryId+' with status '+prior?.delivery.status+'. It is never repeated. Read the renewal resource.',409)
 const params=[renewalId,revision,stamp.slice(0,10),contactRevision,template]
 const row=await permission(db,params),route=mail?'mail':'receiver'
 const to=await recipientCheck(db,recipient(renewalId,template,row),route)
 insist(!to.blocked,blockedReasons[to.blocked??''],409)
 const channel=mail?await mailChannel(env,to.email!,deliveryId,await merged(db,renewalId,row,mail.approved)):await receiver(env)
 // The unique term claim survives a crash or a different operation key.
 // Never automatically repeat an ambiguous external effect.
 await db.batch([
  authority(db,actor,false,'outreach.send'),guard(db,`EXISTS(${eligible})`,...params),
  ...(mail?[mail.unchanged()]:[]),to.clear(),
  stmt(db,`INSERT INTO buoy_outreach(id,renewal_id,renewal_revision,template,requested_at,reply_hash,status,route,contact_id,address_hash)
    VALUES(?,?,?,?,?,?,'unconfirmed',?,?,?) ON CONFLICT(renewal_id) DO UPDATE SET id=excluded.id,renewal_revision=excluded.renewal_revision,
    template=excluded.template,requested_at=excluded.requested_at,reply_hash=excluded.reply_hash,status=excluded.status,route=excluded.route,
    contact_id=excluded.contact_id,address_hash=excluded.address_hash,reason=NULL WHERE buoy_outreach.route='mail' AND buoy_outreach.status='http-error' AND buoy_outreach.response IS NULL`,
   deliveryId,renewalId,revision,template,stamp,channel.replyHash,route,row.contactId,to.addressHash),
  guard(db,'EXISTS(SELECT 1 FROM buoy_outreach WHERE id=?)',deliveryId),
  ...accountAudit(db,actor,row.accountId,'outreach.requested',mail?'By mail, '+template+' text '+mail.approved.revision:''),stmt(db,'DELETE FROM buoy_assertions'),
 ])
 const {status,reason}=await channel.send({deliveryId,renewalId,accountId:row.accountId,contactId:row.contactId,template})
 await stmt(db,'UPDATE buoy_outreach SET status=?,reason=? WHERE id=?',status,reason,deliveryId).run()
 const outcome=outcomeName(status,route),next=nextStepFor(outcome,route,reason)
 return {deliveryId,renewalId,template,route,status:outcome,...(reason?{reason}:{}),...(next?{next}:{})}
}

async function merged(db:D1Database,renewalId:string,{contactId}:{contactId:string},text:EmailTemplate){
 const row=await stmt(db,`SELECT json_extract(a.document,'$.name') AS account,json_extract(r.document,'$.renewalDate') AS renewalDate,p.name AS contact
  FROM buoy_renewals r JOIN buoy_accounts a ON a.id=r.account_id JOIN buoy_customer_people p ON p.id=? WHERE r.id=?`,contactId,renewalId)
  .first<{account:string;renewalDate:string;contact:string}>()
 insist(row,'Renewal changed, closed or lacks current permission.',409)
 return fillEmailDraft(text,{name:row.account,renewalDate:row.renewalDate},{name:row.contact})
}
