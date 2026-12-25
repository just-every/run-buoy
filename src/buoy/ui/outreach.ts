import type {OutreachSettings} from '../outreach/mail'
import {button,date,escape,field,form,hidden,pathId,section,textarea,valueOf} from './html'
import type {Fields,State} from './types'

const path='/app/renewals'
const routeName={mail:'This installation’s mail service',receiver:'Your company’s receiver',none:'No route'}
const answerName:Record<string,string>={replied:'Replied',cancelled:'Cancelled',stop:'Asked for no more messages'}

// One owner decision: the exact wording, and which messages Buoy sends itself.
export function outreachPanel(data:OutreachSettings,state:State,fields?:Fields){
 const mine=fields?.action==='outreach-mail'?fields:undefined
 const route=(label:string,{route,ready,reason}:OutreachSettings['routes']['renewals'])=>
  `<dt>${label}</dt><dd>${routeName[route]} · ${ready?'Ready':'Not ready'}${reason?'<br>'+escape(reason):''}</dd>`
 const check=(name:'renewals'|'playbooks',label:string)=>
  `<label class="check"><input type="checkbox" name="${name}"${(mine?mine[name]==='on':data.mail[name])?' checked':''}>${label}</label>`
 const text=(name:'check-in'|'review',label:string)=>{
  const saved=data.mail.templates[name]
  return `<fieldset><legend>${label}</legend>`+field(name+'-subject','Subject',valueOf(mine,name+'-subject',saved?.subject),'text',false,'maxlength="200"')
   +textarea(name+'-body','Message',valueOf(mine,name+'-body',saved?.body),false,'maxlength="4000"')+'</fieldset>'
 }
 const editor=state.operator.role==='owner'
  ?form('outreach-mail',path,hidden('action','outreach-mail')
   +text('check-in','Check-in text')+text('review','Review text')
   +'<p>You can use {{contact.name}}, {{account.name}} and {{account.renewalDate}}. {{offer.price}}, {{offer.start}} and {{offer.end}} give the offer saved for that customer: the price of the whole term, its first and its last day. {{offer.quantities}} says how many of each product it is for, and {{offer.priceBefore}} what the running contract costs and for how long. Without a saved offer, or when one of them is not recorded, such a text is not sent and the renewal says why. Sign with your company name and postal address, and say how to answer you. Buoy adds a link to ask for contact or to opt out.</p>'
   +check('renewals','Send approved renewal messages through this installation’s mail service')
   +check('playbooks','Send approved playbook messages through this installation’s mail service')
   +'<p>Saving approves this wording. Each message still needs the contact’s recorded permission and your agent policy. Unless that policy names customer messages, the first renewal message an agent wants to send waits for your yes on <a href="/agents">Agents</a>. A second message about the same renewal, to someone else there, asks for a yes of its own. When off, only a configured receiver can carry messages.</p>'
   +button('Approve and save'))
  :'<p>Only the owner can approve wording or change the route.</p>'
 // A typed address is not kept as a draft in the browser.
 const lift=state.operator.role==='owner'
  ?'<h3>Asked for no mail elsewhere</h3><p>People who asked your previous product or another tool of your company for no mail stay stopped here on every account. If one of them asks for mail again, lift that request. An opt-out given here cannot be lifted, and one that your company’s mail relay knows still holds there.</p>'
   +form('outreach-lift',path,hidden('action','outreach-lift')+field('email','Email address','','email',true,'autocomplete="off" maxlength="254"')
    +'<label class="check"><input type="checkbox" name="confirmed" required>This person asked to receive mail again</label>'+button('Lift the earlier request')).replace(' data-draft','')
  :''
 const accounts=new Map(state.accounts.map(a=>[a.id,a.name]))
 const rows=data.deliveries.map(d=>{
  const answer=(value:string,label:string)=>form('outreach-answer-'+value+'-'+d.deliveryId,path,
   hidden('action','outreach-answer')+hidden('deliveryId',d.deliveryId)+hidden('response',value)+button(label)).replace(' data-draft','')
  return `<li class="record"><h3>${escape(d.message)} · <a href="/app/accounts/${pathId(d.accountId)}">${escape(accounts.get(d.accountId)??d.accountId)}</a></h3>
   <p>${d.route==='mail'?'Mail':'Receiver'} · ${escape(d.status)}${d.reason?' ('+escape(d.reason)+')':''} · ${date(d.requestedAt)} · ${escape(d.response?answerName[d.response]:'No answer recorded')}</p>
   ${d.response!=='replied'?'':d.answeredAt?'<p>Dealt with '+date(d.answeredAt)+(d.done?': '+escape(d.done):'')+'</p>':'<p>Waits for an answer in the <a href="/app/notifications#contact-requests">Inbox</a>.</p>'}${d.next?'<p>'+escape(d.next)+'</p>':''}<p>Delivery ID <code>${escape(d.deliveryId)}</code></p>
   ${d.response?'':answer('replied','Record a reply')}${d.response==='stop'?'':answer('stop','Record an opt-out')}</li>`
 }).join('')
 return section('Customer messages',`<dl>${route('Renewal messages',data.routes.renewals)}${route('Playbook messages',data.routes.playbooks)}<dt>Mail sender</dt><dd>${escape(data.sender??'Not set')}${data.mailProblem?'<br>'+escape(data.mailProblem):''}</dd></dl>
  ${editor}${lift}<h3>Latest messages</h3><p>Accepted means taken for delivery. It does not show that the customer received or read it. An unconfirmed message is never repeated.</p>${rows?`<ul class="journal">${rows}</ul>`:'<p>No messages requested yet.</p>'}`,'customer-messages')
}
