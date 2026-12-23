import {sha256} from '../../modules/import-kit/src/d1/index.ts'

// SQLite lowers ASCII letters only. A stored hash must meet the same spelling.
const lower=(value:string)=>value.replace(/[A-Z]/g,letter=>letter.toLowerCase())
const found=(value:unknown,pattern:RegExp):string[]=>typeof value==='string'?[...new Set((value.match(pattern)??[]).map(lower))]:[]
/** Every address in a source field, which may add a name or hold several. An apostrophe inside a name belongs to it, quotes around an address do not. */
export const addresses=(value:unknown)=>found(value,/[^\s<>"',;:()][^\s<>",;:()]*@[^\s<>"',;:()]+/g)
/** Buoy once cut an address at its apostrophe, and may have kept a moved-in stop under what was left. */
export const cutAddresses=(value:unknown)=>{
 const whole=addresses(value)
 return found(value,/[^\s<>"',;:()]+@[^\s<>"',;:()]+/g).filter(email=>!whole.includes(email))
}
export function plainAddress(value:unknown):string|null{
 const [email]=addresses(value)
 return email&&email===lower(String(value).trim())?email:null
}
/** The one-way form in which an opt-out is kept. The address itself is not. */
export const addressKey=(email:string)=>sha256('mail-address:'+email)
/** The same person under another or no address, on one account. */
export const nameKey=(accountId:string,name:string)=>sha256('mail-name:'+JSON.stringify([accountId,name.trim().toLowerCase()]))
