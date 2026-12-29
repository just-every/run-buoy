import {pairTotals} from './comparison'
import type {DueRow} from './retention'

function sum(values:number[]){
 if(!values.length)return null
 const total=values.reduce((a,b)=>a+BigInt(b),0n)
 if(total>BigInt(Number.MAX_SAFE_INTEGER))throw new RangeError('Unsafe native total')
 return Number(total)
}
function count(rows:DueRow[]){
 return {commitments:rows.length,accounts:new Set(rows.map(r=>r.accountId)).size}
}
export function counts(rows:DueRow[]){
 const group=(bucket:DueRow['bucket'])=>count(rows.filter(row=>row.bucket===bucket))
 const resolved=rows.filter(r=>r.bucket!=='unresolved')
 return {
  due:count(rows),retained:group('retained'),expanded:group('expanded'),contracted:group('contracted'),
  lost:group('lost'),unresolved:group('unresolved'),renewed:count(resolved.filter(r=>r.bucket!=='lost')),
  decidedByEnd:resolved.filter(r=>r.timing==='by_end').length,decidedLater:resolved.filter(r=>r.timing==='after_end').length,
 }
}

export function nativeTotals(rows:DueRow[]){
 return [...new Set(rows.map(row=>row.currency))].sort().map(currency=>{
  const terms=rows.filter(row=>row.currency===currency)
  const due=terms.flatMap(row=>row.dueArrMinor??[])
  const opening=terms.flatMap(row=>row.opening?.currency===currency?row.opening.arrMinor:[])
  const unresolved=terms.flatMap(row=>row.bucket==='unresolved'?row.dueArrMinor??[]:[])
  const pairs=terms.flatMap(row=>row.dueArrMinor!==null&&row.resultArrMinor!==null?
   [{before:row.dueArrMinor,after:row.resultArrMinor,lost:row.bucket==='lost'}]:[])
  return {
   currency,counts:counts(terms),knownDue:due.length,dueArrMinor:sum(due),
   knownOpening:opening.length,openingArrMinor:sum(opening),unresolvedArrMinor:sum(unresolved),
   ...pairTotals(pairs,sum),
  }
 })
}
