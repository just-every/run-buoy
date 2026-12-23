import type {Bindings} from '../../auth.server'
import {normalizeEmail} from '../../modules/operator-auth/index.mjs'
import {digest} from '../access'
import {accountAudit} from '../audit-records'
import {guard,id,insist,Problem,requirePerson,stmt,text,type Actor} from '../core'
import {stopKeys,stopWords} from '../outreach/stops'
import {advance,surveyFollowupPlan} from '../play/engine'
import {nativePerson} from '../roles/access'
import {recalculateScorecards} from '../scorecards'
import {surveyStopped} from './stops'
import type {SurveyResponse} from './types'
import {responseWrites} from './write'

const day=86400000
const sendInterval=90*day
const linkLifetime=7*day
const surveyName='Relationship survey'
const contactMembership=`SELECT 1 FROM buoy_customer_memberships m
 JOIN buoy_customer_people p ON p.id=m.person_id WHERE m.person_id=? AND m.account_id=? AND p.kind='contact'`
const recentSend='SELECT 1 FROM buoy_nps_invitations WHERE person_id=? AND sent_at>?'
const currentIssuer="SELECT 1 FROM oa_operators WHERE id=? AND version=? AND status='active' AND role IN ('owner','admin')"
const alreadyInvited='An NPS invitation was already sent to this contact within 90 days.'
export const localNps=(env:Bindings)=>env.AUTH_LOCAL==='true'&&env.MAIL_PROVIDER==='development'
export const npsPath=/^\/survey\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/
export const invitationHash=(env:Bindings,token:string)=>digest(JSON.stringify(['buoy-nps',env.SESSION_SECRET,token]))

export async function inviteContact(env:Bindings,actor:Actor,accountId:string,input:Record<string,unknown>){
 requirePerson(actor)
 insist(localNps(env),'NPS invitations are available in the local development outbox.',409)
 insist(Object.keys(input).every(key=>['personId','email','playbookId'].includes(key)),'Unsupported invitation property.')
 const personId=text(input.personId,'Contact',200),playbookId=text(input.playbookId,'Detractor playbook',100)
 let email:string
 try{email=normalizeEmail(input.email)}catch{throw new Problem(400,'Enter a valid recipient email address.')}
 const {DB:db}=env
 const issuer=await nativePerson(db,actor)
 const at=Date.now(),cutoff=at-sendInterval
 insist(await stmt(db,contactMembership,personId,accountId).first(),'Choose a contact currently linked to this account.',409)
 const said=await stopWords(db,stopKeys(email),personId)
 insist(!said,'This person asked for no more messages. '+said,409)
 insist(!await surveyStopped(db,personId,email),'This person asked for no surveys in the product used before Buoy. Nothing was sent.',409)
 insist(!await stmt(db,recentSend,personId,cutoff).first(),alreadyInvited,409)
 const enabledBook='SELECT revision FROM buoy_playbooks WHERE id=? AND enabled=1'
 const book=await stmt(db,enabledBook,playbookId).first<{revision:string}>()
 insist(book,'Choose an enabled detractor playbook.',409)

 const invitationId=id(),token=id(),tokenHash=await invitationHash(env,token)
 const url=new URL('/survey/'+token,env.AUTH_ORIGIN).href
 const message={deliveryId:invitationId,from:'surveys@localhost.test',to:[email],subject:'Buoy relationship survey',text:'How likely are you to recommend us? Open your one-time survey link within seven days.\n'+url}
 try{
  // Keep the throttle, audit and local mail capture in one D1 transaction.
  await db.batch([
   guard(db,`EXISTS(${currentIssuer})`,issuer.id,issuer.version),
   guard(db,`EXISTS(${contactMembership})`,personId,accountId),
   guard(db,`NOT EXISTS(${recentSend})`,personId,cutoff),
   guard(db,`EXISTS(${enabledBook} AND revision=?)`,playbookId,book.revision),
   stmt(db,'INSERT INTO buoy_nps_invitations(id,account_id,person_id,playbook_id,playbook_revision,sent_at) VALUES(?,?,?,?,?,?)',invitationId,accountId,personId,playbookId,book.revision,at),
   stmt(db,'INSERT INTO buoy_nps_reply_keys(invitation_id,token_hash,issued_by,issuer_version,message) VALUES(?,?,?,?,?)',invitationId,tokenHash,issuer.id,issuer.version,JSON.stringify(message)),
   stmt(db,`INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
    SELECT person_id,'buoy_nps_invitations',json_array(?),?,json_object('id',?,'account_id',?,'person_id',person_id,'playbook_id',?,'playbook_revision',?,'sent_at',?,'recipient',?)
    FROM buoy_privacy_holds WHERE person_id=?`,invitationId,new Date(at).toISOString(),invitationId,accountId,playbookId,book.revision,at,email,personId),
   stmt(db,'DELETE FROM buoy_nps_reply_keys WHERE invitation_id IN (SELECT id FROM buoy_nps_invitations WHERE sent_at<=?)',at-linkLifetime),
   ...accountAudit(db,actor,accountId,'survey.invitation-sent'),
   stmt(db,'DELETE FROM buoy_assertions'),
  ])
 }catch(error){
  insist(!await stmt(db,recentSend,personId,cutoff).first(),alreadyInvited,409)
  throw error
 }
 return {id:invitationId,sentAt:new Date(at).toISOString()}
}

export async function invitationOutbox(env:Bindings,actor:Actor,accountId:string){
 requirePerson(actor)
 if(!localNps(env))return null
 const [messages,playbooks]=await env.DB.batch([
  stmt(env.DB,`SELECT p.name AS contact,k.message,r.id IS NOT NULL AS answered
   FROM buoy_nps_invitations i JOIN buoy_nps_reply_keys k ON k.invitation_id=i.id
   JOIN buoy_customer_people p ON p.id=i.person_id
   JOIN buoy_customer_memberships m ON m.person_id=i.person_id AND m.account_id=i.account_id
   LEFT JOIN buoy_survey_responses r ON r.id=i.id
   WHERE i.account_id=? AND i.sent_at>? AND p.kind='contact' AND k.message IS NOT NULL ORDER BY i.sent_at DESC,i.id DESC`,accountId,Date.now()-linkLifetime),
  env.DB.prepare("SELECT id,json_extract(document,'$.name') AS name FROM buoy_playbooks WHERE enabled=1 ORDER BY name,id"),
 ])
 return {
  messages:(messages.results as {contact:string;message:string;answered:number}[]).map(row=>{
   const {to,text}=JSON.parse(row.message) as {to:string[];text:string}
   const path=new URL(text.split('\n').at(-1)!).pathname
   return {contact:row.contact,email:to[0],path:!row.answered&&npsPath.test(path)?path:null,answered:!!row.answered}
  }),
  playbooks:playbooks.results as {id:string;name:string}[],
 }
}

const liveInvitation=`SELECT i.id,i.account_id AS accountId,i.person_id AS personId,i.playbook_id AS playbookId,i.playbook_revision AS playbookRevision,
 k.issued_by AS issuedBy,k.issuer_version AS issuerVersion,a.revision,r.id AS answered
 FROM buoy_nps_invitations i JOIN buoy_nps_reply_keys k ON k.invitation_id=i.id JOIN buoy_accounts a ON a.id=i.account_id
 JOIN buoy_customer_memberships m ON m.person_id=i.person_id AND m.account_id=i.account_id
 JOIN buoy_customer_people p ON p.id=i.person_id AND p.kind='contact'
 LEFT JOIN buoy_survey_responses r ON r.id=i.id
 WHERE k.token_hash=? AND i.sent_at>?`
type Invitation={id:string;accountId:string;personId:string;playbookId:string;playbookRevision:string|null;issuedBy:string|null;issuerVersion:number|null;revision:string;answered:string|null}
export const findInvitation=(db:D1Database,hash:string,at=Date.now())=>stmt(db,liveInvitation,hash,at-linkLifetime).first<Invitation>()

export async function answerInvitation(env:Bindings,hash:string,value:number){
 const db=env.DB
 for(let attempt=0;attempt<2;attempt++){
  const at=new Date(),stamp=at.toISOString(),invitation=await findInvitation(db,hash,at.getTime())
  insist(invitation,'This survey link is unavailable or has expired.',404)
  if(invitation.answered)return {replayed:true}
  const {accountId,personId,playbookId,playbookRevision,issuedBy,issuerVersion}=invitation
  const respondent={kind:'person' as const,id:'customer:'+personId}
  const response:SurveyResponse={
   id:invitation.id,accountId,personId,surveyName,kind:'nps',value,observedAt:stamp,
   reference:'Local NPS invitation',sourceResponseId:invitation.id,sourceKind:'local-invitation',
   accountRevision:invitation.revision,resultRevision:id(),recordedAt:stamp,recordedBy:'person:'+respondent.id,
  }
  let plan:Awaited<ReturnType<typeof surveyFollowupPlan>>
  try{
   const issuerCurrent=playbookRevision&&issuedBy&&await stmt(db,currentIssuer,issuedBy,issuerVersion).first()
   plan=issuerCurrent&&playbookRevision?await surveyFollowupPlan(db,playbookId,playbookRevision,response,at):null
   await db.batch([
    guard(db,`EXISTS(SELECT 1 FROM (${liveInvitation}) WHERE answered IS NULL AND revision=?)`,hash,at.getTime()-linkLifetime,invitation.revision),
    ...(plan?[guard(db,`EXISTS(${currentIssuer})`,issuedBy,issuerVersion),...plan.guards]:[]),
    ...responseWrites(db,response),
    ...accountAudit(db,respondent,accountId,'survey.response-recorded'),
    ...(plan?.statements??[stmt(db,'DELETE FROM buoy_assertions')]),
   ])
  }catch(error){
   const conflict=error instanceof Error&&(/SQLITE_CONSTRAINT/i.test(error.message)||error instanceof Problem&&error.status===409)
   if(!conflict)throw error
   if(attempt===0)continue
   if((await findInvitation(db,hash))?.answered)return {replayed:true}
   throw new Problem(409,'The account changed while saving your reply. Please try again.')
  }
  // The reply and run are durable here. The scheduled runner can advance the
  // stored run if this request is interrupted or the account changes again.
  try{
   await recalculateScorecards(db,at)
   if(plan)await advance(env,plan.id,at)
  }catch(error){console.error('NPS follow-up refresh failed',error instanceof Error?error.name:'Error')}
  return {replayed:false}
 }
 throw new Problem(409,'The account changed while saving your reply. Please try again.')
}
