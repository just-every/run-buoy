import {stmt} from '../core'
import {daysUntil,noticeSignals} from '../door/notice-signals'
import type {Account} from '../health'
import {annualTotals,signedTerm} from '../revenue/model'
import {revenueInputs} from '../revenue/snapshot'
import type {RenewalPaperwork} from '../revenue/types'
import {billingConfirmation,heldByBilling} from '../subscription'
import {renewalBasis} from './agreements'
import type {Renewal} from './index'
import {byDecisionDate,type DecisionConflict} from './decisions'
import {deferredTerms} from './deferred'
import {contractDates,periodKey} from './replaced'
import {termBook} from './term-book'
import {JUDGED_SQL,readRenewal} from './judged'

type Decision={accountId?:unknown;renewalId?:unknown;renewalDate?:unknown;outcome?:unknown;recordedBy?:unknown;recordedAt?:unknown}

/** Every term that still needs an answer, or whose answer billing does not show yet, with the money it is about.
 * The agent's worklist, the weekly mail and the first page read the same ones, so none of them knows a day the others miss. */
export async function openTerms<Row extends Account>(db:D1Database,accounts:Row[],decisions:Decision[],today:string,revenueOn=today,review:DecisionConflict[]=[]){
 const disputed=new Set(review.map(r=>r.renewalId))
 const renewals=await stmt(db,`SELECT id,account_id AS accountId,document,paperwork,judgedAt FROM buoy_renewals LEFT JOIN (${JUDGED_SQL}) j ON j.record_id=id
  WHERE account_id IN (SELECT value FROM json_each(?)) ORDER BY json_extract(document,'$.renewalDate'),id`,JSON.stringify(accounts.map(a=>a.id))).all<Record<string,string>>()
 const inputs=await revenueInputs(db,revenueOn)
 const readTerm=({id,accountId,document,paperwork,judgedAt}:Record<string,string>)=>{
  const paper=JSON.parse(paperwork??'{}') as RenewalPaperwork,autoRenew=paper.autoRenew?.value
  return {...readRenewal({...JSON.parse(document),id,accountId} as Renewal,paperwork,judgedAt),noticeDays:paper.noticeDays?.value,autoRenew:autoRenew??null,renewsItself:autoRenew===true}
 }
 const terms=new Map<string,ReturnType<typeof readTerm>[]>(accounts.map(a=>[a.id,[]]))
 for(const row of renewals.results)terms.get(row.accountId)?.push(readTerm(row))
 const revenue=new Map(inputs.accounts.map(r=>[r.accountId,r]))
 const sources=new Map((Array.isArray(inputs.value)?inputs.value:inputs.value.accounts).map(r=>[r.accountId,r]))
 let duplicates=false
 const rows=accounts.flatMap(account=>{
  const {id:accountId}=account,read=terms.get(accountId)??[],current=revenue.get(accountId)
  // One agreement is one row. An open question stands on the contract's renewal, or on the billed one until that opens.
  const asked=(term:typeof read[number])=>renewalBasis(term).questions,onContract=new Set(read.filter(r=>!r.apart&&!r.outcome).flatMap(asked).map(question=>question.subscriptionId))
  const all=read.filter(r=>!r.apart||r.apart==='question'&&!onContract.has(r.sourceSubscriptionId!))
  // The next answer is due at the end of the last terms agreed, not of the running ones.
  const latest=current?.upcoming.at(-1)??current,contract=latest?.contract,contractEnd=contract?.contractEnd??account.renewalDate
  const versions=sources.get(accountId)?.terms?.map(t=>({...t,id:t.versionId}))??
   (contract&&latest.versionId?[{id:latest.versionId,recordedAt:latest.recordedAt!,contract}]:[])
  const contracts=new Map(all.flatMap(r=>{
   const dates=contractDates(r)
   return dates?[[periodKey(dates),r] as const]:[]
  }))
  const groups=termBook(versions,contracts,r=>r.contractStart),last=groups.at(-1)
  const represented=last?last.opportunities.size>0:all.some(r=>r.renewalDate===contractEnd)
  const superseded=new Set(groups.filter(g=>g.duplicate).flatMap(g=>[...g.opportunities.values()].filter(r=>r!==g.current)))
  duplicates||=groups.some(g=>g.duplicate)
  const counted=all.filter(r=>!superseded.has(r))
  // Every postponed term remains work, even after a successor opens.
  const open=counted.filter(r=>!r.outcome||r.outcome==='deferred'&&(
   r.sourceKind?r.separate||r.renewalDate>=contractEnd:!contract&&r.renewalDate===contractEnd))
  const deferrals=new Map<string,string|undefined>()
  for(const {renewal,current,standing} of groups){
   if(renewal?.outcome!=='deferred'||!current)continue
   deferrals.set(current.id,renewal.approvedAt)
   // A separate corrected opportunity is already open with its own paperwork.
   if(current===renewal){
    const corrected={...renewal,...deferredTerms(renewal,standing,account,renewal.noticeDays)}
    open.push({...corrected,...signedTerm(corrected)})
   }
  }
  // An account answer cannot close two distinct renewals. Use the
  // corrected date of any open deferral, keeping closed siblings too.
  const dates=new Map([...counted,...open].map(r=>[r.id,r]))
  const ambiguous=new Set(byDecisionDate([...dates.values()].map(r=>({
   id:r.id,accountId,renewalDate:r.renewalDate,outcome:r.outcome,uncertain:r.apart==='question'||!!r.questions?.length,
  }))).filter(t=>t.ambiguous).map(t=>t.renewalDate))
  // A renewal that reported billing does not show is decided, but not won yet.
  // The manager can also ask to see conflicting approvals for review.
  // They never reopen a customer notice or a billing follow-up.
  const due=[...open,...counted.filter(r=>heldByBilling(r,account.subscription)||disputed.has(r.id)&&r.outcome&&r.outcome!=='deferred')]
  if(!due.length&&represented&&(last?last.renewal:all.at(-1))?.outcome==='churned')return []
  // A renewal opens some months ahead. Later accounts use their recorded date.
  // One read from billing opens on its own period, so it says nothing of the recorded terms and their last notice day.
  const beside=due.length>0&&due.every(r=>r.sourceKind&&!r.separate)&&contractEnd>=today&&!represented
  // A later agreement can be in the requested window before its opportunity opens.
  const upcoming=contract&&!represented&&due.some(r=>!r.sourceKind||r.separate)
  const work=due.length&&!beside&&!upcoming?due:[...due,null]
  return work.flatMap(term=>{
   const dueOn=term?.renewalDate??(represented?null:contractEnd)
   const conflict=term?disputed.has(term.id):review.some(c=>!c.renewalId&&c.accountId===accountId&&c.renewalDate===dueOn)
   const held=!conflict&&term?.outcome?.startsWith('renewed')?billingConfirmation(term.outcome,term.renewalDate,account.subscription):null
   // Without recorded terms the reported subscription still gives the money at stake.
   const {currency,arrMinor}=term?{currency:term.currency,arrMinor:term.expectedArrMinor}:
    contract?{currency:contract.currency,arrMinor:annualTotals(contract).arrMinor}:
    current&&current.revenue.arrMinor!==null&&current.revenue.arrMinor!==undefined?{currency:current.revenue.currency??null,arrMinor:current.revenue.arrMinor}:
    {currency:account.subscription?.currency??null,arrMinor:account.subscription?.arrMinor??null}
   const answers=dueOn===null||ambiguous.has(dueOn)?[]:decisions.filter(d=>!d.renewalId&&d.accountId===accountId&&d.renewalDate===dueOn)
   const answered=!!term?.outcome&&term.outcome!=='deferred'||answers.some(d=>d.outcome!=='deferred')
   const personal=answers.filter(d=>!String(d.recordedBy).startsWith('agent:'))
   const loose=conflict?undefined:personal.find(d=>d.outcome!=='deferred')??personal[0]
   // Without recorded terms there is no renewal to name, so a loss a person approved is the whole answer.
   const termless=!term&&!contract
   if(termless&&loose?.outcome==='churned')return []
   const deferredAt=term?.outcome==='deferred'?term.approvedAt:term&&deferrals.get(term.id)
   return [{account,term,conflict,deferredAt,dueOn,ambiguous:dueOn!==null&&ambiguous.has(dueOn),daysLeft:dueOn===null?null:daysUntil(dueOn,today),held,loose,termless,currency,arrMinor,
    /** Subscriptions that may be this agreement or a second one. Their sums are in doubt. */
    questions:term?asked(term):beside?due.filter(r=>r.apart==='question'&&!r.noticeDeadline).flatMap(asked):[],
    /** Recorded terms without a renewal of their own yet, next to one read from billing. */
    beside:beside&&!term,
    /** The customer's answer to these terms is recorded, whoever recorded it and on whichever page. */
    answered,notice:noticeSignals({account,term,dueOn,held:!!held,answered,today})}]
  })
 })
 return {rows,rates:inputs.value,warning:duplicates?'Multiple opportunities refer to the same corrected terms. Check the original decisions in renewal retention.':null}
}
