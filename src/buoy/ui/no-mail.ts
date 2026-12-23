import {button,disclosure,field,form,hidden,valueOf} from './html'
import type {Fields} from './types'

export const noMailAction='no-mail'
/** A wish for no mail that a colleague heard by phone or read in their own mailbox. */
export function noMailPanel(path:string,fields?:Fields){
 const mine=fields?.action===noMailAction?fields:undefined
 return disclosure('Someone here wants no mail','Record it as soon as you hear it. Buoy never writes to them again.',
  form(noMailAction,path,hidden('action',noMailAction)+field('name','Name',valueOf(mine,'name'),'text',true,'maxlength="200"')
   +field('email','Email address, if you know it',valueOf(mine,'email'),'email',false,'maxlength="254" autocomplete="off"')
   +'<p>It holds at once and cannot be taken back here. Buoy keeps a one-way code of the name and the address, not what you type.</p>'
   +button('Record: no mail')).replace(' data-draft',''),noMailAction,!!mine)
}
