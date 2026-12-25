import {isConflict,Problem} from '../core'

/** What became of one of several approvals. `done` did what was read. `already` did nothing twice.
 * `partly` has to be looked at: an offer without a message that surely left, or nobody can say what was saved.
 * `changed` and `failed` approved nothing. */
export type Said={status:'done'|'already'|'partly'|'changed'|'failed';message:string}
/** `spent`: this request has no query left, so nothing after this one is tried. */
export type Told=Said&{spent?:true}
export const CHANGED='This changed after you opened the page, so it was not approved. Read it again below.'

/** Cloudflare limits the queries of one request and refuses each one past the limit before it runs. */
const isSpent=(error:unknown)=>error instanceof Error&&/too many (?:api requests|subrequests)/i.test(error.message)
const log=(error:unknown)=>console.error('One of several approvals failed',error instanceof Error?error.name:'')
export const NOT_REACHED:Told={status:'failed',message:'This press reached the limit of one request before this one was saved. Nothing was saved for it. Tick it and press again.',spent:true}
/** An error before anything of this approval was written. */
export function notSaved(error:unknown):Told{
 log(error)
 return isSpent(error)?NOT_REACHED:{status:'failed',message:'Something went wrong in Buoy. Nothing was saved for this one.'}
}

/** Runs one approval. When it ends in an error, the record says whether it was saved after all.
 * `atOnce`: its last query saves everything, so one that found no query left has saved nothing. */
export async function settle(run:()=>Promise<Said>,look:(refused:boolean)=>Promise<Said|null>,atOnce:boolean):Promise<Told>{
 try{return await run()}catch(error){
  if(atOnce&&isSpent(error))return notSaved(error)
  const refused=isConflict(error)
  if(!refused)log(error)
  try{
   return await look(refused)??{status:'failed',message:(error instanceof Problem?error.message:refused?'The record changed at the same moment.':'Something went wrong in Buoy.')+' Nothing was saved for this one.'}
  }catch(blind){
   // Nobody guesses here whether it was saved.
   return {status:'partly',message:'Buoy cannot tell whether this one was saved. Open the renewal and look before you answer again.',...(isSpent(blind)?{spent:true as const}:{})}
  }
 }
}
