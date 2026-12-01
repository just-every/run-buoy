import type {Bindings} from '../../auth.server'
import {normalizeEmail} from '../../modules/operator-auth/index.mjs'
import {digest} from '../access'
import {accountAudit} from '../audit-records'
import {authority,guard,id,insist,Problem,requirePerson,stmt,text,type Actor} from '../core'
import {advance,surveyFollowupPlan} from '../play/engine'
import {recalculateScorecards} from '../scorecards'
import type {SurveyResponse} from './types'
import {responseWrites} from './write'

const day=86400000
const sendInterval=90*day
const linkLifetime=7*day
const surveyName='Relationship survey'
const contactMembership=`SELECT 1 FROM buoy_customer_memberships m
 JOIN buoy_customer_people p ON p.id=m.person_id WHERE m.person_id=? AND m.account_id=? AND p.kind='contact'`
const recentSend='SELECT 1 FROM buoy_nps_invitations WHERE person_id=? AND sent_at>?'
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
 const at=Date.now(),cutoff=at-sendInterval
 insist(await stmt(db,contactMembership,personId,accountId).first(),'Choose a contact currently linked to this account.',409)
 insist(!await stmt(db,recentSend,personId,cutoff).first(),alreadyInvited,409)
 const enabledBook='SELECT 1 FROM buoy_playbooks WHERE id=? AND enabled=1'
 insist(await stmt(db,enabledBook,playbookId).first(),'Choose an enabled detractor playbook.',409)

 const invitationId=id(),token=id(),tokenHash=await invitationHash(env,token)
 const url=new URL('/survey/'+token,env.AUTH_ORIGIN).href
 const message={deliveryId:invitationId,from:'surveys@localhost.test',to:[email],subject:'Buoy relationship survey',text:'How likely are you to recommend us? Open your one-time survey link within seven days.\n'+url}
 try{
  // Keep the throttle, audit and local mail capture in one D1 transaction.
  await db.batch([
   authority(db,actor,true),
   guard(db,`EXISTS(${contactMembership})`,personId,accountId),
   guard(db,`NOT EXISTS(${recentSend})`,personId,cutoff),
   guard(db,`EXISTS(${enabledBook})`,playbookId),
   stmt(db,'INSERT INTO buoy_nps_invitations(id,account_id,person_id,playbook_id,token_hash,sent_at) VALUES(?,?,?,?,?,?)',invitationId,accountId,personId,playbookId,tokenHash,at),
   stmt(db,'INSERT INTO rer_mail_development_outbox(id,created_at,message) VALUES(?,?,?)',invitationId,at,JSON.stringify(message)),
   stmt(db,'DELETE FROM rer_mail_development_outbox WHERE created_at<=?',at-linkLifetime),
   stmt(db,'DELETE FROM rer_mail_development_outbox WHERE sequence NOT IN (SELECT sequence FROM rer_mail_development_outbox ORDER BY created_at DESC,sequence DESC LIMIT 100)'),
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
  stmt(env.DB,`SELECT p.name AS contact,o.message,r.id IS NOT NULL AS answered
   FROM buoy_nps_invitations i JOIN rer_mail_development_outbox o ON o.id=i.id
   JOIN buoy_customer_people p ON p.id=i.person_id
   JOIN buoy_customer_memberships m ON m.person_id=i.person_id AND m.account_id=i.account_id
   LEFT JOIN buoy_survey_responses r ON r.id=i.id
   WHERE i.account_id=? AND i.sent_at>? AND p.kind='contact' ORDER BY i.sent_at DESC,o.sequence DESC`,accountId,Date.now()-linkLifetime),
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

const liveInvitation=`SELECT i.id,i.account_id AS accountId,i.person_id AS personId,i.playbook_id AS playbookId,a.revision,r.id AS answered
 FROM buoy_nps_invitations i JOIN buoy_accounts a ON a.id=i.account_id
 JOIN buoy_customer_memberships m ON m.person_id=i.person_id AND m.account_id=i.account_id
 JOIN buoy_customer_people p ON p.id=i.person_id AND p.kind='contact'
 LEFT JOIN buoy_survey_responses r ON r.id=i.id
 WHERE i.token_hash=? AND i.sent_at>?`
type Invitation={id:string;accountId:string;personId:string;playbookId:string;revision:string;answered:string|null}
export const findInvitation=(db:D1Database,hash:string,at=Date.now())=>stmt(db,liveInvitation,hash,at-linkLifetime).first<Invitation>()

export async function answerInvitation(db:D1Database,hash:string,value:number){
 for(let attempt=0;attempt<2;attempt++){
  const at=new Date(),stamp=at.toISOString(),invitation=await findInvitation(db,hash,at.getTime())
  insist(invitation,'This survey link is unavailable or has expired.',404)
  if(invitation.answered)return {replayed:true}
  const {accountId,personId}=invitation
  const respondent={kind:'person' as const,id:'customer:'+personId}
  const response:SurveyResponse={
   id:invitation.id,accountId,personId,surveyName,kind:'nps',value,observedAt:stamp,
   reference:'Local NPS invitation',sourceResponseId:invitation.id,sourceKind:'local-invitation',
   accountRevision:invitation.revision,resultRevision:id(),recordedAt:stamp,recordedBy:'person:'+respondent.id,
  }
  let plan:Awaited<ReturnType<typeof surveyFollowupPlan>>
  try{
   plan=await surveyFollowupPlan(db,invitation.playbookId,response,at)
   await db.batch([
    guard(db,`EXISTS(SELECT 1 FROM (${liveInvitation}) WHERE answered IS NULL AND revision=?)`,hash,at.getTime()-linkLifetime,invitation.revision),
    ...(plan?.guards??[]),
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
   if(plan)await advance(db,plan.id,at)
  }catch(error){console.error('NPS follow-up refresh failed',error instanceof Error?error.name:'Error')}
  return {replayed:false}
 }
 throw new Problem(409,'The account changed while saving your reply. Please try again.')
}
