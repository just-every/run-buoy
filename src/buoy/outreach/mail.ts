import type {Bindings} from '../../auth.server'
import {operatorMail} from '../../mail.server.mjs'
// @ts-expect-error The shared mail module has no declarations.
import {applyUnsubscribeHeaders as checkedMessage} from '../../modules/mail/index.mjs'
import {digest} from '../access'
import {auditIfChanged} from '../audit-records'
import {authority,guard,id,insist,now,object,Problem,requirePerson,stmt,type Actor} from '../core'
import {emailTemplate,type EmailTemplate} from '../play/email-drafts'
import {escape} from '../ui/html'
import {addresses,addressKey,nameKey} from '../migrate/addresses'
import {messageOf} from './joined'
import {offerFields} from './offer-fields'
import {nextStepFor} from './refusals'
import {playDestination,renewalDestination,templates,type Template} from './receiver'
import {askRelay,stopKeys,STOPS_HELD,stopWords} from './stops'

export type Purpose='renewals'|'playbooks'
export type Approved=EmailTemplate & {revision:string}
export interface OutreachMail {origin:string;renewals:boolean;playbooks:boolean;templates:Partial<Record<Template,Approved>>}
const key='outreach-mail'
const current=`(SELECT value FROM buoy_settings WHERE key='${key}')`
const off:Omit<OutreachMail,'origin'>={renewals:false,playbooks:false,templates:{}}

// The choice belongs to one installation address. A copy restored elsewhere
// keeps the wording but writes to nobody until its owner turns it on there.
async function saved(env:Bindings){
 const raw=await env.DB.prepare('SELECT '+current+' AS value').first<string|null>('value')
 const value=raw?JSON.parse(raw) as OutreachMail:{...off,origin:env.AUTH_ORIGIN}
 return {raw:raw??null,value:value.origin===env.AUTH_ORIGIN?value:{...value,renewals:false,playbooks:false}}
}

const problems:Record<string,string>={
 mail_off:'This installation has no mail service. Connect one in setup.',
 development_mail:'This is a local or demo installation. Its mail never leaves this computer.',
 mail_sender_missing:'The mail service has no sender address. Set MAIL_FROM.',
}
async function mailProblem(env:Bindings){
 if(env.RER_DEMO==='1'||env.AUTH_LOCAL==='true'||env.MAIL_PROVIDER==='development')return problems.development_mail
 if(!env.MAIL_PROVIDER||env.MAIL_PROVIDER==='none')return problems.mail_off
 if(!env.MAIL_FROM?.trim())return problems.mail_sender_missing
 // The module checks its settings before the message and both before any
 // request, so an empty message reports missing settings and cannot be sent.
 try{await operatorMail(env)!.send({} as Parameters<NonNullable<ReturnType<typeof operatorMail>>['send']>[0])}catch(error){
  const code=(error as {code?:string}).code
  if(code==='invalid_delivery_id')return null
  return 'The mail service settings are incomplete ('+(code??'unsupported_mail_provider')+').'
 }
 return null
}

export interface Route {route:'mail'|'receiver'|'none';ready:boolean;reason:string|null}
export async function outreachRoute(env:Bindings,purpose:Purpose){
 const {raw,value}=await saved(env)
 if(value[purpose]){
  const reason=await mailProblem(env)
  return {route:'mail' as const,ready:!reason,reason,templates:value.templates,
   unchanged:()=>guard(env.DB,current+' IS ?',raw)}
 }
 const receiver=purpose==='renewals'?renewalDestination(env):playDestination(env)
 // Without a working mail service the owner's switch cannot help, so say that first.
 const problem=receiver?null:await mailProblem(env)
 return {route:receiver?'receiver' as const:'none' as const,ready:!!receiver,
  reason:receiver?null:problem?'No route is on, and the owner cannot turn on sending yet. '+problem:'No route is on. The owner can turn on sending through this installation’s mail service under Renewals, Customer messages, or configure a receiver.',
  templates:value.templates,unchanged:()=>guard(env.DB,current+' IS ?',raw)}
}
export const routeView=({route,ready,reason}:Route):Route=>({route,ready,reason})

// Every recorded customer answer, whichever route or message it came from.
const answers=`SELECT r.account_id AS accountId,o.contact_id AS contactId,o.response,o.responded_at AS at
  FROM buoy_outreach o JOIN buoy_renewals r ON ${messageOf('r.id')} WHERE o.response IS NOT NULL
 UNION ALL SELECT p.account_id,d.contact_id,d.response,d.responded_at
  FROM buoy_delegated_plays d JOIN buoy_playbook_runs p ON p.id=d.run_id WHERE d.response IS NOT NULL`
const plain="lower(trim(json_extract(v.document,'$.email')))"
const address=`SELECT iif(instr(${plain},'<'),NULL,nullif(${plain},'')) FROM buoy_customer_values v
 JOIN buoy_customer_value_sources s ON s.person_id=v.person_id AND s.field_key='email' WHERE v.person_id=? AND s.account_id=?`
// An opt-out reaches the contact and the address on every account, whichever
// route carried it and even after that contact changes or is removed. A request
// moved in from the previous product also holds by name on its account.
const optedOut=`EXISTS(SELECT 1 FROM (${answers}) a LEFT JOIN buoy_customer_values v ON v.person_id=a.contactId
  WHERE a.response='stop' AND (a.accountId=? OR a.contactId=? OR ${plain}=?))
 OR EXISTS(SELECT 1 FROM buoy_mail_optouts x WHERE x.contact_id=? OR x.rowid IN (${STOPS_HELD}))`
// A reply uses up the permission it followed: a person records it again.
const blocked=`CASE WHEN ${optedOut} THEN 'opted-out'
 WHEN ? IS NULL THEN 'no-address'
 WHEN EXISTS(SELECT 1 FROM (${answers}) a WHERE a.response<>'stop' AND a.accountId=? AND a.at>=coalesce(
  (SELECT max(h.recorded_at) FROM buoy_customer_history h WHERE h.person_id=? AND h.field_key=? AND json_extract(h.new_value,'$')=?),'')) THEN 'already-replied' END`
const blockedReasons:Record<string,string>={
 'no-address':'Record the contact’s address, with nothing else, in the customer text field "email" with this account as its source.',
 'opted-out':'This customer asked for no more messages. Never write to them again.',
 'already-replied':'The customer answered after this permission was recorded. Check the account for open requests. Only clear and record permission again if the customer gave it again.',
}
export interface Recipient {accountId:string;contactId:string;field:'renewal_outreach'|'play_outreach';permission:string}
/** A receiver finds its own address, so only an opt-out holds that route here. `reason` says it in words. */
export async function recipientCheck(db:D1Database,{accountId,contactId,field,permission}:Recipient,route:'mail'|'receiver'){
 const {email,name,written}=(await stmt(db,`SELECT (${address}) AS email,(SELECT name FROM buoy_customer_people WHERE id=?) AS name,
  (SELECT json_extract(document,'$.email') FROM buoy_customer_values WHERE person_id=?) AS written`,contactId,accountId,contactId,contactId).first<{email:string|null;name:string|null;written:string|null}>())!
 const addressHash=email?addressKey(email):null,keys=[...stopKeys(written),...name===null?[]:[nameKey(accountId,name)]]
 const out=[accountId,contactId,email,contactId,JSON.stringify(keys)]
 const [held,params]=route==='mail'?[blocked,[...out,email,accountId,contactId,field,permission]]:[`CASE WHEN ${optedOut} THEN 'opted-out' END`,out]
 const holding=await stmt(db,'SELECT '+held+' AS reason',...params).first<string|null>('reason')
 const reason=holding&&[blockedReasons[holding],...holding==='opted-out'?[await stopWords(db,keys,contactId)??await accountStop(db,accountId)??'Nothing was sent.']:[],
  // An address with a name around it is still that person, and is a fault of its own.
  ...holding==='opted-out'&&route==='mail'&&written&&!email?[blockedReasons['no-address']]:[]].join(' ')
 return {email,addressHash,blocked:holding,reason,written,
  clear:()=>guard(db,`(${held}) IS NULL AND (${address}) IS ?`,...params,contactId,accountId,email)}
}
/** One stop holds every message to its account. */
export async function accountStop(db:D1Database,accountId:string){
 const at=await stmt(db,`SELECT min(at) AS at FROM (${answers}) WHERE accountId=? AND response='stop'`,accountId).first<string|null>('at')
 return at&&'Somebody at this customer said so on '+at.slice(0,10)+': Buoy, an answer to a message. Nothing was sent.'
}
/** What stops every letter to this contact, in words, whoever would send it. */
export const stopHold=async(db:D1Database,accountId:string,contactId:string)=>(await recipientCheck(db,{accountId,contactId,field:'play_outreach',permission:''},'receiver')).reason
/** The check right before a message leaves, for every route and caller. The company's relay is asked as well. */
export async function recipientNow(env:Bindings,recipient:Recipient,route:'mail'|'receiver'){
 const check=await recipientCheck(env.DB,recipient,route)
 if(check.blocked)return check
 for(const address of addresses(check.written)){
  const refused=await askRelay(env,address)
  if(refused)return refused==='stopped'?recipientCheck(env.DB,recipient,route):{...check,blocked:'opted-out',reason:refused}
 }
 return check
}

/** What would hold one playbook message now, before enrollment and before its step. */
export async function playDelivery(env:Bindings,accountId:string,contactId:string,versionId:string,stepId:string){
 const via=await outreachRoute(env,'playbooks')
 const {blocked,reason,email}=via.route==='none'?{blocked:null,reason:null,email:null}:await recipientCheck(env.DB,{accountId,contactId,field:'play_outreach',permission:versionId+':'+stepId},via.route)
 return {blocked,to:via.route==='mail'?email:null,delivery:{...routeView(via),...(via.ready&&blocked?{ready:false,reason}:{})}}
}

/** The whole text that leaves. An approver reads the same text, with words in place of the link. */
const mailText=({body}:EmailTemplate,link:string)=>body+'\n\n--\nTo ask us to get in touch, or to stop these messages, open:\n'+link+'\n'
export const shownMessage=(content:EmailTemplate,byMail:boolean)=>'Subject: '+content.subject+'\n\n'+
 (byMail?mailText(content,'[a private link, made when this message is sent]'):content.body)

/** Prepare one message before anything is claimed. Its private link carries the reply authority. */
export async function mailChannel(env:Bindings,to:string,deliveryId:string,content:EmailTemplate){
 const reply=id()+id(),url=env.AUTH_ORIGIN+'/outreach/'+reply
 const message={deliveryId,from:env.MAIL_FROM!,to:[to],subject:content.subject,
  text:mailText(content,url),
  html:'<p>'+escape(content.body).replaceAll('\n','<br>')+'</p><p><a href="'+escape(url)+'">Ask us to get in touch, or stop these messages</a></p>',
  headers:{'Auto-Submitted':'auto-generated'},unsubscribe:{url,oneClick:true}}
 try{checkedMessage(message,env.MAIL_PROVIDER)}catch(error){
  throw new Problem(409,'The mail service cannot carry this message ('+((error as {code?:string}).code??'invalid_message')+'). Check the contact’s address and the approved text.')
 }
 return {replyHash:await digest(reply),async send():Promise<Outcome>{
  // Past this point only the provider's own refusal proves nothing was sent.
  try{
   const {status,code,refusal}=await operatorMail(env)!.send(message) as {status:string;code?:string;refusal?:string}
   if(status==='accepted')return {status:'accepted',reason:null}
   if(status==='rejected'||status==='rate_limited')return {status:'http-error',reason:refusal??code??status,...(status==='rate_limited'?{later:true}:{})}
   return {status:'unconfirmed',reason:code??'provider_uncertain'}
  }catch{return {status:'unconfirmed',reason:'mail_interrupted'}}
 }}
}
/** `later`: the mail service took nothing for now, and the same message can go once its limit ends. */
export interface Outcome {status:'accepted'|'http-error'|'unconfirmed';reason:string|null;later?:boolean}
/** A receiver's HTTP error may have had an effect. A mail refusal had none. */
export const outcomeName=(status:string,route:string)=>route==='mail'&&status==='http-error'?'refused':status

export async function outreachSettings(env:Bindings,actor:Actor){
 requirePerson(actor)
 const {value}=await saved(env),{renewals,playbooks}=value
 const routes={renewals:routeView(await outreachRoute(env,'renewals')),playbooks:routeView(await outreachRoute(env,'playbooks'))}
 const deliveries=(await env.DB.prepare(`SELECT m.*,x.done,x.answered_at AS answeredAt FROM (
   SELECT o.id AS deliveryId,r.account_id AS accountId,'Renewal '||o.template AS message,o.route,o.status,o.reason,o.requested_at AS requestedAt,o.response,o.responded_at AS respondedAt
    FROM buoy_outreach o JOIN buoy_renewals r ON ${messageOf('r.id')}
   UNION ALL SELECT d.delivery_id,p.account_id,'Playbook message',d.route,d.status,d.reason,d.requested_at,d.response,d.responded_at
    FROM buoy_delegated_plays d JOIN buoy_playbook_runs p ON p.id=d.run_id WHERE d.delivery_id IS NOT NULL) m LEFT JOIN buoy_contact_answers x ON x.delivery_id=m.deliveryId AND x.asked_at=m.respondedAt AND m.response='replied'
  ORDER BY requestedAt DESC,deliveryId LIMIT 50`).all<Delivery>()).results
 return {mail:{renewals,playbooks,templates:value.templates},sender:env.MAIL_FROM??null,mailProblem:await mailProblem(env),routes,
  deliveries:deliveries.map(d=>{
   const status=outcomeName(d.status,d.route)
   return {...d,status,next:nextStepFor(status,d.route,d.reason)}
  })}
}
export interface Delivery {deliveryId:string;accountId:string;message:string;route:string;status:string;reason:string|null;requestedAt:string;response:string|null;respondedAt:string|null;done:string|null;answeredAt:string|null}
export type OutreachSettings=Awaited<ReturnType<typeof outreachSettings>>

/** The owner approves exact wording and turns each use on. Nothing else can. */
export async function saveOutreachMail(env:Bindings,actor:Actor,input:Record<string,unknown>){
 requirePerson(actor,true)
 insist(Object.keys(input).every(k=>['renewals','playbooks','templates'].includes(k))&&typeof input.renewals==='boolean'&&typeof input.playbooks==='boolean',
  'Set renewals and playbooks to true or false, with the approved templates.')
 const {renewals,playbooks}=input,given=object(input.templates),approved:OutreachMail['templates']={}
 insist(Object.keys(given).every(name=>templates.includes(name as Template)),'Approve check-in or review text only.')
 for(const name of templates){
  if(given[name]===undefined||given[name]===null)continue
  const text=emailTemplate(given[name],offerFields)
  insist(text.subject.length<=200,'Keep the subject to 200 characters.')
  approved[name]={...text,revision:(await digest(JSON.stringify([name,text.subject,text.body]))).slice(0,32)}
 }
 insist(!renewals||Object.keys(approved).length,'Approve the text of at least one renewal message before turning this on.')
 if(renewals||playbooks){
  const problem=await mailProblem(env)
  insist(!problem,problem??'',409)
 }
 const value:OutreachMail={origin:env.AUTH_ORIGIN,renewals,playbooks,templates:approved}
 await env.DB.batch([
  authority(env.DB,actor,true),guard(env.DB,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')",actor.id),
  stmt(env.DB,`INSERT INTO buoy_settings(key,value,updated_by,updated_at) VALUES('${key}',?,?,?)
   ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
   JSON.stringify(value),`person:${actor.id}:${actor.displayName}`,now()),
  auditIfChanged(env.DB,actor,'outreach.mail-changed','installation:outreach',
   `Renewal messages by mail ${renewals?'on':'off'}. Playbook messages by mail ${playbooks?'on':'off'}. Approved text ${Object.entries(approved).map(([name,t])=>name+' '+t.revision).join(', ')||'none'}.`),
  stmt(env.DB,'DELETE FROM buoy_assertions')])
 return outreachSettings(env,actor)
}
