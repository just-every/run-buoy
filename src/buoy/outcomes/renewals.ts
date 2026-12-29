import {decisionBook,type DecisionConflict,type DecisionImage} from '../renewals/decisions'
import type {ReportRow,Subject} from './types'

type Receipt=DecisionConflict&{id:string;outcome:string;recordedAt:string;reason:string;evidence:string}
const receipts=(reviewOnly:boolean)=>`SELECT d.id,d.account_id AS accountId,d.outcome,d.recorded_at AS recordedAt,d.reason,d.evidence,
 d.renewal_date AS renewalDate,json_extract(p.payload,'$.renewalId') AS renewalId
 FROM buoy_decisions d JOIN buoy_proposals p ON p.id=d.proposal_id
 ${reviewOnly?'WHERE d.account_id IN (SELECT value FROM json_each(?))':''} ORDER BY d.recorded_at,d.id`

export async function readRenewals(db:D1Database,source:DecisionImage,reviewOnly=false){
 const {contested,conflicts}=decisionBook(source)
 // Reports already own their first observation. Only accounts with a
 // disagreement need their original receipts checked on a return visit.
 const query=db.prepare(receipts(reviewOnly))
 const selected=reviewOnly?query.bind(JSON.stringify(conflicts.map(c=>c.accountId))):query
 const rows=reviewOnly&&!conflicts.length?[]:(await selected.all<Receipt>()).results
 const decisions=rows.map(d=>({...d,disputed:contested(d)}))
 const citation=(d:Receipt)=>`Approved renewed decision ${d.id} at ${d.recordedAt}: ${d.reason}; ${d.evidence}`
 const renewed=(d:typeof decisions[number])=>d.outcome==='renewed'&&!d.disputed
 const during=(report:ReportRow,accountId:string,at:string)=>decisions.filter(d=>d.accountId===accountId&&
  d.recordedAt>=report.started_at&&d.recordedAt<=report.deadline&&d.recordedAt<=at)
 return {
  // A later deferral can be the baseline for new work after a prior win.
  latest:new Map(decisions.map(d=>[d.accountId,d])),
  observed(report:ReportRow,accountId:string,at:string){
   const first=during(report,accountId,at).find(renewed)
   return first?citation(first):null
  },
  // Old reports can already cite a contested approval. Never rewrite it,
  // move its observation time to a different receipt or infer a miss.
  review(report:ReportRow,subject:Subject,at:string){
   const answers=during(report,subject.account_id,at)
   if(!answers.some(d=>d.disputed&&(!subject.reached_at||d.recordedAt<=subject.reached_at)))return
   const original=answers.find(d=>subject.evidence?.startsWith(`Approved renewed decision ${d.id} at ${d.recordedAt}:`))
   if(original&&!original.disputed)return
   const other=subject.reached_at&&answers.find(renewed)
   const note=subject.reached_at?` Original observation ${subject.reached_at} · ${subject.evidence??''}`:''
   return {status:other?'reached':'disputed',reachedAt:null,elapsedHours:null,
    evidence:'Conflicting decisions. Review the original approvals.'+note+
     (other?' Separate renewal in the window, first observation time unknown. '+citation(other):'')}
  },
 }
}
