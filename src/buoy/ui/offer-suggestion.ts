import {majorAmount} from '../currencies'
import type {Fields} from './types'

const whole=(value:string|null)=>value&&/^\d{1,15}$/.test(value)?Number(value):undefined

/** An offer written into the link to a renewal. It only fills in the owner's own form and saves nothing. */
export function suggestedOffer(query:URLSearchParams):Fields|undefined{
 const read=(name:string)=>query.get(name)?.trim()??''
 if(!query.has('amountMinor')||!read('renewal'))return
 return {action:'renewal-paperwork',item:'offer',suggested:'yes',decision:'offer',renewalId:read('renewal'),revision:read('revision'),
  amountMinor:read('amountMinor'),frequency:read('frequency'),...(whole(read('months'))?{months:read('months')}:{}),
  firstDay:read('firstDay'),quantities:read('quantities').slice(0,4000),reference:read('reference').slice(0,1000)}
}

/** The suggestion as the form takes it, or why it cannot be used any more. */
export function offerDraft(fields:Fields|undefined,renewal:{revision:string;currency:string}){
 if(!fields?.suggested)return {draft:fields,note:''}
 if(fields.revision!==renewal.revision)return {draft:undefined,note:'<p role="status">The offer in this link was suggested before this renewal changed, so it is not filled in. Ask for it again.</p>'}
 const minor=whole(fields.amountMinor)
 return {draft:{...fields,amount:minor===undefined?'':String(majorAmount(minor,renewal.currency))},
  note:'<p role="status">This offer was suggested in the link you opened. Check the price, the length and the reason. Nothing is saved until you save it.</p>'}
}
