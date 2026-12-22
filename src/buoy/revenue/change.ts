import {spokenAmount} from '../currencies'
import {annualTotals,signedTerm} from './model'
import {recordedTermsSql,standingTerms} from './terms'
import type {ConfirmedContract} from './types'

type Recorded={id:string;recordedAt:string;last?:number;contract:ConfirmedContract}
export async function recordedTerms(db:D1Database,accountId:string):Promise<Recorded[]>{
 const {results}=await db.prepare(recordedTermsSql('?')).bind(accountId).all<{id:string;recorded_at:string;last:number;document:string}>()
 return results.map(row=>({id:row.id,recordedAt:row.recorded_at,last:row.last,contract:JSON.parse(row.document)}))
}
const nextDay=(day:string,days=1)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10)
const commercial=({currency,contractStart,contractEnd,lines}:ConfirmedContract)=>JSON.stringify([currency,contractStart,contractEnd,
 lines.map(({product,quantity,amountMinor,frequency,entitlements})=>[product,quantity,amountMinor,frequency,entitlements])])

/** What recording these terms would do to the ones already recorded. Independent of the day, so an approval that waits overnight still says what was reviewed. */
export function termChange(versions:Recorded[],contract:ConfirmedContract){
 const next:Recorded={id:'new',recordedAt:'9999',contract},before=standingTerms(versions),after=standingTerms([...versions,next])
 const kept=before.filter(v=>after.includes(v)),replaced=before.filter(v=>!after.includes(v)).map(v=>v.contract)
 const earlier=kept.findLast(v=>v.contract.contractStart<contract.contractStart)?.contract??null
 return {counts:after.includes(next),replaced,earlier,
  /** The terms these ones are measured against, null for a first record. */
  against:replaced.at(-1)??earlier??before[0]?.contract??null,
  unchanged:before.some(v=>commercial(v.contract)===commercial(contract)),contract}
}
export type TermChange=ReturnType<typeof termChange>

export const termAmounts=(contract:ConfirmedContract)=>signedTerm({contractStart:contract.contractStart,renewalDate:contract.contractEnd,expectedArrMinor:annualTotals(contract).arrMinor})
/** Dates and money as a person writes them, with the whole term's worth beside the yearly rate. */
export function describeTerms(contract:ConfirmedContract){
 const {termMonths,termMinor}=termAmounts(contract),{contractStart,contractEnd,currency,lines}=contract,yearly=spokenAmount(annualTotals(contract).arrMinor,currency)
 return `${contractStart} through ${contractEnd}, `+(termMonths===null?`not a whole number of months, a yearly rate of ${yearly}`:termMonths===12?`${yearly} for 12 months`:`${spokenAmount(termMinor!,currency)} in all for ${termMonths} months, a yearly rate of ${yearly}`)+
  ': '+(lines.map(line=>`${line.quantity} × ${line.product} at ${spokenAmount(line.amountMinor,currency)} a ${line.frequency==='monthly'?'month':'year'}`+(line.entitlements?`, ${line.entitlements}`:'')).join('; ')||'no recurring lines')
}
/** What stays in force, until when, and what takes over, in plain words. */
export function changeWords({counts,replaced,earlier,contract}:TermChange){
 if(!counts)return ['These terms do not count: other recorded terms, confirmed later, cover the same days and stay in force.']
 const {contractStart:start}=contract,words=replaced.map(old=>'Replaces '+describeTerms(old))
 if(!earlier)return words
 const {contractEnd:end}=earlier,last=nextDay(start,-1)
 if(end>=start)words.push(`The terms before them were recorded through ${end} and are cut short.`)
 else if(end<last)words.push(`No terms cover ${nextDay(end)} through ${last}: the terms before them end on ${end}. Reports show no revenue on those days.`)
 words.push(`The terms before them count through ${end<start?end:last}. These take over by themselves on ${start}.`)
 return words
}
