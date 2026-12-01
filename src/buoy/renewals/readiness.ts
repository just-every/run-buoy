import {stripeEvidence,stripeFreshness,type StripeEvidence} from '../billing-evidence'
import type {Actor} from '../core'
import {planReadinessState} from '../plans'
import {subscriptionArr} from './billing'
import type {Renewal} from './index'

const DAY=86400000
const daysBefore=(date:string,days:number)=>new Date(Date.parse(date)-days*DAY).toISOString().slice(0,10)
const opensOn=(renewal:Renewal)=>daysBefore(renewal.renewalDate,120)

type Evidence={label:string;href:string}
type Check={
 key:string
 status:'ready'|'needs-attention'|'unavailable'
 message:string
 evidence:Evidence[]
 amounts?:{actualMinor:number;expectedMinor:number;observedAt:string}
}
type Milestone={on:string;title:string}
export type RenewalReadiness={opensOn:string;checklist:Check[];timeline:Milestone[]}

function billingCheck(renewal:Renewal,billing:StripeEvidence|undefined,today:string):Check {
 const source=(snapshotId:string):Evidence=>({
  label:'View Stripe billing snapshot',
  href:'/app/billing#'+(snapshotId===billing?.snapshotId?'billing-observation-':'billing-history-record-')+encodeURIComponent(snapshotId),
 })
 const evidence=[billing?.snapshotId?source(billing.snapshotId):{label:'Review Stripe billing',href:'/app/billing#billing-bindings'}]
 const unavailable=(message:string):Check=>({key:'billing-arr',status:'unavailable',message,evidence})
 const compare=(actualMinor:number,expectedMinor:number,observedAt:string,snapshotId:string):Check=>({
  key:'billing-arr',status:actualMinor===expectedMinor?'ready':'needs-attention',
  message:actualMinor===expectedMinor?'Stripe ARR matches expected ARR.':'Stripe ARR mismatch.',
  evidence:[source(snapshotId)],amounts:{actualMinor,expectedMinor,observedAt},
 })
 if(renewal.outcome&&renewal.sourceKind==='stripe-test'){
  const actual=renewal.billingActual
  return actual
   ?compare(actual.arrMinor,actual.expectedArrMinor,actual.observedAt,actual.snapshotId)
   :unavailable('Awaiting a new Stripe subscription snapshot after approval.')
 }
 if(!billing?.document||!billing.snapshotId||!billing.observedAt)return unavailable('No reviewed Stripe billing snapshot is available.')
 const freshness=stripeFreshness(billing,today)
 if(freshness!=='current')return unavailable('Stripe billing evidence is '+freshness+'.')
 if(renewal.outcome&&(!renewal.approvedAt||billing.observedAt<=renewal.approvedAt))
  return unavailable('Awaiting a new Stripe subscription snapshot after approval.')
 const {document,observedAt,snapshotId}=billing
 const subscriptions=document.subscriptions.filter(subscription=>
  (renewal.sourceKind==='stripe-test'
   ?document.customerId===renewal.sourceCustomerId&&subscription.id===renewal.sourceSubscriptionId
   :subscription.periodStart.slice(0,10)===renewal.contractStart&&subscription.periodEnd.slice(0,10)===renewal.renewalDate)
  &&subscription.lines.some(line=>line.currency===renewal.currency&&line.usageType!=='metered'))
 if(subscriptions.length!==1)return unavailable('No unique Stripe subscription matches this renewal term and currency.')
 const actual=subscriptionArr(document,subscriptions[0],renewal.currency,observedAt)!
 return compare(actual,renewal.resultArrMinor??renewal.expectedArrMinor,observedAt,snapshotId)
}

function draftTimeline(renewal:Renewal):Milestone[]{
 const start=opensOn(renewal),notice=renewal.noticeDeadline
 const byNotice=(on:string)=>notice&&notice>=start&&notice<on?notice:on
 const milestones=[
  {on:start,title:'Confirm the decision maker, champion and renewal process with the customer.'},
  {on:byNotice(daysBefore(renewal.renewalDate,90)),title:'Review success goals and agree who will resolve open items.'},
  {on:byNotice(daysBefore(renewal.renewalDate,60)),title:'Review the renewal options and agree when a decision is needed.'},
  ...(notice?[{on:notice,title:'Review the notice deadline with the customer.'}]:[]),
  {on:renewal.renewalDate,title:'Confirm the customer’s decision and next steps.'},
 ]
 return milestones.sort((a,b)=>a.on.localeCompare(b.on))
}

export async function renewalReadinessState(db:D1Database,actor:Actor,renewals:Renewal[],today:string){
 const due=renewals.filter(r=>opensOn(r)<=today)
 const accountIds=new Set(renewals.map(r=>r.accountId))
 const plans=await planReadinessState(db,actor,accountIds)
 const readiness=new Map<string,RenewalReadiness>()
 if(!due.length)return {plans,readiness}

 const [people,tasks]=await db.batch([
  db.prepare(`SELECT r.account_id AS accountId,r.role,p.id,p.name FROM buoy_stakeholder_roles r
   JOIN buoy_customer_memberships m ON m.person_id=r.person_id AND m.account_id=r.account_id
   JOIN buoy_customer_people p ON p.id=r.person_id
   WHERE r.account_id IN (SELECT value FROM json_each(?))
   AND (r.role='champion' OR (r.role='economic-buyer' AND p.kind='contact'))
   ORDER BY p.name,p.id`).bind(JSON.stringify([...new Set(due.map(r=>r.accountId))])),
  db.prepare(`SELECT renewal_id AS renewalId,COUNT(*) AS count FROM buoy_tasks
   WHERE completed_at IS NULL AND renewal_id IN (SELECT value FROM json_each(?)) GROUP BY renewal_id`)
   .bind(JSON.stringify(due.map(r=>r.id))),
 ])
 const stakeholders=people.results as {accountId:string;role:string;id:string;name:string}[]
 const taskCounts=new Map((tasks.results as {renewalId:string;count:number}[]).map(row=>[row.renewalId,row.count]))
 const billing=new Map((await stripeEvidence(db)).map(row=>[row.accountId,row]))
 for(const renewal of due){
  const account='/app/accounts/'+encodeURIComponent(renewal.accountId)
  const people=stakeholders.filter(p=>p.accountId===renewal.accountId)
  const stakeholder=(key:string,role:string,missing:string):Check=>{
   const matches=people.filter(person=>person.role===key)
   return {
    key,status:matches.length?'ready':'needs-attention',
    message:matches.length?role+' recorded.':missing,
    evidence:[{label:'Review account stakeholders',href:account+'#account-stakeholders'},
     ...matches.map(p=>({label:p.name,href:'/app/customer-people?person='+encodeURIComponent(p.id)}))],
   }
  }
  const goals=plans.get(renewal.accountId),planLink={label:'Review success plans',href:account+'#success-plans'}
  const goalCheck:Check={
   key:'success-goals',status:goals?.summary.status==='goals-achieved'?'ready':goals?.summary.total?'needs-attention':'unavailable',
   message:goals?.summary.total?goals.summary.achieved+' of '+goals.summary.total+' success-plan goals achieved.':'No success-plan goals are recorded.',
   evidence:[planLink],
  }
  const openGoals:Check[]=goals?.plans.flatMap(plan=>plan.objectives.filter(o=>o.status!=='achieved').map(o=>({
   key:'success-goal:'+plan.id+':'+o.id,status:o.status==='unavailable'?'unavailable' as const:'needs-attention' as const,
   message:o.title+' — '+(o.status==='awaiting-customer-confirmation'?'Awaiting customer confirmation.':o.status==='unavailable'?'Metric evidence unavailable.':'Goal still in progress.'),
   evidence:[{label:plan.name,href:account+'#success-plan-'+encodeURIComponent(plan.id)}],
  })))??[]
  const openTasks=taskCounts.get(renewal.id)??0
  const riskReasons=renewal.riskReasons.length
  readiness.set(renewal.id,{opensOn:opensOn(renewal),timeline:draftTimeline(renewal),checklist:[
   {
    key:'notice-terms',status:renewal.noticeDeadline?'ready':'needs-attention',
    message:renewal.noticeDeadline?'Notice deadline recorded for '+renewal.noticeDeadline+'.':'Confirm the notice deadline for this renewal.',
    evidence:[{label:'Review terms and notice',href:account+'#evidence'}],
   },
   stakeholder('economic-buyer','Economic buyer contact','No economic buyer contact recorded.'),
   stakeholder('champion','Customer champion','No current customer champion recorded.'),
   goalCheck,...openGoals,
   {
    key:'open-risks',status:riskReasons||openTasks?'needs-attention':'ready',
    message:riskReasons+' recorded renewal risks and '+openTasks+' open linked tasks.',
    evidence:[{label:'Review recorded risks',href:'#renewal-record'},{label:'Review linked renewal work',href:'#renewal-work'}],
   },
   billingCheck(renewal,billing.get(renewal.accountId),today),
  ]})
 }
 return {plans,readiness}
}
