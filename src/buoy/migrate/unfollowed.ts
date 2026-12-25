import type {ImportedAccount} from '../imports/validation'

/** The most characters of one note or task description that come along. */
export const longestText=2000
const cut=(text:string|null)=>text!==null&&text.length>=longestText&&text.endsWith('…')

/** What the export states about an arriving customer and nothing here will act on
 * or show in full: a notice day that is not followed, and texts that were cut. */
export function unfollowed(payload:{account:ImportedAccount;unfollowed?:string[]}):string[]{
 const {moveIn}=payload.account,shortened=(kind:string,items:{id:string;on:string|null}[])=>items.map(({id,on})=>`${kind} ${on?'of '+on:id} cut after ${longestText} characters`)
 return [...payload.unfollowed??[],...moveIn?[
  ...shortened('Note',moveIn.notes.filter(note=>cut(note.text))),
  ...shortened('Task',moveIn.openWork.filter(item=>cut(item.detail)).map(({id,dueDate})=>({id,on:dueDate}))),
 ]:[]]
}
