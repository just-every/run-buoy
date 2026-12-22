import type {ConfirmedContract} from '../revenue/types'

export interface ApprovedBy {name:string;at:string}
const same=(a:ConfirmedContract,b:ConfirmedContract)=>a.contractStart===b.contractStart&&a.contractEnd===b.contractEnd&&a.source.reference===b.source.reference
/** Who said yes before an agent recorded an outcome or terms. Read from the kept approval itself, so earlier records name them too.
 * The door forgets a decided call's arguments. The trigger buoy_approved_record keeps what identifies the record in `recorded`.
 * A record without one was allowed by company policy alone. */
export async function approvedBy(db:D1Database){
 const {results}=await db.prepare(`SELECT json_extract(a.saved,'$.recorded.accountId') AS accountId,json_extract(a.saved,'$.recorded.proposalId') AS proposalId,
   COALESCE(json_extract(a.saved,'$.recorded.contract'),json_extract(p.payload,'$.nextContract')) AS contract,a.approvals
  FROM agent_door_approvals a LEFT JOIN buoy_proposals p ON p.id=json_extract(a.saved,'$.recorded.proposalId')
  WHERE a.state='executed' AND json_extract(a.saved,'$.tool') IN ('buoy.renewal.record','buoy.account.contract')`)
  .all<{accountId:string;proposalId:string|null;contract:string|null;approvals:string}>()
 const yes=results.flatMap(({contract,approvals,...row})=>{
  const mark=(JSON.parse(approvals) as ApprovedBy[]).at(-1)
  return mark?[{...row,contract:contract?JSON.parse(contract) as ConfirmedContract:null,by:{name:mark.name,at:mark.at}}]:[]
 })
 return {
  outcome:(proposalId:unknown)=>yes.find(row=>row.proposalId===proposalId)?.by??null,
  terms:(accountId:string,contract:ConfirmedContract)=>yes.findLast(row=>row.accountId===accountId&&row.contract&&same(row.contract,contract))?.by??null,
 }
}
