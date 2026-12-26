import {stmt} from '../core'
import {daysUntil,noticeSignals} from '../door/notice-signals'
import type {Account} from '../health'
import {annualTotals,signedTerm} from '../revenue/model'
import {revenueInputs} from '../revenue/snapshot'
import type {RenewalPaperwork} from '../revenue/types'
import {billingConfirmation,heldByBilling} from '../subscription'
import {renewalBasis} from './agreements'
import type {Renewal} from './index'
import {renewalNoticeDeadline} from './paperwork'
import {contractDates,replacedRenewals} from './replaced'
import {JUDGED_SQL,readRenewal} from './judged'

type Decision={accountId?:unknown;renewalId?:unknown;renewalDate?:unknown;outcome?:unknown;recordedBy?:unknown;recordedAt?:unknown}

/** Every term that still needs an answer, or whose answer billing does not show yet, with the money it is about.
 * The agent's worklist, the weekly mail and the first page read the same ones, so none of them knows a day the others miss. */
export async function openTerms<Row extends Account>(db:D1Database,accounts:Row[],decisions:Decision[],today:string){
 const renewals=await stmt(db,`SELECT id,account_id AS accountId,document,paperwork,judgedAt FROM buoy_renewals LEFT JOIN (${JUDGED_SQL}) j ON j.record_id=id
  WHERE account_id IN (SELECT value FROM json_each(?)) ORDER BY json_extract(document,'$.renewalDate'),id`,JSON.stringify(accounts.map(a=>a.id))).all<Record<string,string>>()
 const inputs=await revenueInputs(db,today)
 const readTerm=({id,accountId,document,paperwork,judgedAt}:Record<string,string>)=>{
  const paper=JSON.parse(paperwork??'{}') as RenewalPaperwork,autoRenew=paper.autoRenew?.value
  return {...readRenewal({...JSON.parse(document),id,accountId} as Renewal,paperwork,judgedAt),noticeDays:paper.noticeDays?.value,autoRenew:autoRenew??null,renewsItself:autoRenew===true}
 }
 const terms=new Map<string,ReturnType<typeof readTerm>[]>(accounts.map(a=>[a.id,[]]))
 for(const row of renewals.results)terms.get(row.accountId)?.push(readTerm(row))
 const revenue=new Map(inputs.accounts.map(r=>[r.accountId,r]))
 const sources=new Map((Array.isArray(inputs.value)?inputs.value:inputs.value.accounts).map(r=>[r.accountId,r]))
 const rows=accounts.flatMap(account=>{
  const {id:accountId}=account,read=terms.get(accountId)??[],current=revenue.get(accountId)
  // One agreement is one row. An open question stands on the contract's renewal, or on the billed one until that opens.
  const asked=(term:typeof read[number])=>renewalBasis(term).questions,onContract=new Set(read.filter(r=>!r.apart&&!r.outcome).flatMap(asked).map(question=>question.subscriptionId))
  const all=read.filter(r=>!r.apart||r.apart==='question'&&!onContract.has(r.sourceSubscriptionId!))
  // The next answer is due at the end of the last terms agreed, not of the running ones.
  const next=current?.upcoming.at(-1),latest=next??current,contract=latest?.contract,contractEnd=contract?.contractEnd??account.renewalDate
  let represented=all.some(r=>r.renewalDate===contractEnd)
  // A deferral stays open until a subsequent term replaces it. Billing has its own periods.
  const open=all.filter(r=>!r.outcome||r.outcome==='deferred'&&(r.renewalDate===contractEnd||r.sourceKind&&r.renewalDate>contractEnd))
  if(contract&&latest.versionId&&!represented){
   // A corrected end is not another opportunity. The decision keeps its original
   // dates, but a deferred answer still needs attention on the corrected days.
   const versions=sources.get(accountId)?.terms?.map(t=>({...t,id:t.versionId}))??[{id:latest.versionId,recordedAt:latest.recordedAt!,contract}]
   const prior=replacedRenewals(versions,all.filter(r=>r.outcome),contractDates).get(latest.versionId)
   if(prior?.length){
    represented=true
    const deferred=prior.find(r=>r.outcome==='deferred')
    if(deferred){
     // Quote the current terms unless the owner chose billing as the source of the sum.
     const amount=deferred.agreement?.sum==='stripe'?{}:{currency:contract.currency,expectedArrMinor:annualTotals(contract).arrMinor}
     const corrected={...deferred,...amount,contractStart:contract.contractStart,renewalDate:contractEnd,
      noticeDeadline:renewalNoticeDeadline(contractEnd,account,deferred.noticeDays)}
     open.push({...corrected,...signedTerm(corrected)})
    }
   }
  }
  if(!open.length&&represented&&all.at(-1)?.outcome==='churned')return []
  // A renewal that reported billing does not show is decided, but not won yet.
  const due=[...open,...all.filter(r=>heldByBilling(r,account.subscription))]
  // A renewal opens some months ahead. Later accounts use their recorded date.
  // One read from billing opens on its own period, so it says nothing of the recorded terms and their last notice day.
  const beside=due.length>0&&due.every(r=>r.sourceKind)&&contractEnd>=today&&!represented
  // A later agreement can be in the requested window before its opportunity opens.
  const upcoming=next&&!represented&&due.some(r=>!r.sourceKind)
  const work=due.length&&!beside&&!upcoming?due:[...due,null]
  return work.flatMap(term=>{
   const held=term?.outcome?.startsWith('renewed')?billingConfirmation(term.outcome,term.renewalDate,account.subscription):null
   const dueOn=term?.renewalDate??(represented?null:contractEnd)
   // Without recorded terms the reported subscription still gives the money at stake.
   const {currency,arrMinor}=term?{currency:term.currency,arrMinor:term.expectedArrMinor}:
    next?{currency:next.contract.currency,arrMinor:annualTotals(next.contract).arrMinor}:
    current&&current.revenue.arrMinor!==null&&current.revenue.arrMinor!==undefined?{currency:current.revenue.currency??null,arrMinor:current.revenue.arrMinor}:
    {currency:account.subscription?.currency??null,arrMinor:account.subscription?.arrMinor??null}
   const answers=dueOn===null?[]:decisions.filter(d=>!d.renewalId&&d.accountId===accountId&&d.renewalDate===dueOn)
   const loose=answers.find(d=>!String(d.recordedBy).startsWith('agent:'))
   // Without recorded terms there is no renewal to name, so a loss a person approved is the whole answer.
   const termless=!term&&!contract
   if(termless&&loose?.outcome==='churned')return []
   return [{account,term,dueOn,daysLeft:dueOn===null?null:daysUntil(dueOn,today),held,loose,termless,currency,arrMinor,
    /** Subscriptions that may be this agreement or a second one. Their sums are in doubt. */
    questions:term?asked(term):beside?due.filter(r=>r.apart==='question'&&!r.noticeDeadline).flatMap(asked):[],
    /** Recorded terms without a renewal of their own yet, next to one read from billing. */
    beside:beside&&!term,
    /** The customer's answer to these terms is recorded, whoever recorded it and on whichever page. */
    answered:!!term?.outcome&&term.outcome!=='deferred'||answers.some(d=>d.outcome!=='deferred'),
    notice:noticeSignals({account,term,dueOn,held:!!held,answered:!!loose,today})}]
  })
 })
 return {rows,rates:inputs.value}
}
