import type {Bindings} from '../../auth.server'
import type {StandingGuard} from '../../modules/agent-door/index.ts'
import {accountAudit} from '../audit-records'
import type {RenewalPaperwork} from '../revenue/types'
import {authority,guard,id,insist,now,Problem,stmt,type Actor} from '../core'
import {fillEmailDraft,type EmailTemplate} from '../play/email-drafts'
import {accountStop,mailChannel,outcomeName,outreachRoute,recipientCheck,recipientNow,routeView,shownMessage,type Outcome,type Recipient} from './mail'
import {messageOf,namedBy} from './joined'
import {OFFER_LEFT,namesOffer,offerValues} from './offer-fields'
import type {Renewal} from '../renewals'
import {letterLink,TOGETHER_PATH} from '../renewals/judged'
import {nextStepFor,saveOutcome} from './refusals'
import {receiver,templates,type Template} from './receiver'
import {giveBack,makeRoom,messagesAbout,noneSent,secondCheck} from './turns'

// Nobody has answered this renewal of the current contract, and nobody there asked for no more messages.
const unanswered=`json_extract(r.document,'$.outcome') IS NULL
 AND json_extract(r.document,'$.renewalDate')>=?
 AND NOT EXISTS(SELECT 1 FROM buoy_decisions d JOIN buoy_proposals p ON p.id=d.proposal_id
   WHERE d.account_id=r.account_id AND d.outcome IN ('renewed','churned')
   AND d.renewal_date=json_extract(r.document,'$.renewalDate') AND json_extract(p.payload,'$.renewalId') IS NULL)
 AND NOT EXISTS(SELECT 1 FROM buoy_outreach o JOIN buoy_renewals past ON ${messageOf('past.id')}
   WHERE past.account_id=r.account_id AND o.response='stop')
 AND NOT EXISTS(SELECT 1 FROM buoy_delegated_plays d JOIN buoy_playbook_runs p ON p.id=d.run_id
   WHERE p.account_id=r.account_id AND d.response='stop')`
const current=`JOIN buoy_recurring_contract_current c ON c.account_id=r.account_id AND c.version_id=json_extract(r.document,'$.sourceVersionId')`
export const stillOpen=`SELECT 1 FROM buoy_renewals r ${current} WHERE r.id=? AND r.revision=? AND ${unanswered}`

// Consent is manual, source-backed and held on the exact opportunity. Old
// opportunities stay readable after a new contract replaces the active one.
const permitted=`SELECT r.account_id AS accountId,p.id AS contactId,p.revision AS contactRevision,
  substr(json_extract(v.document,'$.renewal_outreach'),instr(json_extract(v.document,'$.renewal_outreach'),':')+1) AS template,json_extract(v.document,'$.renewal_outreach') AS permission FROM buoy_renewals r
 ${current}
 JOIN buoy_customer_memberships m ON m.account_id=r.account_id
 JOIN buoy_customer_people p ON p.id=m.person_id AND p.kind='contact'
 JOIN buoy_customer_values v ON v.person_id=p.id
 JOIN buoy_customer_value_sources s ON s.person_id=p.id AND s.field_key='renewal_outreach' AND s.account_id=r.account_id
 WHERE r.id=? AND r.revision=? AND substr(json_extract(v.document,'$.renewal_outreach'),instr(json_extract(v.document,'$.renewal_outreach'),':')+1) IN ('check-in','review')
 AND substr(json_extract(v.document,'$.renewal_outreach'),1,instr(json_extract(v.document,'$.renewal_outreach'),':')-1) IN (${namedBy('r.id')})
 AND (json_extract(r.document,'$.forecast')='at-risk' OR json_extract(r.paperwork,'$.offer.decision')='offer') AND ${unanswered}`

const eligible=`SELECT * FROM (${permitted}) WHERE contactRevision=? AND template=?`

type Permitted={accountId:string;contactId:string;permission:string}
const recipient=({accountId,contactId,permission}:Permitted):Recipient=>({accountId,contactId,field:'renewal_outreach',permission})

/** The kind of send this renewal's next message is. A second one is a kind of its own, so a yes to first ones never covers it. */
export const kinds={
 mail:{first:'buoy.outreach.mail',second:'buoy.outreach.mail-second'},
 receiver:{first:'buoy.outreach.receiver',second:'buoy.outreach.receiver-second'},
} as const
const kind=(route:keyof typeof kinds,other:unknown)=>kinds[route][other?'second':'first']
export async function outreachKind(env:Bindings,renewalId:string){
 const {route}=await outreachRoute(env,'renewals')
 return route==='none'?null:kind(route,(await messagesAbout(env.DB,renewalId)).other)
}

export async function outreachEvidence(env:Bindings,renewalId:string,revision:string){
 const db=env.DB,{turn,other,delivery,earlier}=await messagesAbout(db,renewalId),route=await outreachRoute(env,'renewals')
 const rows=!turn?[]:(await stmt(db,permitted,renewalId,revision,now().slice(0,10)).all<Permitted&{contactRevision:string;template:Template}>()).results
 const permissions=await Promise.all(rows.map(async row=>{
  const {template,contactRevision}=row
  const {reason,addressHash}=await recipientCheck(db,recipient(row),route.route==='mail'?'mail':'receiver')
  // What holds this person for good comes before what a saved offer or text would mend.
  const held=other&&(await secondCheck(db,other,{...row,addressHash})).blocked
  if(route.route!=='mail')return {template,contactRevision,...(held??reason?{blocked:held??reason}:{})}
  const approved=route.templates[template],text=approved?await merged(db,renewalId,row,approved):{missing:'The owner has not approved the '+template+' text.'},content='content' in text?text.content:null
  return {template,contactRevision,templateRevision:approved?.revision??null,subject:content?.subject??null,body:content?.body??null,
   blocked:held??('missing' in text?text.missing:reason)}
 }))
 return {route:routeView(route),delivery,
  // The other message about this renewal, and those of a renewal that became part of this one.
  ...(earlier.length?{earlierDeliveries:earlier}:{}),permissions,
  permit:{field:'renewal_outreach',values:templates.map(t=>renewalId+':'+t),...(route.route==='mail'?{addressField:'email'}:{}),
   page:env.AUTH_ORIGIN+'/app/renewals?renewal='+encodeURIComponent(renewalId)+'#renewal-permission',
   ...(route.route==='mail'?{letter:env.AUTH_ORIGIN+letterLink(renewalId),
    letterUse:'One page for one answer, for the owner only: they read the offer, the person, the sum and every word there, and one press saves the offer, records the permission and sends the message. Fill in the link and give it to them. Add &quantities= with one line for each product, such as 10 x Workspace, and &firstDay= only when they differ from the running contract. Nothing is saved or sent until they press, and you need no approval of your own.'}:{}),
   together:env.AUTH_ORIGIN+TOGETHER_PATH,
   togetherUse:'One page for several: the owner or an administrator reads each one, ticks what they mean, and one press answers all of those. As it stands, the link shows every prepared outcome that waits for a yes. For offers, add ? and the queries of the filled-in suggestOfferHref or letter links, without # and what follows it, joined with &. Each has to begin with its own renewal=. Give at most 40, and never the same renewal twice. The page shows 20 at a time, or 10 when a message goes with one of them. Only the owner can approve an offer with a message. Nothing is saved or sent until they press.',
   by:'Only staff can record permission: give them the link in page. It opens "Let Buoy write to someone about this renewal". Or they record it on a linked customer contact with this account as its source. The renewal must be forecast at-risk or have a saved offer of another term. After the first message a second one can go to another person there, with permission recorded since. Nobody gets two, and there is no third.'}}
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
 const row=await stmt(db,eligible,...params).first<Permitted>()
 if(row)return row
 const accountId=await stmt(db,'SELECT account_id AS id FROM buoy_renewals WHERE id=?',params[0]).first<string>('id'),said=accountId&&await accountStop(db,accountId)
 throw new Problem(409,said?'This customer asked for no more messages. '+said:'Renewal changed, closed or lacks current permission.')
}

/** Every check a message must pass, and what would leave. Nothing is claimed or sent yet. */
async function ready(env:Bindings,renewalId:string,revision:string,contactRevision:string,template:Template,templateRevision?:unknown){
 const db=env.DB,stamp=now(),deliveryId=id(),mail=await approvedText(env,template,templateRevision)
 const {turn,other,delivery}=await messagesAbout(db,renewalId),already='This renewal already has request '+delivery?.deliveryId+' with status '+delivery?.status+'. It is never repeated. '
 insist(turn,already+'It was the second message, and there is no third. Read the renewal resource.',409)
 const params=[renewalId,revision,stamp.slice(0,10),contactRevision,template]
 const row=await permission(db,params),route=mail?'mail' as const:'receiver' as const
 const to=await recipientNow(env,recipient(row),route),second=other&&await secondCheck(db,other,{...row,addressHash:to.addressHash})
 insist(!second?.blocked,already+second?.blocked+' Read the renewal resource.',409)
 insist(!to.blocked,to.reason??'',409)
 const names=await parties(db,renewalId,row),text=mail&&filled(mail.approved,names)
 if(text&&'missing' in text)throw new Problem(409,text.missing)
 const content=text?.content??null
 const channel=content?await mailChannel(env,to.email!,deliveryId,content):await receiver(env)
 return {stamp,deliveryId,mail,params,row,route,to,names,content,channel,other,second}
}

/** What a person reads before a yes. A message that cannot go is refused here, before anybody is asked. */
export async function outreachPreview(...input:Parameters<typeof ready>){
 const {row,names,content,to,other}=await ready(...input)
 return {contactId:row.contactId,account:names.account,contact:names.contact,
  first:other&&{contactId:other.contactId,contact:other.contact,day:other.requestedAt.slice(0,10),status:outcomeName(other.status,other.route)},
  mail:content?{to:to.email!,text:shownMessage(content,true)}:null}
}

export async function sendOutreach(env:Bindings,actor:Actor,renewalId:string,revision:string,contactRevision:string,template:Template,templateRevision?:unknown,standing?:StandingGuard){
 const db=env.DB,{stamp,deliveryId,mail,params,row,route,to,channel,other,second}=await ready(env,renewalId,revision,contactRevision,template,templateRevision)
 // The unique term claim survives a crash or a different operation key.
 // Never automatically repeat an ambiguous external effect.
 await db.batch([
  authority(db,actor,false,'outreach.send'),guard(db,`EXISTS(${eligible})`,...params),
  // A lasting yes taken back, or a Stop, that lands first ends this send here. So does a yes to the other kind.
  ...(standing?[guard(db,standing.sql,...standing.values),guard(db,'EXISTS(SELECT 1 FROM agent_door_standing_approvals WHERE id=? AND surface=?)',standing.standing,kind(route,other))]:[]),
  ...(mail?[mail.unchanged()]:[]),to.clear(),
  ...(second?[second.clear()]:[]),noneSent(db,renewalId,other),...makeRoom(db,renewalId,other),
  stmt(db,`INSERT INTO buoy_outreach(id,renewal_id,renewal_revision,template,requested_at,reply_hash,status,route,contact_id,address_hash)
    VALUES(?,?,?,?,?,?,'unconfirmed',?,?,?) ON CONFLICT(renewal_id) DO UPDATE SET id=excluded.id,renewal_revision=excluded.renewal_revision,
    template=excluded.template,requested_at=excluded.requested_at,reply_hash=excluded.reply_hash,status=excluded.status,route=excluded.route,
    contact_id=excluded.contact_id,address_hash=excluded.address_hash,reason=NULL WHERE buoy_outreach.route='mail' AND buoy_outreach.status='http-error' AND buoy_outreach.response IS NULL`,
   deliveryId,renewalId,revision,template,stamp,channel.replyHash,route,row.contactId,to.addressHash),
  guard(db,'EXISTS(SELECT 1 FROM buoy_outreach WHERE id=?)',deliveryId),
  ...accountAudit(db,actor,row.accountId,'outreach.requested',mail?'By mail, '+template+' text '+mail.approved.revision:''),stmt(db,'DELETE FROM buoy_assertions'),
 ])
 const {status,reason,later}:Outcome=await channel.send({deliveryId,renewalId,accountId:row.accountId,contactId:row.contactId,template})
 await saveOutcome(db,[stmt(db,'UPDATE buoy_outreach SET status=?,reason=? WHERE id=?',status,reason,deliveryId),...giveBack(db,deliveryId,other)])
 // The message is the evidence that the offer went out. Until somebody records it, the renewal reads as never offered.
 const outcome=outcomeName(status,route),next=outcome==='accepted'&&mail&&namesOffer(mail.approved)?OFFER_LEFT:nextStepFor(outcome,route,reason)
 // A sending limit ends by itself. Any other refusal needs somebody to act.
 return {refused:outcome==='refused'&&!later,result:{deliveryId,renewalId,template,route,status:outcome,...(reason?{reason}:{}),...(next?{next}:{})}}
}

const merged=async(db:D1Database,renewalId:string,row:{contactId:string},text:EmailTemplate)=>filled(text,await parties(db,renewalId,row))
type Parties=Awaited<ReturnType<typeof parties>>
// The words, or why this text cannot be filled in. An offer saved before the dates were corrected counts as none.
function filled(text:EmailTemplate,{account,terms,contact,paperwork,moved}:Parties):{content:EmailTemplate}|{missing:string}{
 const given=offerValues(text,moved?undefined:(paperwork?JSON.parse(paperwork) as RenewalPaperwork:{}).offer,terms)
 return 'missing' in given?given:{content:fillEmailDraft(text,{name:account,renewalDate:terms.renewalDate},{name:contact},given.values)}
}
/** A renewal that took corrected dates after its offer was saved: the offer still states a day of the old ones. */
export const movedSinceOffer=`EXISTS(SELECT 1 FROM buoy_renewal_history h WHERE h.record_id=r.id AND h.field_key IN ('source','joined') AND h.recorded_at>=json_extract(r.paperwork,'$.offer.confirmedAt')
 AND (h.field_key='source' OR json_extract(h.old_value,'$.paperwork.offer.confirmedAt')=json_extract(r.paperwork,'$.offer.confirmedAt'))
 AND json_extract(h.old_value,'$.renewalDate')<>json_extract(h.new_value,'$.renewalDate'))`
async function parties(db:D1Database,renewalId:string,{contactId}:{contactId:string}){
 const row=await stmt(db,`SELECT json_extract(a.document,'$.name') AS account,r.document,p.name AS contact,r.paperwork,${movedSinceOffer} AS moved
  FROM buoy_renewals r JOIN buoy_accounts a ON a.id=r.account_id JOIN buoy_customer_people p ON p.id=? WHERE r.id=?`,contactId,renewalId)
  .first<{account:string;document:string;contact:string;paperwork:string|null;moved:number}>()
 insist(row,'Renewal changed, closed or lacks current permission.',409)
 return {...row,terms:JSON.parse(row.document) as Renewal}
}
