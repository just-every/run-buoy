import {isConflict,Problem} from '../core'

/** What became of one of several approvals. `done` did what was read. `already` did nothing twice.
 * `partly` saved the offer without a message that surely left. `changed` and `failed` approved nothing. */
export type Said={status:'done'|'already'|'partly'|'changed'|'failed';message:string}
export const CHANGED='This changed after you opened the page, so it was not approved. Read it again below.'

/** Runs one approval. When it ends in an error, the record says whether it was saved after all. */
export async function settle(run:()=>Promise<Said>,look:(refused:boolean)=>Promise<Said|null>):Promise<Said>{
 try{return await run()}catch(error){
  const refused=isConflict(error),saved=await look(refused)
  if(!refused)console.error('One of several approvals failed',error instanceof Error?error.name:'')
  return saved??{status:'failed',message:(error instanceof Problem?error.message:refused?'The record changed at the same moment.':'Something went wrong in Buoy.')+' Nothing was saved for this one.'}
 }
}
