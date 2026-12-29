import {PRIOR_DEFERRALS} from '../renewals/deferred'
import type {state} from '../accounts'
import {stmt} from '../core'
import type {JsonSchema} from '../../modules/agent-door/index.ts'
import {NOTICE_UNCONFIRMED,NO_RISK_SIGNAL,billingRisks} from '../health'
import {messageOf} from '../outreach/joined'
import {openRequests} from '../outreach/requests'
import {APPROVER_SQL,verifiedDecision} from '../renewals/outcomes'
import {decisionBook,decisionSql} from '../renewals/decisions'
import {confirmedTotals,type ContractComparison} from '../renewals/comparison'
import {confirmedSchema} from './retention-schema'
import {billingConfirmation,heldByBilling} from '../subscription'
import {convertMinor,selectedRate} from '../revenue/fx'
import {revenueRateTable} from '../revenue/snapshot'
import {TERM_MEANING} from '../revenue/model'
import type {Renewal} from '../renewals'
import {openTerms} from '../renewals/open-terms'
import {SOON} from './notice-signals'
import {renewalUri} from './resources'
import {identifier,objectSchema} from './schema'

type Book=Awaited<ReturnType<typeof state>>
type Window={from:string;to:string;asOf:string}
type Signal={kind:string;detail:string}
type Term=Renewal & {reason?:string;evidence?:string;resultArrMinor?:number;approvedBy?:string}
const LIMIT=50
/** What the customer did with this renewal's message. It is no decision on the renewal. */
const answerWords:Record<string,string>={stop:'asked for no more messages. Buoy sends them none.',replied:'answered the message of this renewal, or asked you to get in touch.',cancelled:'answered the message of this renewal with a cancellation.'}

export const weekDefinitions={
 worklist:`Review conflicting decisions, unanswered renewals overdue or due in [from,to), and later accounts with signals or a notice deadline within ${SOON} days. Priority 1 covers risk, renewals or notices due within ${SOON} days and offers unanswered near or past that deadline. Priority 2 covers open growth, 3 other renewals in the window, 4 later signals or decisions awaiting billing. A cancellation or missing new term by the renewal date restores priority 1. Priority 1 starts with notice deadlines within ${SOON} days, nearest first. Then rank by ARR at renewal-date USD rates divided by days left, largest first. Use days left alone if a rate is missing. A contract-rate signal leaves arrMinor and termMinor null. Amounts are native minor units. ${TERM_MEANING} They are also null before a renewal opens. invoice.balanceMinor is the balance on the recorded invoice at observedAt. A check-billing signal asks for a newer observation without raising priority. An overdue balance was observed after dueDate. dueOn is the last day the current term covers, or for a renewal read from billing the day its reported period ends. A contract and a subscription that are one agreement are one row. A one-agreement-or-two signal is an open question with the sum in doubt, which arrMinor leaves out. A forecast of not-judged means nobody has given one. The last notice days themselves, with who was told of each, are metric notice_days. offer is whether the owner decided to propose another term, null while undecided. message-answered is history. contactRequests lists the first 50 open renewal or playbook requests across accounts, longest wait first. Check contactRequestsOmitted and have staff review the rest in the Inbox. A stop withdraws the request on that message alone. ownerActive is false when nobody active owns the account, so tell your sponsor first. Check requestId and askedAt in buoy.account.inspect before acting. A request grants no permission. When stopped, never write. Record what a person did with buoy.outreach.answered. Only customers recorded in Buoy can appear here. The order is a starting point, not a churn prediction.`,
 decisions:'Renewal decisions a person approved, or an agent recorded under company policy, in [from,to), whenever the term is due, in native minor units. Every amount is ARR, a yearly rate, not the money a shorter term brings. Renewed is the resulting ARR of every renewal, including grown, reduced and saved ones. Saved is the ARR kept on renewals recorded at-risk before approval and claims no cause. Awaiting billing is the resulting ARR of renewals whose reported subscription does not show the new term yet or shows a cancellation. It is in no other total. Grown, reduced and lost are the change from the term\'s prior ARR. Deferred counts decisions to wait at the rate then approved. A later final answer has its own row. Unlinked decisions named no renewal and carry no amount. Rows preserve the amounts at approval. Conflicting answers and final decisions with a sourceGap are excluded from totals. For final decisions on recorded contracts, compare confirmed.resolvedDueArrMinor and confirmed.resultArrMinor across the same comparable pairs.',
}

function healthSignals(account:Book['accounts'][number],{risks,check}:ReturnType<typeof billingRisks>):Signal[]{
 const {health}=account
 // A published scorecard sets the band alone. A billing warning still needs its money seen.
 if(health.status!=='at-risk')return risks.map(detail=>({kind:'billing',detail:detail.slice(0,500)}))
 // Give the matched values once, without each measure's full provenance.
 const measures=health.adoptionMeasures??[]
 return [...health.reasons.filter(reason=>reason!==check&&reason!==NO_RISK_SIGNAL&&reason!==NOTICE_UNCONFIRMED&&!measures.some(m=>reason.startsWith(m.reason))),
  ...measures.filter(m=>m.health&&m.matched).map(m=>`${m.name}: ${m.metric} is ${m.subjects.filter(s=>s.matched).map(s=>s.value===null?'missing':Math.round(s.value*1000)/1000).join(', ')}`),
 ].map(detail=>({kind:'health',detail:detail.slice(0,500)}))
}

export async function worklist(db:D1Database,book:Book,{from,to,asOf}:Window){
 const today=asOf.slice(0,10),ids=JSON.stringify(book.accounts.map(a=>a.id))
 const [departures,growth,answers]=await db.batch<Record<string,string>>([
  stmt(db,`SELECT h.account_id AS accountId,substr(max(h.recorded_at),1,10) AS day FROM buoy_hierarchy_history h
   WHERE json_type(h.new_value,'$.championDeparture')='object' AND h.account_id IN (SELECT value FROM json_each(?))
   AND NOT EXISTS(SELECT 1 FROM buoy_stakeholder_roles s WHERE s.account_id=h.account_id AND s.role='champion') GROUP BY h.account_id`,ids),
  stmt(db,`SELECT e.account_id AS accountId,e.stage,n.title FROM buoy_expansions e JOIN buoy_inbox n ON n.id=e.notice_id
   WHERE e.stage NOT IN ('won','lost') AND e.account_id IN (SELECT value FROM json_each(?)) ORDER BY e.created_at,e.id`,ids),
  // One renewal can hold the answers of two people, or of a renewal it took in. An opt-out stands, or else the latest answer.
  stmt(db,`SELECT r.id AS renewalId,o.response,substr(o.responded_at,1,10) AS day FROM buoy_outreach o JOIN buoy_renewals r ON ${messageOf('r.id')}
   WHERE o.response IS NOT NULL AND r.account_id IN (SELECT value FROM json_each(?)) ORDER BY o.response='stop',o.responded_at,o.id`,ids),
 ])
 const open=await openTerms(db,book.accounts,book.decisions,today,today,book.decisionConflicts),rates=revenueRateTable(open.rates)
 const drafts=(book.proposals as {accountId?:unknown;kind?:unknown;status?:unknown;accountRevision?:unknown;approval?:string[]|null;payload:{renewalId?:string};snapshot:{renewalDate?:string}}[]).filter(p=>p.kind==='renewal'&&p.status==='prepared')
 const left=new Map(departures.results.map(r=>[r.accountId,r.day]))
 const answered=new Map(answers.results.map(row=>[row.renewalId,row]))
 const unrated=new Set<string>()
 const sourceGaps=new Set(book.decisions.filter(d=>d.sourceGap).map(d=>d.renewalId))
 let rateMissing=false
 const rows=open.rows.flatMap(({account,term,conflict,deferredAt,dueOn,ambiguous,answered:final,daysLeft,held,loose,termless,currency,arrMinor,notice,questions,beside})=>{
  const {id:accountId,name,revision}=account
  // Its customer already has the row of the renewal read from billing, with every other signal.
  if(beside&&!notice.soon)return []
  const inWindow=dueOn!==null&&dueOn<to&&(dueOn>=from||dueOn<today)
  const billing=billingRisks(account,today)
  const signals=healthSignals(account,billing)
  if(conflict)signals.unshift({kind:'conflicting-decisions',detail:'Conflicting decisions. Compare the original approvals with the account owner before contacting the customer.'})
  else if(!held&&term?.forecast==='at-risk')signals.push(...(term.riskReasons.length?term.riskReasons:['Forecast at-risk with no reason recorded.']).map(detail=>({kind:'recorded-risk',detail})))
  if(deferredAt)signals.push({kind:'deferred',detail:`This decision was deferred on ${deferredAt.slice(0,10)}.`})
  if(loose&&(!term?.outcome||term.outcome==='deferred'&&final))signals.push({kind:'unlinked-decision',detail:`A person approved "${loose.outcome}" on ${String(loose.recordedAt).slice(0,10)} ${termless?'before any terms were recorded, so the renewal and its amount are':'without naming this renewal, so its amount is'} not recorded.`})
  if(left.has(accountId))signals.push({kind:'champion-left',detail:`Champion departure confirmed ${left.get(accountId)}. No current champion.`})
  const grows=growth.results.filter(r=>r.accountId===accountId).map(r=>({kind:'growth',detail:`${r.title} (${r.stage})`}))
  // Billing cannot show the new term before it starts, so waiting alone is not urgent.
  const waiting=held?.status==='awaiting'&&daysLeft!>0&&!signals.length
  if(held)signals.push({kind:held.status==='contradicted'?'billing-contradicts':'awaiting-billing',detail:`Renewal decided on ${term!.approvedAt?.slice(0,10)}, but ${held.reference}, observed ${held.observedAt}, ${held.status==='contradicted'?'shows a cancellation and no new term':'does not show the new term yet'}.`.slice(0,500)})
  const urgent=notice.soon||notice.risks.length>0
  const doubts=beside?[]:questions.map(({words})=>({kind:'one-agreement-or-two',detail:(words+' Answer it with buoy.renewal.agreement.').slice(0,500)}))
  const pressed=answered.get(term?.id??'')
  if(!inWindow&&!signals.length&&!billing.check&&!grows.length&&!urgent&&!doubts.length&&!pressed)return []
  const priority=urgent?1:!inWindow||waiting?4:signals.length||daysLeft!<=SOON?1:grows.length?2:3
  // The decision is closed. It can still appear for a different reason,
  // such as a missing observation. Keep that reason and its urgency, but
  // don't rank the work by a rate the original contract no longer supports.
  const reviewRate=term&&sourceGaps.has(term.id)
  if(reviewRate){
   rateMissing=true
   arrMinor=null
   signals.push({kind:'contract-rate',detail:'Original rate unresolved. Check the contract history with the owner. The decision stays closed.'})
  }
  // Keep a balance in view without ranking a missing observation as a risk.
  if(billing.check)signals.push({kind:'check-billing',detail:billing.check.slice(0,500)})
  signals.push(...notice.risks,...notice.dates,...doubts)
  if(inWindow&&!final&&daysLeft!<=SOON)signals.push({kind:'due-soon',detail:daysLeft!<0?`Ended ${-daysLeft!} days ago with no decision.`:`Due in ${daysLeft} days with no decision.`})
  if(pressed)signals.push({kind:'message-answered',detail:`On ${pressed.day} the customer ${answerWords[pressed.response]}`})
  signals.push(...notice.notes.filter(note=>!signals.some(s=>s.detail===note.detail)))
  // Account-wide tasks still matter. Linked work follows its renewal through corrections.
  const tasks=book.tasks.filter(t=>t.accountId===accountId&&!t.completedAt&&(t.renewalId===null||t.renewalId===term?.id))
  const matching=conflict?[]:drafts.filter(p=>p.accountId===accountId&&(p.payload.renewalId?p.payload.renewalId===term?.id:!ambiguous&&p.snapshot.renewalDate===dueOn))
  const ready=matching.some(p=>p.accountRevision===revision&&p.approval!==null)
  const usd=arrMinor===null||!currency?null:convertMinor(arrMinor,currency,selectedRate(rates,currency,dueOn??today))
  if(usd===null&&arrMinor!==null&&currency)unrated.add(currency)
  return [{noticeLeft:notice.soon?notice.left!:Infinity,weight:usd===null?-1:usd/Math.max(daysLeft??365,1),row:{
   priority,accountId,name,renewalId:term?.id??null,uri:term?renewalUri(term.id):null,dueOn,daysLeft,noticeDeadline:notice.deadline,
   invoice:billing.invoice&&{...billing.invoice,stale:account.health.evidence.some(e=>e.kind==='billing'&&e.sourceSystem==='manual'&&e.stale)},
   currency,arrMinor,termMonths:term?.termMonths??null,termMinor:reviewRate?null:term?.termMinor??null,offer:term?.offer?.decision??null,stage:term?.stage??null,forecast:term?.forecast??null,health:account.health.status,signals:[...signals,...grows],
   openTasks:tasks.length,nextTaskDue:tasks.length?String(tasks[0].dueDate):null,
   decisionDraft:!matching.length?null:ready?'waiting-for-approval':'out-of-date',
  }}]
 })
 // Amounts without a common currency cannot be ranked. An unknown one is never the smallest.
 const order=unrated.size||rateMissing?(a:typeof rows[number],b:typeof rows[number])=>(a.row.daysLeft??Infinity)-(b.row.daysLeft??Infinity)||0:(a:typeof rows[number],b:typeof rows[number])=>b.weight-a.weight
 // A notice day cannot be made up for, and a customer who was just moved in has no amount yet. The nearest such day leads.
 rows.sort((a,b)=>a.row.priority-b.row.priority||a.noticeLeft-b.noticeLeft||order(a,b)||a.row.accountId.localeCompare(b.row.accountId))
 const listed=new Set(rows.map(({row})=>row.accountId)).size
 const waiting=await openRequests(db,book.accounts.map(a=>a.id),[],LIMIT)
 const warning=[open.warning,book.decisionConflicts.length?'Conflicting decisions need staff review. Open /app#decision-review for the affected accounts and dates.':null,
  rateMissing?'An original rate needs review. Within each priority and notice deadline, work is ordered by days left.':null].filter(Boolean).join(' ')
 return {rows:rows.slice(0,LIMIT).map(({row},index)=>({rank:index+1,...row})),omitted:Math.max(rows.length-LIMIT,0),unlisted:book.accounts.length-listed,
  contactRequests:waiting.requests.map(({id,accountId,accountName,message,askedAt,stopped,ownerActive})=>({requestId:id,accountId,name:accountName,message,askedAt,stopped,ownerActive})),contactRequestsOmitted:waiting.omitted,
  coverage:warning?'partial':'complete',reason:(warning||'Every visible account assessed on its recorded evidence. Unlisted accounts are not due and have no current signal, or their renewal is decided and not held back by reported billing.')
   +(unrated.size?` Rows of one priority are in order of days left, after those with a last notice day this week, because no exchange rate is entered for ${[...unrated].sort().join(', ')}.`:'')}
}

const buckets={renewed:null,'renewed-with-expansion':'grown','renewed-with-contraction':'reduced',churned:'lost',deferred:'deferred'} as const
const measures=['renewed','saved','grown','reduced','lost','deferred','awaitingBilling'] as const
export async function decisions(db:D1Database,book:Book,{from,to,asOf}:Window){
 const names=new Map(book.accounts.map(a=>[a.id,a.name])),subscriptions=new Map(book.accounts.map(a=>[a.id,a.subscription])),ids=JSON.stringify([...names.keys()])
 const [decided,unlinked,history]=await db.batch<Record<string,string>>([
  // The last at-risk edit keeps the reasons even if the forecast later improved.
  stmt(db,`SELECT r.id,r.account_id AS accountId,r.document,
   (SELECT json_extract(h.new_value,'$.riskReasons') FROM buoy_renewal_history h WHERE h.record_id=r.id AND h.field_key='pipeline'
    AND json_extract(h.new_value,'$.forecast')='at-risk' ORDER BY h.recorded_at DESC,h.id DESC LIMIT 1) AS risk
   FROM (SELECT id,account_id,document FROM buoy_renewals
    UNION ALL SELECT r.id,r.account_id,wait.document FROM (${PRIOR_DEFERRALS}) wait JOIN buoy_renewals r ON r.id=wait.record_id) r
   WHERE r.account_id IN (SELECT value FROM json_each(?)) AND json_type(r.document,'$.outcome')='text'
   AND ${APPROVER_SQL} AND json_extract(r.document,'$.approvedAt')>=? AND json_extract(r.document,'$.approvedAt')<?
   ORDER BY json_extract(r.document,'$.approvedAt'),r.id,json_extract(r.document,'$.outcome')<>'deferred'`,ids,from,to),
  stmt(db,`SELECT d.account_id AS accountId,d.outcome,d.renewal_date AS dueOn,d.recorded_at AS approvedAt FROM buoy_decisions d
   JOIN buoy_proposals p ON p.id=d.proposal_id WHERE d.account_id IN (SELECT value FROM json_each(?)) AND d.recorded_at>=? AND d.recorded_at<?
   AND json_extract(p.payload,'$.renewalId') IS NULL ORDER BY d.recorded_at,d.id`,ids,from,to),
  stmt(db,decisionSql(true)+' AS image',ids),
 ])
 // Read the same versions and decisions as the rows, including changes
 // outside the approval window. A receipt alone cannot establish a pair.
 const {conflicts,sourceIssues}=decisionBook(JSON.parse(history.results[0].image),asOf)
 const disputed=new Set(conflicts.map(t=>t.renewalId))
 const contracts=new Map<string,ContractComparison[]>()
 const totals=new Map<string,Record<typeof measures[number],{terms:number;arrMinor:number}>>()
 // An answer on a subscription that is, or may be, the recorded contract again counts on the contract alone.
 const answers=decided.results.map(({id,accountId,risk,document})=>({id,accountId,risk,term:JSON.parse(document) as Term})),doubted=answers.some(({term})=>term.apart==='question')
 const rows=answers.filter(({term})=>!term.apart).map(({id,accountId,term,risk})=>{
  const {currency,expectedArrMinor:before,outcome}=term
  const after=outcome==='deferred'?before:term.resultArrMinor??0,subscription=subscriptions.get(accountId),held=heldByBilling(term,subscription)
  // An earlier wait can share the final answer's ID. Its rate still
  // describes what the person deferred, even if the final pair is disputed.
  const sourceGap=outcome==='deferred'?null:sourceIssues.get(id)?.gap??null
  const conflict=outcome!=='deferred'&&(disputed.has(id)||!!sourceGap)
  if(!term.sourceKind&&outcome!=='deferred'){
   const group=contracts.get(currency)??[]
   group.push({before,after:held||conflict||!verifiedDecision(term)?null:term.resultArrMinor??null,lost:outcome==='churned',sourceGap:!!sourceGap})
   contracts.set(currency,group)
  }
  const renewed=outcome!.startsWith('renewed')&&!held&&!conflict,saved=renewed&&risk!==null
  let total=totals.get(currency)
  if(!total)totals.set(currency,total=Object.fromEntries(measures.map(key=>[key,{terms:0,arrMinor:0}])) as NonNullable<typeof total>)
  const add=(key:typeof measures[number],amount:number)=>{total[key].terms++;total[key].arrMinor+=amount}
  if(held&&!conflict)add('awaitingBilling',after)
  if(renewed)add('renewed',after)
  if(saved)add('saved',Math.min(before,after))
  const bucket=buckets[outcome as keyof typeof buckets]
  if(bucket&&!held&&!conflict)add(bucket,bucket==='deferred'?before:Math.abs(after-before))
  return {accountId,name:names.get(accountId)!,renewalId:id,uri:renewalUri(id),dueOn:term.renewalDate,approvedAt:term.approvedAt!,outcome:outcome!,currency,
   beforeArrMinor:before,afterArrMinor:after,sourceGap,billing:term.sourceKind==='stripe-test'?null:billingConfirmation(outcome!,term.renewalDate,subscription)?.status??null,saved,recordedRisks:risk?JSON.parse(risk) as string[]:[],reason:term.reason??'',evidence:term.evidence??''}
 })
 const affected=conflicts.filter(t=>rows.some(r=>r.renewalId===t.renewalId&&r.outcome!=='deferred')||
  unlinked.results.some(r=>r.accountId===t.accountId&&r.dueOn===t.renewalDate&&r.outcome!=='deferred'))
 const warnings=[
  affected.length?'Conflicting decisions excluded from totals. Review the original approvals for '+affected.map(t=>t.accountId+' ('+t.renewalDate+')').join(', ')+'.':'',
  rows.some(r=>r.sourceGap)?'Missing or conflicting contract rates. Rows with a sourceGap show the approval as history only and are excluded from totals. Compare the original and corrected terms.':'',
 ].filter(Boolean)
 const partial=warnings.length>0||to>asOf.slice(0,10)||unlinked.results.length>0||doubted||[...totals.values()].some(total=>total.awaitingBilling.terms)
 return {rows,native:[...totals].map(([currency,total])=>({currency,...total,confirmed:confirmedTotals(contracts.get(currency)??[])})),unlinked:unlinked.results.map(r=>({...r,name:names.get(r.accountId)!})),
  coverage:partial?'partial':'complete',reason:warnings.length?warnings.join(' ')
   :partial?'The window is unfinished, some decisions name no renewal'+(doubted?', a decided subscription may be the recorded contract again':'')+' or reported billing does not show a renewed term.':'Every decision in the window.'}
}

const text={type:'string'},count={type:'integer',minimum:0},nullable={type:['string','null']},money={type:['integer','null'],minimum:0}
const fields=(properties:Record<string,JsonSchema>)=>objectSchema(properties,Object.keys(properties))
const list=(items:object)=>({type:'array',items})
export const worklistFields={rows:list(fields({
 rank:count,priority:{type:'integer',minimum:1,maximum:4},accountId:identifier,name:text,renewalId:nullable,uri:nullable,dueOn:nullable,daysLeft:{type:['integer','null']},
 invoice:{...fields({reference:text,currency:text,balanceMinor:count,observedAt:text,dueDate:text,stale:{type:'boolean'},status:{enum:['no-balance','open','check-billing','overdue']}}),type:['object','null']},
 noticeDeadline:nullable,currency:nullable,arrMinor:money,termMonths:money,termMinor:money,offer:{enum:['offer','do-not-offer',null]},stage:nullable,forecast:nullable,health:text,signals:list(fields({kind:text,detail:text})),
 openTasks:count,nextTaskDue:nullable,decisionDraft:{enum:['waiting-for-approval','out-of-date',null]},
})),omitted:count,unlisted:count,contactRequests:list(fields({
 requestId:identifier,accountId:identifier,name:text,message:{enum:['renewal','playbook']},askedAt:text,stopped:{type:'boolean'},ownerActive:{type:'boolean'},
})),contactRequestsOmitted:count}
export const decisionFields={rows:list(fields({
 accountId:identifier,name:text,renewalId:identifier,uri:text,dueOn:text,approvedAt:text,outcome:text,currency:text,beforeArrMinor:count,afterArrMinor:count,billing:{enum:['confirmed','awaiting','contradicted','not-reported',null]},
 sourceGap:{enum:[null,'missing_source','conflicting_source']},
 saved:{type:'boolean'},recordedRisks:list(text),reason:text,evidence:text,
})),native:list(fields({currency:text,confirmed:confirmedSchema,...Object.fromEntries(measures.map(key=>[key,fields({terms:count,arrMinor:count})]))})),
unlinked:list(fields({accountId:identifier,name:text,outcome:text,dueOn:text,approvedAt:text}))}
