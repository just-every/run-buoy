import type {AskedOffer} from '../renewals/together-offers'
import {typedQuantities} from './as-offered'
import {letterPath} from './offer-letter'

const message=['name','email','template','source']
export interface LinkedOffer {asked:AskedOffer;page:string}

/** The offers of a link: the queries of several filled-in offer or letter links joined with &, each from its own renewal= on.
 * What cannot be read goes on as it stands, so that the offer is refused with its reason instead of left out. */
export function linkedOffers(query:URLSearchParams):LinkedOffer[]{
 const groups:URLSearchParams[]=[]
 for(const [name,value] of query){
  if(name==='renewal')groups.push(new URLSearchParams())
  groups.at(-1)?.append(name,value.trim())
 }
 return groups.map(group=>{
  const given=(name:string)=>group.get(name)||undefined,whole=(name:string)=>/^\d{1,15}$/.test(group.get(name)??'')?Number(group.get(name)):group.get(name)
  const quantities=given('quantities'),letter=message.some(name=>group.has(name))
  return {page:(letter?letterPath+'?'+group:'/app/renewals?'+group+'#renewal-offer-editor'),asked:{renewalId:group.get('renewal'),reference:group.get('reference'),...(given('revision')?{revision:given('revision')}:{}),
   offer:{decision:'offer',amountMinor:whole('amountMinor'),frequency:group.get('frequency'),months:whole('months'),...(given('firstDay')?{firstDay:given('firstDay')}:{}),...(quantities?{quantities:typedQuantities(quantities)??quantities}:{})},
   ...(letter?Object.fromEntries(message.map(name=>[name,group.get(name)??''])):{})}}
 })
}
