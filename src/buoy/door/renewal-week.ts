import type {state} from '../accounts'
import {stmt} from '../core'
import type {JsonSchema} from '../../modules/agent-door/index.ts'
import {NOTICE_UNCONFIRMED,NO_RISK_SIGNAL,billingRisks} from '../health'
import {messageOf} from '../outreach/joined'
import {openRequests} from '../outreach/requests'
import {APPROVER_SQL} from '../renewals/outcomes'
import {billingConfirmation,heldByBilling} from '../subscription'
import {convertMinor,selectedRate} from '../revenue/fx'
import {revenueInputs,revenueRateTable} from '../revenue/snapshot'
import {TERM_MEANING,annualTotals} from '../revenue/model'
import type {Renewal} from '../renewals'
import {renewalBasis} from '../renewals/agreements'
import {JUDGED_SQL,readRenewal} from '../renewals/judged'
import type {RenewalPaperwork} from '../revenue/types'
import {SOON,daysUntil,noticeSignals} from './notice-signals'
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
 worklist:`Undecided renewals due in [from,to) or already past due, plus later accounts with a current signal or a last notice day within ${SOON} days. Priority 1 has a risk signal, or is due or has its last notice day within ${SOON} days, or got an offer and has not answered it with that day near or past, 2 has an open growth opportunity, 3 is any other renewal in the window, 4 is due later with a signal, or decided and waiting for billing to show the new term. A decided renewal returns to 1 when billing shows a cancellation instead, or shows no new term by the renewal date. Priority 1 starts with the last notice days within ${SOON} days, nearest first. Otherwise, within a priority, ARR at the renewal-date USD rate divided by days left, largest first, or days left alone while a listed currency has no rate. Amounts are native minor units. ${TERM_MEANING} They are also null before a renewal opens. dueOn is the last day the current term covers, or for a renewal read from billing the day its reported period ends. A contract and a subscription that are one agreement are one row. A one-agreement-or-two signal is an open question with the sum in doubt, which arrMinor leaves out. A forecast of not-judged means nobody has given one. offer is whether the owner decided to propose another term, null while undecided. contactRequests are customers who asked in a renewal or playbook message to be contacted and whom nobody has answered yet, whatever their renewal, the longest wait first. ownerActive is false when nobody active owns the account, so tell your sponsor first. stopped means somebody there wants no mail: phone or meet, never write. Once it is really done, close the request with buoy.outreach.answered. Only customers recorded in Buoy can appear here. The order is a starting point, not a churn prediction.`,
 decisions:'Renewal decisions a person approved, or an agent recorded under company policy, in [from,to), whenever the term is due, in native minor units. Every amount is ARR, a yearly rate, not the money a shorter term brings. Renewed is the resulting ARR of every renewal, including grown, reduced and saved ones. Saved is the ARR kept on renewals recorded at-risk before approval and claims no cause. Awaiting billing is the resulting ARR of renewals whose reported subscription does not show the new term yet or shows a cancellation. It is in no other total. Grown, reduced and lost are the change from the term\'s prior ARR. Deferred is still undecided. Unlinked decisions named no renewal and carry no amount.',
}

function healthSignals(account:Book['accounts'][number],today:string):Signal[]{
 const {health}=account
 // A published scorecard sets the band alone. A billing warning still needs its money seen.
 if(health.status!=='at-risk')return billingRisks(account,today).map(detail=>({kind:'billing',detail:detail.slice(0,500)}))
 // Give the matched values once, without each measure's full provenance.
 const measures=health.adoptionMeasures??[]
 return [...health.reasons.filter(reason=>reason!==NO_RISK_SIGNAL&&reason!==NOTICE_UNCONFIRMED&&!measures.some(m=>reason.startsWith(m.reason))),
  ...measures.filter(m=>m.health&&m.matched).map(m=>`${m.name}: ${m.metric} is ${m.subjects.filter(s=>s.matched).map(s=>s.value===null?'missing':Math.round(s.value*1000)/1000).join(', ')}`),
 ].map(detail=>({kind:'health',detail:detail.slice(0,500)}))
}

export async function worklist(db:D1Database,book:Book,{from,to,asOf}:Window){
 const today=asOf.slice(0,10),ids=JSON.stringify(book.accounts.map(a=>a.id))
 const [renewals,departures,growth,answers]=await db.batch<Record<string,string>>([
  stmt(db,`SELECT id,account_id AS accountId,document,paperwork,judgedAt FROM buoy_renewals LEFT JOIN (${JUDGED_SQL}) j ON j.record_id=id
   WHERE account_id IN (SELECT value FROM json_each(?)) ORDER BY json_extract(document,'$.renewalDate'),id`,ids),
  stmt(db,`SELECT h.account_id AS accountId,substr(max(h.recorded_at),1,10) AS day FROM buoy_hierarchy_history h
   WHERE json_type(h.new_value,'$.championDeparture')='object' AND h.account_id IN (SELECT value FROM json_each(?))
   AND NOT EXISTS(SELECT 1 FROM buoy_stakeholder_roles s WHERE s.account_id=h.account_id AND s.role='champion') GROUP BY h.account_id`,ids),
  stmt(db,`SELECT e.account_id AS accountId,e.stage,n.title FROM buoy_expansions e JOIN buoy_inbox n ON n.id=e.notice_id
   WHERE e.stage NOT IN ('won','lost') AND e.account_id IN (SELECT value FROM json_each(?)) ORDER BY e.created_at,e.id`,ids),
  // A renewal that took in another keeps the answers to both messages. The last one stands.
  stmt(db,`SELECT r.id AS renewalId,o.response,substr(o.responded_at,1,10) AS day FROM buoy_outreach o JOIN buoy_renewals r ON ${messageOf('r.id')}
   WHERE o.response IS NOT NULL AND r.account_id IN (SELECT value FROM json_each(?)) ORDER BY o.responded_at,o.id`,ids),
 ])
 const inputs=await revenueInputs(db,today),rates=revenueRateTable(inputs.value)
 const readTerm=({id,accountId,document,paperwork,judgedAt}:Record<string,string>)=>({...readRenewal({...JSON.parse(document),id,accountId} as Term,paperwork,judgedAt),
  renewsItself:!!paperwork&&(JSON.parse(paperwork) as RenewalPaperwork).autoRenew?.value===true})
 const terms=new Map<string,ReturnType<typeof readTerm>[]>(book.accounts.map(a=>[a.id,[]]))
 for(const row of renewals.results)terms.get(row.accountId)?.push(readTerm(row))
 const drafts=(book.proposals as {accountId?:unknown;kind?:unknown;status?:unknown;accountRevision?:unknown}[]).filter(p=>p.kind==='renewal'&&p.status==='prepared')
 const left=new Map(departures.results.map(r=>[r.accountId,r.day])),revenue=new Map(inputs.accounts.map(r=>[r.accountId,r]))
 const answered=new Map(answers.results.map(row=>[row.renewalId,row]))
 const unrated=new Set<string>()
 const rows=book.accounts.flatMap(account=>{
  const {id:accountId,name,revision}=account,read=terms.get(accountId)??[],current=revenue.get(accountId)
  // One agreement is one row. An open question stands on the contract's renewal, or on the billed one until that opens.
  const asked=(term:typeof read[number])=>renewalBasis(term).questions,onContract=new Set(read.filter(r=>!r.apart&&!r.outcome).flatMap(asked).map(question=>question.subscriptionId))
  const all=read.filter(r=>!r.apart||r.apart==='question'&&!onContract.has(r.sourceSubscriptionId!))
  // The next answer is due at the end of the last terms agreed, not of the running ones.
  const agreed=current?.upcoming.at(-1)?.contract,contractEnd=(agreed??current?.contract)?.contractEnd??account.renewalDate
  // A deferred term still needs an answer until a later contract replaces it.
  const open=all.filter(r=>!r.outcome||r.outcome==='deferred'&&contractEnd<=r.renewalDate)
  const decided=new Set(all.map(r=>r.renewalDate))
  if(!open.length&&all.at(-1)?.outcome==='churned')return []
  // A renewal that reported billing does not show is decided, but not won yet.
  const due=[...open,...all.filter(r=>heldByBilling(r,account.subscription))]
  // A renewal opens some months ahead. Later accounts use their recorded date.
  return (due.length?due:[null]).flatMap(term=>{
   const held=term?.outcome?.startsWith('renewed')?billingConfirmation(term.outcome,term.renewalDate,account.subscription):null
   const dueOn=term?.renewalDate??(decided.has(contractEnd)?null:contractEnd)
   const daysLeft=dueOn===null?null:daysUntil(dueOn,today)
   const inWindow=dueOn!==null&&dueOn<to&&(dueOn>=from||dueOn<today)
   // Without recorded terms the reported subscription still gives the money at stake.
   const {currency,arrMinor}=term?{currency:term.currency,arrMinor:term.expectedArrMinor}:
    agreed?{currency:agreed.currency,arrMinor:annualTotals(agreed).arrMinor}:
    current&&current.revenue.arrMinor!==null&&current.revenue.arrMinor!==undefined?{currency:current.revenue.currency??null,arrMinor:current.revenue.arrMinor}:
    {currency:account.subscription?.currency??null,arrMinor:account.subscription?.arrMinor??null}
   const signals=healthSignals(account,today)
   if(!held&&term?.forecast==='at-risk')signals.push(...(term.riskReasons.length?term.riskReasons:['Forecast at-risk with no reason recorded.']).map(detail=>({kind:'recorded-risk',detail})))
   if(term?.outcome==='deferred')signals.push({kind:'deferred',detail:`This decision was deferred on ${term.approvedAt?.slice(0,10)}.`})
   const loose=dueOn===null?undefined:book.decisions.find(d=>d.accountId===accountId&&d.renewalDate===dueOn&&!String(d.recordedBy).startsWith('agent:'))
   // Without recorded terms there is no renewal to name, so a loss a person approved is the whole answer.
   const termless=!term&&!agreed&&!current?.contract
   if(termless&&loose?.outcome==='churned')return []
   if(loose&&!term?.outcome)signals.push({kind:'unlinked-decision',detail:`A person approved "${loose.outcome}" on ${String(loose.recordedAt).slice(0,10)} ${termless?'before any terms were recorded, so the renewal and its amount are':'without naming this renewal, so its amount is'} not recorded.`})
   if(left.has(accountId))signals.push({kind:'champion-left',detail:`Champion departure confirmed ${left.get(accountId)}. No current champion.`})
   const grows=growth.results.filter(r=>r.accountId===accountId).map(r=>({kind:'growth',detail:`${r.title} (${r.stage})`}))
   // Billing cannot show the new term before it starts, so waiting alone is not urgent.
   const waiting=held?.status==='awaiting'&&daysLeft!>0&&!signals.length
   if(held)signals.push({kind:held.status==='contradicted'?'billing-contradicts':'awaiting-billing',detail:`Renewal decided on ${term!.approvedAt?.slice(0,10)}, but ${held.reference}, observed ${held.observedAt}, ${held.status==='contradicted'?'shows a cancellation and no new term':'does not show the new term yet'}.`.slice(0,500)})
   const notice=noticeSignals({account,term,dueOn,held:!!held,answered:!!loose,today}),urgent=notice.soon||notice.risks.length>0
   const doubts=term?asked(term).map(({words})=>({kind:'one-agreement-or-two',detail:(words+' Answer it with buoy.renewal.agreement.').slice(0,500)})):[]
   const pressed=answered.get(term?.id??'')
   if(!inWindow&&!signals.length&&!grows.length&&!urgent&&!doubts.length&&!pressed)return []
   const priority=urgent?1:!inWindow||waiting?4:signals.length||daysLeft!<=SOON?1:grows.length?2:3
   signals.push(...notice.risks,...notice.dates,...doubts)
   if(inWindow&&!held&&daysLeft!<=SOON)signals.push({kind:'due-soon',detail:daysLeft!<0?`Ended ${-daysLeft!} days ago with no decision.`:`Due in ${daysLeft} days with no decision.`})
   if(pressed)signals.push({kind:'message-answered',detail:`On ${pressed.day} the customer ${answerWords[pressed.response]}`})
   signals.push(...notice.notes.filter(note=>!signals.some(s=>s.detail===note.detail)))
   const tasks=book.tasks.filter(t=>t.accountId===accountId&&!t.completedAt),draft=drafts.find(p=>p.accountId===accountId)
   const usd=arrMinor===null||!currency?null:convertMinor(arrMinor,currency,selectedRate(rates,currency,dueOn??today))
   if(usd===null&&arrMinor!==null&&currency)unrated.add(currency)
   return [{noticeLeft:notice.soon?notice.left!:Infinity,weight:usd===null?-1:usd/Math.max(daysLeft??365,1),row:{
    priority,accountId,name,renewalId:term?.id??null,uri:term?renewalUri(term.id):null,dueOn,daysLeft,noticeDeadline:notice.deadline,
    currency,arrMinor,termMonths:term?.termMonths??null,termMinor:term?.termMinor??null,offer:term?.offer?.decision??null,stage:term?.stage??null,forecast:term?.forecast??null,health:account.health.status,signals:[...signals,...grows],
    openTasks:tasks.length,nextTaskDue:tasks.length?String(tasks[0].dueDate):null,
    decisionDraft:!draft?null:draft.accountRevision===revision?'waiting-for-approval':'out-of-date',
   }}]
  })
 })
 // Amounts without a common currency cannot be ranked. An unknown one is never the smallest.
 const order=unrated.size?(a:typeof rows[number],b:typeof rows[number])=>(a.row.daysLeft??Infinity)-(b.row.daysLeft??Infinity)||0:(a:typeof rows[number],b:typeof rows[number])=>b.weight-a.weight
 // A notice day cannot be made up for, and a customer who was just moved in has no amount yet. The nearest such day leads.
 rows.sort((a,b)=>a.row.priority-b.row.priority||a.noticeLeft-b.noticeLeft||order(a,b)||a.row.accountId.localeCompare(b.row.accountId))
 const listed=new Set(rows.map(({row})=>row.accountId)).size
 const waiting=await openRequests(db,book.accounts.map(a=>a.id),[],LIMIT)
 return {rows:rows.slice(0,LIMIT).map(({row},index)=>({rank:index+1,...row})),omitted:Math.max(rows.length-LIMIT,0),unlisted:book.accounts.length-listed,
  contactRequests:waiting.requests.map(({id,accountId,accountName,message,askedAt,stopped,ownerActive})=>({requestId:id,accountId,name:accountName,message,askedAt,stopped,ownerActive})),contactRequestsOmitted:waiting.omitted,
  coverage:'complete',reason:'Every visible account assessed on its recorded evidence. Unlisted accounts are not due and have no current signal, or their renewal is decided and not held back by reported billing.'
   +(unrated.size?` Rows of one priority are in order of days left, after those with a last notice day this week, because no exchange rate is entered for ${[...unrated].sort().join(', ')}.`:'')}
}

const buckets={renewed:null,'renewed-with-expansion':'grown','renewed-with-contraction':'reduced',churned:'lost',deferred:'deferred'} as const
const measures=['renewed','saved','grown','reduced','lost','deferred','awaitingBilling'] as const
export async function decisions(db:D1Database,book:Book,{from,to,asOf}:Window){
 const names=new Map(book.accounts.map(a=>[a.id,a.name])),subscriptions=new Map(book.accounts.map(a=>[a.id,a.subscription])),ids=JSON.stringify([...names.keys()])
 const [decided,unlinked]=await db.batch<Record<string,string>>([
  // The last at-risk edit keeps the reasons even if the forecast later improved.
  stmt(db,`SELECT r.id,r.account_id AS accountId,r.document,
   (SELECT json_extract(h.new_value,'$.riskReasons') FROM buoy_renewal_history h WHERE h.record_id=r.id AND h.field_key='pipeline'
    AND json_extract(h.new_value,'$.forecast')='at-risk' ORDER BY h.recorded_at DESC,h.id DESC LIMIT 1) AS risk
   FROM buoy_renewals r WHERE r.account_id IN (SELECT value FROM json_each(?)) AND json_type(r.document,'$.outcome')='text'
   AND ${APPROVER_SQL} AND json_extract(r.document,'$.approvedAt')>=? AND json_extract(r.document,'$.approvedAt')<?
   ORDER BY json_extract(r.document,'$.approvedAt'),r.id`,ids,from,to),
  stmt(db,`SELECT d.account_id AS accountId,d.outcome,d.renewal_date AS dueOn,d.recorded_at AS approvedAt FROM buoy_decisions d
   JOIN buoy_proposals p ON p.id=d.proposal_id WHERE d.account_id IN (SELECT value FROM json_each(?)) AND d.recorded_at>=? AND d.recorded_at<?
   AND json_extract(p.payload,'$.renewalId') IS NULL ORDER BY d.recorded_at,d.id`,ids,from,to),
 ])
 const totals=new Map<string,Record<typeof measures[number],{terms:number;arrMinor:number}>>()
 // An answer on a subscription that is, or may be, the recorded contract again counts on the contract alone.
 const answers=decided.results.map(({id,accountId,risk,document})=>({id,accountId,risk,term:JSON.parse(document) as Term})),doubted=answers.some(({term})=>term.apart==='question')
 const rows=answers.filter(({term})=>!term.apart).map(({id,accountId,term,risk})=>{
  const {currency,expectedArrMinor:before,outcome}=term
  const after=outcome==='deferred'?before:term.resultArrMinor??0,subscription=subscriptions.get(accountId),held=heldByBilling(term,subscription)
  const renewed=outcome!.startsWith('renewed')&&!held,saved=renewed&&risk!==null
  let total=totals.get(currency)
  if(!total)totals.set(currency,total=Object.fromEntries(measures.map(key=>[key,{terms:0,arrMinor:0}])) as NonNullable<typeof total>)
  const add=(key:typeof measures[number],amount:number)=>{total[key].terms++;total[key].arrMinor+=amount}
  if(held)add('awaitingBilling',after)
  if(renewed)add('renewed',after)
  if(saved)add('saved',Math.min(before,after))
  const bucket=buckets[outcome as keyof typeof buckets]
  if(bucket&&!held)add(bucket,bucket==='deferred'?before:Math.abs(after-before))
  return {accountId,name:names.get(accountId)!,renewalId:id,uri:renewalUri(id),dueOn:term.renewalDate,approvedAt:term.approvedAt!,outcome:outcome!,currency,
   beforeArrMinor:before,afterArrMinor:after,billing:term.sourceKind==='stripe-test'?null:billingConfirmation(outcome!,term.renewalDate,subscription)?.status??null,saved,recordedRisks:risk?JSON.parse(risk) as string[]:[],reason:term.reason??'',evidence:term.evidence??''}
 })
 const partial=to>asOf.slice(0,10)||unlinked.results.length>0||doubted||[...totals.values()].some(total=>total.awaitingBilling.terms)
 return {rows,native:[...totals].map(([currency,total])=>({currency,...total})),unlinked:unlinked.results.map(r=>({...r,name:names.get(r.accountId)!})),
  coverage:partial?'partial':'complete',reason:partial?'The window is unfinished, some decisions name no renewal'+(doubted?', a decided subscription may be the recorded contract again':'')+' or reported billing does not show a renewed term.':'Every decision in the window.'}
}

const text={type:'string'},count={type:'integer',minimum:0},nullable={type:['string','null']},money={type:['integer','null'],minimum:0}
const fields=(properties:Record<string,JsonSchema>)=>objectSchema(properties,Object.keys(properties))
const list=(items:object)=>({type:'array',items})
export const worklistFields={rows:list(fields({
 rank:count,priority:{type:'integer',minimum:1,maximum:4},accountId:identifier,name:text,renewalId:nullable,uri:nullable,dueOn:nullable,daysLeft:{type:['integer','null']},
 noticeDeadline:nullable,currency:nullable,arrMinor:money,termMonths:money,termMinor:money,offer:{enum:['offer','do-not-offer',null]},stage:nullable,forecast:nullable,health:text,signals:list(fields({kind:text,detail:text})),
 openTasks:count,nextTaskDue:nullable,decisionDraft:{enum:['waiting-for-approval','out-of-date',null]},
})),omitted:count,unlisted:count,contactRequests:list(fields({
 requestId:identifier,accountId:identifier,name:text,message:{enum:['renewal','playbook']},askedAt:text,stopped:{type:'boolean'},ownerActive:{type:'boolean'},
})),contactRequestsOmitted:count}
export const decisionFields={rows:list(fields({
 accountId:identifier,name:text,renewalId:identifier,uri:text,dueOn:text,approvedAt:text,outcome:text,currency:text,beforeArrMinor:count,afterArrMinor:count,billing:{enum:['confirmed','awaiting','contradicted','not-reported',null]},
 saved:{type:'boolean'},recordedRisks:list(text),reason:text,evidence:text,
})),native:list(fields({currency:text,...Object.fromEntries(measures.map(key=>[key,fields({terms:count,arrMinor:count})]))})),
unlinked:list(fields({accountId:identifier,name:text,outcome:text,dueOn:text,approvedAt:text}))}
