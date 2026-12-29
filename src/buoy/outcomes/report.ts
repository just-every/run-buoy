import { insist, now,stmt } from '../core'
import { csvText } from '../csv'
import { evaluated } from '../segments'
import { snapshot, fence, definitions } from '../segments/snapshot'
import {readRenewals} from './renewals'
import type { Definition, ReportRow, Subject } from './types'
export const OUTCOME_INTERPRETATION = 'This is an observational comparison, never proof of causation. Differences may reflect which accounts received tasks or other account differences.'
export async function outcomeState(db:D1Database) {
 // One transactional read keeps current input revisions and report subjects consistent.
 const measured=await snapshot(db),at=now()
 const renewals=await readRenewals(db,measured.value.renewals.decisions,true)
 const result=await db.batch<Record<string,unknown>>([
  fence(db,measured),
  db.prepare('SELECT * FROM buoy_outcomes ORDER BY started_at,id'),
  db.prepare('SELECT o.*,json_extract(a.document,\'$.name\') AS name FROM buoy_outcome_accounts o JOIN buoy_accounts a ON a.id=o.account_id ORDER BY a.id'),stmt(db,'DELETE FROM buoy_assertions')])
 const image=measured.value,on=new Date().toISOString().slice(0,10),accounts=evaluated(image,on)
 const inputs=(id:string)=>{const a=accounts.find(a=>a.account.id===id)!;return {asOf:on,revision:a.account.revision,billing:a.account.billing,support:a.account.support,health:a.assessment}}
 const reports=result[1].results as unknown as ReportRow[],subjects=result[2].results as unknown as (Subject&{name:string})[]
 const summarize=(cohort:Subject['cohort'],report:ReportRow,kind:string)=>subjects.filter(s=>s.report_id===report.id&&s.cohort===cohort).map(s=>{
  const observed=kind==='renewed'?renewals.review(report,s,at):undefined
  return {accountId:s.account_id,name:s.name,taskId:s.task_id,runId:s.run_id??null,currentInputs:inputs(s.account_id),
   ...observed??{reachedAt:s.reached_at,evidence:s.evidence,elapsedHours:s.reached_at?(Date.parse(s.reached_at)-Date.parse(report.started_at))/3600000:null,
    status:s.reached_at?'reached':(report.closed_at||at>report.deadline)?'missed':'observing'}}
 })
 const mean=(items:ReturnType<typeof summarize>,startedAt:string)=>{const reached=items.filter(s=>s.status==='reached');return reached.length&&reached.every(s=>s.reachedAt)?reached.reduce((sum,s)=>sum+(Date.parse(s.reachedAt!)-Date.parse(startedAt))/3600000,0)/reached.length:null}
 return {segments:definitions(image).map(s=>({id:s.id,name:s.name})),reports:reports.map(row=>{
  const definition=JSON.parse(row.document) as Definition
  const enrolled=summarize('enrolled',row,definition.kind),comparison=summarize('comparison',row,definition.kind)
  const rate=(items:typeof enrolled)=>items.length?items.filter(s=>s.status==='reached').length/items.length:0
  const review=[...enrolled,...comparison].some(s=>s.status==='disputed'||s.status==='reached'&&!s.reachedAt)
  const interpretation=OUTCOME_INTERPRETATION+(review?' Conflicting decisions give no credit. Rates count verified renewals over the full cohorts. A separate renewal can establish success without a known first observation time.':'')
  return {...definition,interpretation,id:row.id,startedAt:row.started_at,deadline:row.deadline,enrolled,comparison,rate:rate(enrolled),comparisonRate:rate(comparison),meanHours:mean(enrolled,row.started_at),comparisonMeanHours:mean(comparison,row.started_at)}
 })}
}
export async function outcomeReport(db:D1Database,reportId:string){const report=(await outcomeState(db)).reports.find(r=>r.id===reportId);insist(report,'Outcome report not found.',404);return report}
export function outcomeCsv(report:Awaited<ReturnType<typeof outcomeReport>>){
 return csvText([['Cohort','Account id','Account','Status','First observed UTC','Elapsed hours','Evidence','Current inputs (not outcome snapshot)','Interpretation'],...(['enrolled','comparison'] as const).flatMap(kind=>report[kind].map(a=>[kind,a.accountId,a.name,a.status,a.reachedAt,a.elapsedHours,a.evidence,JSON.stringify(a.currentInputs),report.interpretation]))])
}
