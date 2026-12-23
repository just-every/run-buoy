import {sha256} from '../../modules/import-kit/src/d1/index.ts'

// SQLite lowers ASCII letters only. A stored hash must meet the same spelling.
const lower=(value:string)=>value.replace(/[A-Z]/g,letter=>letter.toLowerCase())
/** Every address in a source field, which may add a name or hold several. */
export const addresses=(value:unknown):string[]=>typeof value==='string'
 ?[...new Set((value.match(/[^\s<>"',;:()]+@[^\s<>"',;:()]+/g)??[]).map(lower))]:[]
export function plainAddress(value:unknown):string|null{
 const [found]=addresses(value)
 return found&&found===lower(String(value).trim())?found:null
}
/** The one-way form in which an opt-out is kept. The address itself is not. */
export const addressKey=(email:string)=>sha256('mail-address:'+email)
/** The same person under another or no address, on one account. */
export const nameKey=(accountId:string,name:string)=>sha256('mail-name:'+JSON.stringify([accountId,name.trim().toLowerCase()]))
