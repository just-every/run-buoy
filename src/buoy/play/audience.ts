import {digest} from '../access'
import {guard,insist,stmt} from '../core'
import {definitions,evaluated} from '../segments/snapshot'
import {includes,matches} from '../segments/rules'
import {draftContacts} from './email-drafts'
import {enrollmentBlocked,enrollmentPlan,reentryCutoff,type Book} from './engine'
import type {Definition} from './model'
import {ownRuns,type Evidence,type SignedRun} from './access'

const published=`FROM buoy_playbooks p JOIN buoy_playbook_versions v ON v.id=p.revision AND v.playbook_id=p.id
 JOIN oa_operators o ON v.published_by='person:'||o.id AND o.role='owner' AND o.status='active'
 WHERE p.enabled=1 AND v.document=p.document AND json_extract(p.document,'$.ownerId')=?
 AND json_type(p.document,'$.agentAudience')='object'`
// The same owner-reviewed version cannot repeat an ambiguous request,
// even after the ordinary playbook re-entry interval has elapsed.
const unused=`NOT EXISTS(SELECT 1 FROM buoy_delegated_plays d JOIN buoy_playbook_runs r ON r.id=d.run_id
 WHERE r.account_id=? AND r.version_id=? AND d.delivery_id IS NOT NULL)`
const unsuppressed=`NOT EXISTS(SELECT 1 FROM buoy_outreach x JOIN buoy_renewals n ON n.id=x.renewal_id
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

export async function choices(e:Evidence,run?:SignedRun){
 const {db,actor,accountId,image,a,at,on}=e
 if(a.stage==='churned'||run&&run.handovers!==e.handovers)return []
 if(!await stmt(db,'SELECT 1 WHERE '+unsuppressed,accountId,accountId).first())return []
 const books=await stmt(db,'SELECT p.* '+published+' ORDER BY p.id',actor.id).all<Book>()
 const segments=definitions(image.value)
 const choices=[]
 for(const book of books.results){
  if(run&&(book.id!==run.playbook_id||book.revision!==run.version_id))continue
  const config=JSON.parse(book.document) as Definition
  const {segmentId,segmentRevision,sendStepId}=config.agentAudience!
  const segment=segments.find(s=>s.id===segmentId&&s.revision===segmentRevision)
  const entry=image.value.entries.find(row=>row.segmentId===segmentId&&row.accountId===accountId&&!row.exitedAt)
  if(!segment||!entry||run&&entry.id!==run.entry_id)continue
  // Health-input segments use the same first layer as native reconciliation.
  const first=image.value.consumers.some(r=>r.enabled&&r.health&&r.scope==='segment'&&r.segmentId===segmentId)
  const base=first?evaluated(image.value,on,false).find(row=>row.account.id===accountId)!:a
  if(!includes(segment,accountId,base.values,base.people)||config.trigger.kind!=='manual'||
   config.entry&&!matches(config.entry,a.values,a.people)||config.exit&&matches(config.exit,a.values,a.people))continue
  if(!run&&await stmt(db,enrollmentBlocked,book.id,accountId,reentryCutoff(at,config)).first())continue
  const contact=sendStepId?recipient(e,book.revision,sendStepId):null
  if(sendStepId&&(!contact||run&&(contact.id!==run.contact_id||contact.revision!==run.contact_revision)))continue
  const pending=sendStepId&&!run?.delivery_id
  if(pending&&!await stmt(db,'SELECT 1 WHERE '+unused,accountId,book.revision).first())continue
  const selection=await digest(JSON.stringify([book.id,book.revision,accountId,a.account.revision,entry.id,e.handovers,contact?.id,contact?.revision,a.stage,a.values['health.status'],a.values.daysToRenewal,playContext(e)]))
  const check=()=>guard(db,`EXISTS(SELECT 1 ${published} AND p.id=? AND p.revision=? AND p.document=?) AND ${unsuppressed}
   ${pending?'AND '+unused:''}`,actor.id,book.id,book.revision,book.document,accountId,accountId,...(pending?[accountId,book.revision]:[]))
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
export async function listPlays(e:Evidence){
 const {db,a,accountId}=e
 const available=await choices(e),runs=await ownRuns(e)
 await db.batch([...e.guards({kind:'account',id:accountId}),e.source(),...available.map(c=>c.check()),stmt(db,'DELETE FROM buoy_assertions')])
 return {accountId,accountRevision:a.account.revision,context:playContext(e),health:a.values['health.status'],stage:a.stage,
  daysToRenewal:a.values.daysToRenewal,plays:available.map(({book,config,selection,segment})=>({
   name:config.name,segment,steps:config.steps.map(s=>({id:s.id,kind:s.kind,title:s.title})),
   enroll:{accountId,accountRevision:a.account.revision,playbookId:book.id,versionId:book.revision,selection}
  })),runs}
}

export async function enrollPlay(e:Evidence,choice:Choice,key:string){
 const {db,actor,accountId,at,image,identity}=e
 const {book,contact,entryId}=choice
 const operationKey='signed:'+await digest(JSON.stringify([...identity,key]))
 const plan=await enrollmentPlan(db,actor,book.id,{accountId,operationKey},at,undefined,image,book,'signed')
 insist(!plan.replayed,'Enrollment already recorded. Read the run.',409)
 await db.batch([...e.guards({kind:'playbook',id:book.id}),choice.check(),...plan.guards,...plan.statements,
  stmt(db,`INSERT INTO buoy_delegated_plays(run_id,business,agent_id,client_id,consent,sponsor_id,sponsor_version,
   handovers,entry_id,contact_id,contact_revision) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
   plan.id,...identity,e.handovers,entryId,contact?.id??null,contact?.revision??null)])
 return {runId:plan.id,playbookId:book.id,versionId:book.revision,status:'running'}
}
