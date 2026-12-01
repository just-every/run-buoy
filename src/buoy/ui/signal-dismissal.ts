import {button,escape,field,form,hidden,textarea} from './html'
import type {Fields} from './types'

export type SignalDismissal = {reason:string;until:string;createdAt:string}
export function signalDismissal(item:{id:string;adoptionRuleId?:string|null;departureId?:string|null;dismissal?:SignalDismissal|null},fields?:Fields){
 if(!item.adoptionRuleId&&!item.departureId)return ''
 const editing=fields?.action==='notification-dismiss'&&fields.noticeId===item.id
 const retained=item.dismissal?`<p><strong>${Date.parse(item.dismissal.until)>Date.now()?'Dismissed':'Dismissal expired'}</strong> · Until ${escape(item.dismissal.until)} UTC</p><p>${escape(item.dismissal.reason)}</p>`:''
 const label=item.departureId?'Dismiss this departure alert':'Dismiss this adoption signal'
 const description=item.departureId?'Hide this alert from your open alerts until the chosen UTC deadline. The confirmation and your reason stay in your inbox.':'Keep this evidence and suppress new alerts for this rule, account and your inbox until the stated UTC instant. Other recipients and health calculations continue. Pending email is withdrawn; mail already attempted cannot be recalled.'
 return retained+`<details class="disclosure"${editing?' open':''}><summary><span class="disclosure-title">${label}</span></summary><p>${description}</p>`
  +form('dismiss-'+item.id,'/app/notifications',hidden('action','notification-dismiss')+hidden('noticeId',item.id)+textarea('reason','Dismissal reason',editing?fields.reason:'',true,'maxlength="1000" aria-label="Dismissal reason"')+field('until','Dismiss until (ISO UTC)',editing?fields.until:'','text',true,'placeholder="2026-10-23T09:00:00.000Z"')+button('Dismiss signal'))+'</details>'
}
