import {spokenAmount} from '../currencies'
import {nextDay} from '../revenue/change'
import {offerWorth,quantities,termMonths,termWorth} from '../revenue/model'
import type {ConfirmedContract,OfferedQuantity,RenewalPaperwork} from '../revenue/types'
import type {Renewal} from './index'

export type SavedOffer=Extract<NonNullable<RenewalPaperwork['offer']>,{decision:'offer'}>
export const months=(count:number)=>count+(count===1?' month':' months')
export const quantityText=(lines:OfferedQuantity[])=>lines.map(line=>`${line.quantity} × ${line.product}`).join(', ')||'no products'

/** The saved offer in words: price, length and, where it states them, quantity and first day. */
export function offerTerms(offer:SavedOffer){
 const worth=offerWorth(offer)!
 return `${spokenAmount(worth.termMinor,offer.currency)} for ${months(offer.months)}, a yearly rate of ${spokenAmount(worth.arrMinor,offer.currency)}`
  +(offer.quantities?', for '+quantityText(offer.quantities):'')+(offer.firstDay?', from '+offer.firstDay:'')
}
/** Whether the yearly rate of an answer is the offered one. A price for the whole term has a rounded yearly rate, so the term's own worth settles it. */
export function offeredPrice(offer:SavedOffer,renewal:Renewal,after:number){
 const worth=offerWorth(offer)!
 return offer.currency===renewal.currency&&(worth.arrMinor===after||offer.frequency==='term'&&termWorth(after,offer.months)===worth.termMinor)
}

/** The signed terms against the saved offer, part by part. An offer saved before it stated a quantity or a first day leaves that part unknown. */
export function offerMatch(offer:SavedOffer,renewal:Renewal,contract:ConfirmedContract,after:number){
 const length=termMonths(contract.contractStart,contract.contractEnd),signed=quantities(contract.lines)
 const parts:{name:string;same:boolean|null;offered:string|null;signed:string}[]=[
  {name:'price',same:offeredPrice(offer,renewal,after),offered:`${spokenAmount(offerWorth(offer)!.arrMinor,offer.currency)} a year`,signed:`${spokenAmount(after,contract.currency)} a year`},
  {name:'length',same:length===offer.months,offered:months(offer.months),signed:length===null?`${contract.contractStart} through ${contract.contractEnd}`:months(length)},
  {name:'quantity',same:offer.quantities?JSON.stringify(offer.quantities)===JSON.stringify(signed):null,offered:offer.quantities?quantityText(offer.quantities):null,signed:quantityText(signed)},
  {name:'first day',same:offer.firstDay?offer.firstDay===contract.contractStart:null,offered:offer.firstDay??null,signed:contract.contractStart},
 ]
 return {parts,exact:parts.every(part=>part.same)}
}
export function matchWords(saved:string,offer:SavedOffer,{parts,exact}:ReturnType<typeof offerMatch>){
 if(exact)return `Exactly the offer ${saved}: ${offerTerms(offer)}.`
 const same=parts.filter(part=>part.same).map(part=>part.name),other=parts.filter(part=>part.same===false),unsaid=parts.filter(part=>part.same===null)
 return [`${other.length?'Not the offer':'Nothing differs from what was stated in the offer'} ${saved}: ${offerTerms(offer)}.`,
  ...(same.length?[`The same: ${same.join(', ')}.`]:[]),
  ...other.map(part=>`A different ${part.name}: offered ${part.offered}, signed ${part.signed}.`),
  ...unsaid.map(part=>`The offer states no ${part.name}: signed ${part.signed}.`)].join(' ')
}
/** What the offer follows on from when it is saved: the day after the renewed term, and the same products and quantities. */
export async function offerBasis(db:D1Database,renewal:Renewal){
 const document=renewal.sourceKind?null:await db.prepare('SELECT document FROM buoy_recurring_contract_versions WHERE id=?').bind(renewal.sourceVersionId).first<string>('document')
 return {firstDay:nextDay(renewal.renewalDate),contractStart:renewal.contractStart,quantities:document?quantities((JSON.parse(document) as ConfirmedContract).lines):undefined}
}
