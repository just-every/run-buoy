import {insist} from '../core'
import {spokenAmount} from '../currencies'
import {corrections} from './corrections'
import {annualTotals,signedTerm} from './model'
import {recordedTermsSql,sameDays,standingTerms} from './terms'
import type {ConfirmedContract} from './types'

type Recorded={id:string;recordedAt:string;last?:number;contract:ConfirmedContract}
export async function recordedTerms(db:D1Database,accountId:string):Promise<Recorded[]>{
 const {results}=await db.prepare(recordedTermsSql('?')).bind(accountId).all<{id:string;recorded_at:string;last:number;document:string}>()
 return results.map(row=>({id:row.id,recordedAt:row.recorded_at,last:row.last,contract:JSON.parse(row.document)}))
}
export const nextDay=(day:string,days=1)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10)
const commercial=({currency,contractStart,contractEnd,lines}:ConfirmedContract)=>JSON.stringify([currency,contractStart,contractEnd,
 lines.map(({product,quantity,amountMinor,frequency,entitlements})=>[product,quantity,amountMinor,frequency,entitlements])])

/** What recording these terms would do to the ones already recorded. Independent of the day, so an approval that waits overnight still says what was reviewed. */
export function termChange(versions:Recorded[],contract:ConfirmedContract){
 const next:Recorded={id:'new',recordedAt:'9999',contract},before=standingTerms(versions),after=standingTerms([...versions,next])
 const kept=before.filter(v=>after.includes(v)),replaced=before.filter(v=>!after.includes(v)).map(v=>v.contract)
 const earlier=kept.findLast(v=>v.contract.contractStart<contract.contractStart)?.contract??null
 const same=commercial(contract),all=(terms:Recorded[])=>JSON.stringify(terms.map(v=>commercial(v.contract)))
 return {counts:after.includes(next),replaced,earlier,agreedOn:corrections([...versions,next]).agreedOn(next),
  /** Earlier terms that count again because the ones that had taken their place no longer do. */
  returned:after.filter(v=>v!==next&&!before.includes(v)).map(v=>v.contract),
  /** The terms these ones are measured against, null for a first record. */
  against:replaced.findLast(old=>commercial(old)!==same)??replaced.at(-1)??earlier??before[0]?.contract??null,
  /** The same terms count as before, all of them. Recorded terms that also take others away are a change. */
  unchanged:before.some(v=>commercial(v.contract)===same)&&all(before)===all(after),contract}
}
export type TermChange=ReturnType<typeof termChange>

export const termAmounts=(contract:ConfirmedContract)=>signedTerm({contractStart:contract.contractStart,renewalDate:contract.contractEnd,expectedArrMinor:annualTotals(contract).arrMinor})
/** Dates and money as a person writes them, with the whole term's worth beside the yearly rate. */
export function describeTerms(contract:ConfirmedContract){
 const {termMonths,termMinor}=termAmounts(contract),{contractStart,contractEnd,currency,lines}=contract,yearly=spokenAmount(annualTotals(contract).arrMinor,currency)
 return `${contractStart} through ${contractEnd}, `+(termMonths===null?`not a whole number of months, a yearly rate of ${yearly}`:termMonths===12?`${yearly} for 12 months`:`${spokenAmount(termMinor!,currency)} in all for ${termMonths} months, a yearly rate of ${yearly}`)+
  ': '+(lines.map(line=>`${line.quantity} × ${line.product} at ${spokenAmount(line.amountMinor,currency)} a ${line.frequency==='monthly'?'month':'year'}`+(line.entitlements?`, ${line.entitlements}`:'')).join('; ')||'no recurring lines')
}
/** Terms that say they correct others must name ones that count now. */
export function namedTerms(versions:Recorded[],{corrects}:ConfirmedContract){
 if(corrects===undefined)return
 const starts=standingTerms(versions).map(v=>v.contract.contractStart)
 insist(starts.includes(corrects),starts.length?`No recorded terms that count begin on ${corrects}. They begin on ${starts.join(', ')}.`:'No terms are recorded yet, so there are none to correct. Leave corrects out.')
}
/** What stays in force, until when, and what takes over, in plain words. */
export function changeWords({counts,replaced,returned,earlier,agreedOn,contract}:TermChange){
 const back=returned.map(old=>'Counts again: '+describeTerms(old))
 if(!counts)return ['These terms do not count: other recorded terms, confirmed later, cover the same days and stay in force.',...replaced.map(old=>'No longer counts: '+describeTerms(old)),...back]
 const {contractStart:start,corrects}=contract,words=[...replaced.map(old=>'Replaces '+describeTerms(old)),...back]
 if(corrects)words.push(`Corrects the terms from ${corrects} from the start: reports about earlier days change with them.`)
 if(!earlier)return words
 const {contractEnd:end}=earlier,last=nextDay(start,-1)
 if(end>=start)words.push(`The terms before them were recorded through ${end} and are cut short.`)
 else if(end<last)words.push(`No terms cover ${nextDay(end)} through ${last}: the terms before them end on ${end}. Reports show no revenue on those days${agreedOn<=nextDay(end)?', and the customer as between terms, not as lost':`. They show the customer as lost until ${agreedOn}, when these terms were agreed, and as between terms after that`}.`)
 words.push(`The terms before them count through ${end<start?end:last}. These take over by themselves on ${start}.`)
 if(!corrects&&sameDays(contract,earlier))words.push(`Taken as a new term, not as a correction. If this paper corrects the terms from ${earlier.contractStart}, record it with corrects ${earlier.contractStart}.`)
 return words
}
