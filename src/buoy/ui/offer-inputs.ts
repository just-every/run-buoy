import {majorAmount,typedAmount} from '../currencies'
import type {offerView} from '../revenue/model'
import {offeredScope,typedQuantities} from './as-offered'
import {escape,field,hidden,valueOf} from './html'
import type {Fields} from './types'

type Prior=Extract<NonNullable<ReturnType<typeof offerView>>,{decision:'offer'}>
const option=(value:string,label:string,selected:unknown)=>`<option value="${escape(value)}"${selected===value?' selected':''}>${escape(label)}</option>`

/** Price, length, scope and reason of one offer. The renewal and the page that also writes to the customer ask for the same. */
export function offerInputs(draft:Fields|undefined,prior:Prior|undefined,{currency,termMonths}:{currency:string;termMonths:number|null},reference:unknown,required=false){
 const frequency=valueOf(draft,'frequency',prior?.frequency??''),need=required?' required':''
 return hidden('currency',currency)+field('amount',`Offered price in ${currency}`,valueOf(draft,'amount',prior&&majorAmount(prior.amountMinor,currency)),'text',required,'inputmode="decimal"')+
  `<label>Price is for<select name="frequency" aria-label="Offered price is for"${need}>${option('','Choose month, year or term',frequency)}${option('monthly','Each month',frequency)}${option('annual','Each year',frequency)}${option('term','The whole term',frequency)}</select></label>`+
  field('months','Offered term in months',valueOf(draft,'months',prior?.months??termMonths??''),'number',required,'min="1" max="120" step="1"')+offeredScope(draft,prior)+
  field('reference','Offer reason or reference',valueOf(draft,'reference',reference),'text',true,'maxlength="1000"')
}

/** The typed offer as the record takes it. */
export function typedOffer(fields:Fields){
 const amountMinor=typedAmount(fields.amount??'',fields.currency??''),quantities=typedQuantities(fields.quantities??'')
 if(amountMinor===undefined)throw new Error('Enter the offered price as an amount, such as 420 or 1,260.50.')
 if(!quantities)throw new Error('Write each offered product on its own line with its quantity first, such as 10 x Workspace.')
 return {decision:'offer',amountMinor,frequency:fields.frequency,months:fields.months?.trim()?Number(fields.months):undefined,
  ...(fields.firstDay?{firstDay:fields.firstDay}:{}),...(quantities.length?{quantities}:{})}
}
