// In-memory equivalents of the confirmed terms and linked renewals in the
// retention journey. No Worker, database or changes to the records on read.
import {runnerImport} from 'vite'

const {module:{dueBook}}=await runnerImport('./src/buoy/renewals/retention.ts')
const {module:{counts,nativeTotals}}=await runnerImport('./src/buoy/renewals/retention-totals.ts')
const noon=day=>day+'T12:00:00.000Z'

export function paper(id,start,end,arrMinor,on=start,{currency='USD',reference=id,recordedAt=noon(on),corrects}={}){
 const contract={contractStart:start,contractEnd:end,source:{confirmedOn:on,reference},corrects,currency,
  lines:[{product:'Studio',quantity:1,frequency:'annual',amountMinor:arrMinor}]}
 return {id,start,end,arrMinor,currency,on,recordedAt,terms:{id,recordedAt,contract}}
}

export function opportunity(term,outcome=null,resultArrMinor,approvedOn){
 return {id:'renew-'+term.id,revision:'revision-'+term.id,sourceVersionId:term.id,contractStart:term.start,
  renewalDate:term.end,expectedArrMinor:term.arrMinor,currency:term.currency,outcome,
  ...outcome&&{resultArrMinor,approvedAt:approvedOn&&noon(approvedOn),approvedBy:'person:example',reason:'reviewed',evidence:'order '+term.id}}
}

// Supply retained versions newest confirmation first, as in the report read.
export function entry(accountId,contracts,records=[],renewalDate=contracts[0]?.end){
 const renewals=new Map(records.map(r=>[JSON.stringify([r.contractStart,r.renewalDate]),{...r,accountId}]))
 if(renewals.size!==records.length)throw Error('Supply one renewal per period. Put repeated confirmations in the papers.')
 return [accountId,{accountId,renewalDate,contracts,renewals,subscription:null,observations:[]}]
}

export function read(entries,from,to,day){
 const window={from,to,asOf:noon(day)},book=new Map(entries)
 if(book.size!==entries.length)throw Error('Group each account’s papers and renewals in one entry.')
 const report=dueBook(book,window)
 return {...window,...report,counts:counts(report.rows),native:nativeTotals(report.rows)}
}

// A short renewal, a postponed answer and an unaffected comparison.
export function quarters(){
 const clay=paper('C1','2025-04-01','2026-03-31',96000)
 const won=opportunity(clay,'renewed-with-expansion',120000,'2026-04-01')
 const mint=paper('M1','2025-03-01','2026-02-28',60000,'2025-03-01',{currency:'EUR'})
 const wait=opportunity(mint,'deferred',60000,'2026-02-23')
 const reed=paper('R1','2025-03-02','2026-03-01',40000)
 const control=entry('Reed',[reed],[opportunity(reed,'renewed-with-contraction',30000,'2026-03-02')])
 const early=[entry('Clay',[clay],[won]),entry('Mint',[mint],[wait]),control]
 const moved=paper('C2',clay.start,'2026-04-30',96000,'2026-04-10',{reference:'C1'})
 const next=paper('C3','2026-05-01','2026-06-30',120000,'2026-04-12')
 const revised=paper('M2','2025-04-02','2026-04-01',54000,'2026-04-07',{currency:'EUR',corrects:mint.start})
 const later=[entry('Clay',[next,moved,clay],[won]),entry('Mint',[revised,mint],[wait,opportunity(revised)]),control]
 return {
  first:read(early,'2026-01-01','2026-04-01','2026-04-03'),
  again:read(later,'2026-01-01','2026-04-01','2026-07-03'),
  following:read(later,'2026-04-01','2026-07-01','2026-07-03'),
 }
}

if(import.meta.main)for(const [visit,{from,to,asOf,rows,counts,native,excluded}] of Object.entries(quarters())){
 console.log(visit,from,'to',to,'as of',asOf)
 console.log(counts.due.commitments,'due across',counts.due.accounts,'accounts,',counts.decidedByEnd,'decided by end,',
  counts.decidedLater,'later,',counts.unresolved.commitments,'unresolved')
 for(const row of rows){
  console.log(row.dueOn,row.accountId,row.source?.id??'missing source',row.renewalId??'no renewal',row.bucket,row.timing,
   row.currency,row.dueArrMinor??'unknown','→',row.resultArrMinor??'unknown',row.gaps.join(', '))
 }
 console.table(native,['currency','knownOpening','openingArrMinor','knownDue','dueArrMinor','unresolvedArrMinor'])
 console.table(native,['currency','comparable','resolvedDueArrMinor','retainedArrMinor','expansionArrMinor','contractionArrMinor','resultArrMinor'])
 if(excluded.length)console.table(excluded)
}
