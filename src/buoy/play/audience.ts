import type {Bindings} from '../../auth.server'
import {digest} from '../access'
import {guard,insist,stmt} from '../core'
import {playDelivery} from '../outreach/mail'
import {definitions,evaluated} from '../segments/snapshot'
import {includes,matches} from '../segments/rules'
import {draftContacts} from './email-drafts'
import {enrollmentBlocked,enrollmentPlan,reentryCutoff,type Book} from './engine'
import {privateSteps,type Definition} from './model'
import {ownRuns,privateGrant,type Evidence,type SignedRun} from './access'

const published=`FROM buoy_playbooks p JOIN buoy_playbook_versions v ON v.id=p.revision AND v.playbook_id=p.id
 LEFT JOIN oa_operators o ON v.published_by='person:'||o.id AND o.role='owner' AND o.status='active'
 LEFT JOIN buoy_private_publications d ON d.version_id=v.id
 WHERE p.enabled=1 AND v.document=p.document AND json_extract(p.document,'$.ownerId')=?
 AND json_type(p.document,'$.agentAudience')='object'
 AND (o.id IS NOT NULL OR (${privateGrant}=1 AND d.account_id=? AND d.business=? AND d.agent_id=? AND d.client_id=?
  AND d.consent=? AND d.sponsor_id=? AND d.sponsor_version=? AND d.handovers=?
  AND v.published_by='agent:'||d.agent_id||' for person:'||d.sponsor_id))`
// The same owner-reviewed version cannot repeat an ambiguous request,
// even after the ordinary playbook re-entry interval has elapsed. A refusal
// by the mail service sent nothing, so it does not use the version up.
const unused=`NOT EXISTS(SELECT 1 FROM buoy_delegated_plays d JOIN buoy_playbook_runs r ON r.id=d.run_id
 WHERE r.account_id=? AND r.version_id=? AND d.delivery_id IS NOT NULL
 AND NOT (d.route='mail' AND d.status='http-error' AND d.response IS NULL))`
export const unsuppressed=`NOT EXISTS(SELECT 1 FROM buoy_outreach x JOIN buoy_renewals n ON n.id IN (x.renewal_id,x.joined_id)
 WHERE n.account_id=? AND x.response='stop')
 AND NOT EXISTS(SELECT 1 FROM buoy_delegated_plays d JOIN buoy_playbook_runs r ON r.id=d.run_id
 WHERE r.account_id=? AND d.response='stop')`

// A field copied from another membership, a different version or two
// possible recipients cannot identify a single approved customer.
function recipient({image,accountId}:Evidence,version:string,stepId:string){
 const contacts=draftContacts(image.value,accountId).filter(p=>{
  const sources=p.valueAccounts?.play_outreach
  return sources?.length===1&&sources[0]===accountId&&p.manual.play_outreach===version+':'+stepId
 })
 return contacts.length===1?contacts[0]:null
}

export function audienceEntry({a,image,accountId,on}:Evidence,segmentId:string,segmentRevision:string,segments=definitions(image.value)){
 const segment=segments.find(s=>s.id===segmentId&&s.revision===segmentRevision)
 const entry=image.value.entries.find(row=>row.segmentId===segmentId&&row.accountId===accountId&&!row.exitedAt)
 if(!segment||!entry)return null
 // Health-input segments use the same first layer as native reconciliation.
 const first=image.value.consumers.some(r=>r.enabled&&r.health&&r.scope==='segment'&&r.segmentId===segmentId)
 const base=first?evaluated(image.value,on,false).find(row=>row.account.id===accountId)!:a
 return includes(segment,accountId,base.values,base.people)?{segment,entry}:null
}

export async function choices(e:Evidence,run?:SignedRun){
 const {db,actor,accountId,a,at}=e
 if(a.stage==='churned'||run&&run.handovers!==e.handovers)return []
 if(!await stmt(db,'SELECT 1 WHERE '+unsuppressed,accountId,accountId).first())return []
 const params=[actor.id,...e.privateGrants,accountId,...e.identity,e.handovers]
 const books=await stmt(db,'SELECT p.*,d.entry_id '+published+' ORDER BY p.id',...params).all<Book&{entry_id:string|null}>()
 const segments=definitions(e.image.value)
 const choices=[]
 for(const book of books.results){
  if(run&&(book.id!==run.playbook_id||book.revision!==run.version_id))continue
  const config=JSON.parse(book.document) as Definition
  const {segmentId,segmentRevision,sendStepId}=config.agentAudience!
  const audience=audienceEntry(e,segmentId,segmentRevision,segments)
  if(!audience)continue
  const {segment,entry}=audience
  if(book.entry_id!==null&&(!privateSteps(config)||book.entry_id!==entry.id))continue
  if(run&&entry.id!==run.entry_id||config.trigger.kind!=='manual'||
   config.entry&&!matches(config.entry,a.values,a.people)||config.exit&&matches(config.exit,a.values,a.people))continue
  // Entry depends on the entire account, including work hidden from this
  // delegation. Recheck the same predicate when returning a list page.
  const entryParams=[book.id,accountId,reentryCutoff(at,config)]
  if(!run&&await stmt(db,enrollmentBlocked,...entryParams).first())continue
  const contact=sendStepId?recipient(e,book.revision,sendStepId):null
  if(sendStepId&&(!contact||run&&(contact.id!==run.contact_id||contact.revision!==run.contact_revision)))continue
  const pending=sendStepId&&!run?.delivery_id
  if(pending&&!await stmt(db,'SELECT 1 WHERE '+unused,accountId,book.revision).first())continue
  const selection=await digest(JSON.stringify([book.id,book.revision,accountId,a.account.revision,entry.id,e.handovers,contact?.id,contact?.revision,a.stage,a.values['health.status'],a.values.daysToRenewal,playContext(e)]))
  const check=(listing=false)=>guard(db,`EXISTS(SELECT 1 ${published} AND p.id=? AND p.revision=? AND p.document=? AND d.entry_id IS ?) AND ${unsuppressed}
   ${pending?'AND '+unused:''} ${listing?'AND NOT EXISTS('+enrollmentBlocked+')':''}`,...params,book.id,book.revision,book.document,book.entry_id,accountId,accountId,...(pending?[accountId,book.revision]:[]),
   ...(listing?entryParams:[]))
  choices.push({book,config,contact,entryId:entry.id,selection,check,segment:segment.name})
 }
 return choices
}
export type Choice=Awaited<ReturnType<typeof choices>>[number]
export function playContext({a,on}:Evidence){
  const v=a.values
  return {on,tier:a.tier,score:v['health.score'],urgentTickets:v['support.urgentTickets']??null,
   supportObservedAt:v['support.observedAt']??null,events:v['adoption.current.eventCount']??null,weeklyActive:v['adoption.current.wau']??null,
   priorWeeklyActive:v['adoption.previous.wau']??null,weeklyChange:v['adoption.weeklyChange']??null}
}
export async function listPlays(env:Bindings,e:Evidence,cursor?:string){
 const {db,a,accountId}=e
 const available=await choices(e)
 const view={accountId,accountRevision:a.account.revision,context:playContext(e),health:a.values['health.status'],stage:a.stage,
  daysToRenewal:a.values.daysToRenewal,plays:await Promise.all(available.map(async({book,config,contact,selection,segment})=>({
   name:config.name,segment,...(book.entry_id!==null?{reentryDays:config.reentryDays}:{}),
   steps:config.steps.map(s=>({id:s.id,kind:s.kind,title:s.title,...(book.entry_id!==null&&s.kind==='wait'?{seconds:s.seconds}:{})})),
   enroll:{accountId,accountRevision:a.account.revision,playbookId:book.id,versionId:book.revision,selection},
   ...(contact?{delivery:(await playDelivery(env,accountId,contact.id,book.revision,config.agentAudience!.sendStepId!)).delivery}:{}),
  })))}
 const checks=available.map(c=>c.check(true))
 return {...view,...await ownRuns(e,view,checks,cursor)}
}

export async function enrollPlay(e:Evidence,choice:Choice,key:string){
 const {db,actor,accountId,at,image,identity}=e
 const {book,contact,entryId}=choice
 const operationKey='signed:'+await digest(JSON.stringify([...identity,key]))
 const plan=await enrollmentPlan(db,actor,book.id,{accountId,operationKey},at,undefined,image,book,'signed')
 insist(!plan.replayed,'Enrollment already recorded. Read the run.',409)
 await e.commit([...e.guards({kind:'playbook',id:book.id}),choice.check(),...plan.guards,...plan.statements,
  stmt(db,`INSERT INTO buoy_delegated_plays(run_id,business,agent_id,client_id,consent,sponsor_id,sponsor_version,
   handovers,entry_id,contact_id,contact_revision) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
   plan.id,...identity,e.handovers,entryId,contact?.id??null,contact?.revision??null)])
 return {runId:plan.id,playbookId:book.id,versionId:book.revision,status:'running'}
}
