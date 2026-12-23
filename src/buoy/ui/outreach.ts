import type {OutreachSettings} from '../outreach/mail'
import {apiCall,ApiError} from './actions'
import {button,date,disclosure,escape,field,form,hidden,pathId,section,textarea,valueOf} from './html'
import type {Api,Fields,State} from './types'

const path='/app/renewals'
const routeName={mail:'This installation’s mail service',receiver:'Your company’s receiver',none:'No route'}
const answerName:Record<string,string>={replied:'Replied',cancelled:'Cancelled',stop:'Asked for no more messages'}

interface Renewal {id:string;revision:string;name:string;accountId:string;stage:string;ownerId:string|null;forecast:string;riskReasons:string[];outcome?:string|null}
interface People {definitions:{key:string;type:string}[];records:{id:string;kind:string;name:string;accountIds:string[];revision:string;values:Record<string,unknown>}[]}
const oneAddress=/^[^\s@,;<>]+@[^\s@,;<>]+$/
const sameName=(a:string,b:string)=>a.trim().toLowerCase()===b.trim().toLowerCase()

/** One form for what a permitted message needs: the person, the address, their permission and the risk. */
export function permitPanel(renewal:Renewal,state:State,fields?:Fields){
 const mine=fields?.action==='outreach-permit'&&fields.renewalId===renewal.id?fields:undefined
 // A contact who asked the previous product for no mail is never suggested.
 const contacts=(state.accounts.find(a=>a.id===renewal.accountId)?.moveIn?.contacts??[]).filter(c=>c.mail!=='stopped')
 const known=contacts.find(c=>c.email&&oneAddress.test(c.email))
 const template=valueOf(mine,'template','check-in')
 return disclosure('Allow a message about this renewal','Name the contact and record that they agreed.',form('outreach-permit',path,
  hidden('action','outreach-permit')+hidden('renewalId',renewal.id)+hidden('accountId',renewal.accountId)+hidden('revision',valueOf(mine,'revision',renewal.revision))
  +'<p>This sends nothing. It lets your agent ask to send one message with the wording you approved under <a href="#customer-messages">Customer messages</a>. A contact who asked for no more messages stays stopped.</p>'
  +field('name','Contact name',valueOf(mine,'name',known?.name),'text',true,'maxlength="200"')
  +field('email','Contact email address',valueOf(mine,'email',known?.email),'email',true,'maxlength="254"')
  +`<label>Message<select aria-label="Message" name="template">${[['check-in','Check-in'],['review','Review']].map(([value,label])=>`<option value="${value}"${template===value?' selected':''}>${label}</option>`).join('')}</select></label>`
  +field('source','How and when they agreed',valueOf(mine,'source'),'text',true,'maxlength="1000"')
  +field('reason','Why this renewal is at risk',valueOf(mine,'reason',renewal.forecast==='at-risk'?renewal.riskReasons[0]:''),'text',true,'maxlength="500"')
  +'<p>Buoy writes only about a renewal at risk, so saving marks this one at risk. A contact holds one renewal permission at a time. A new one replaces it.</p>'
  +'<label class="check"><input type="checkbox" name="agreed" required>This person agreed to a message about this renewal</label>'
  +button('Allow this message')),'outreach-permit-panel',!!mine)
}

// The same writes as the separate forms, each with its own checks. Repeating
// them is safe: a contact of that name on the account is used again.
export async function permitMessage(api:Api,request:Request,fields:Fields){
 const send=<T>(url:string,body:unknown,method='POST')=>apiCall<T>(api,request,'/api/buoy/'+url,method,body)
 const people=()=>apiCall<People>(api,request,'/api/buoy/customer-people')
 const {renewalId,accountId,source}=fields,name=fields.name?.trim()??'',email=fields.email?.trim()??'',reason=fields.reason?.trim()??''
 if(fields.agreed!=='on')throw new ApiError('Confirm that this person agreed to a message about this renewal.')
 if(!oneAddress.test(email))throw new ApiError('Enter one email address, with nothing else.')
 if(!['check-in','review'].includes(fields.template))throw new ApiError('Choose the check-in or the review message.')
 if(!name||!source?.trim()||!reason)throw new ApiError('Enter the contact, how they agreed and why the renewal is at risk.')
 const renewal=(await apiCall<{records:Renewal[]}>(api,request,'/api/buoy/renewals')).records.find(r=>r.id===renewalId)
 if(!renewal||renewal.accountId!==accountId||renewal.outcome)throw new ApiError('This renewal is no longer open. Reload before saving.',409)
 if(renewal.revision!==fields.revision)throw new ApiError('This renewal changed. Reload before saving.',409)
 const before=await people(),matches=before.records.filter(p=>p.kind==='contact'&&p.accountIds.includes(accountId)&&sameName(p.name,name))
 if(matches.length>1)throw new ApiError('Two contacts on this account have this name. Record the permission on Customer contacts.',409)
 for(const [key,label] of [['email','Email address'],['renewal_outreach','Permitted renewal and message']]){
  if(!before.definitions.some(d=>d.key===key))await send('customer-fields',{key,label,type:'text'})
 }
 const id=matches[0]?.id??(await send<{id:string}>('customer-people',{kind:'contact',name,accountIds:[accountId],source})).id
 const {definitions,records}=await people(),person=records.find(p=>p.id===id)!
 const kept=Object.fromEntries(definitions.filter(d=>d.type!=='formula'&&person.values[d.key]!=null).map(d=>[d.key,person.values[d.key]]))
 await send('customer-people/'+pathId(id)+'/fields',{revision:person.revision,source,values:{...kept,email,renewal_outreach:renewalId+':'+fields.template}},'PUT')
 if(renewal.forecast!=='at-risk'||!renewal.riskReasons.includes(reason))await send('renewals/'+pathId(renewalId),{revision:renewal.revision,stage:renewal.stage,
  forecast:'at-risk',ownerId:renewal.ownerId,riskReasons:[...renewal.riskReasons.filter(r=>r!==reason),reason]},'PUT')
 return {redirect:path+'?renewal='+encodeURIComponent(renewalId)+'#renewal-record',message:'Permission recorded. Nothing was sent. Your agent can now ask to send this message.',saved:'outreach-permit'}
}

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
   +'<p>You can use {{contact.name}}, {{account.name}} and {{account.renewalDate}}. Sign with your company name and postal address, and say how to answer you. Buoy adds a link to ask for contact or to opt out.</p>'
   +check('renewals','Send approved renewal messages through this installation’s mail service')
   +check('playbooks','Send approved playbook messages through this installation’s mail service')
   +'<p>Saving approves this wording. Each message still needs the contact’s recorded permission and your agent policy. Unless that policy names customer messages, the first renewal message an agent wants to send waits for your yes on <a href="/agents">Agents</a>. When off, only a configured receiver can carry messages.</p>'
   +button('Approve and save'))
  :'<p>Only the owner can approve wording or change the route.</p>'
 // A typed address is not kept as a draft in the browser.
 const lift=state.operator.role==='owner'
  ?'<h3>Asked the previous product for no mail</h3><p>People who asked your previous product for no mail stay stopped here on every account. If one of them asks for mail again, lift that request. An opt-out given here cannot be lifted.</p>'
   +form('outreach-lift',path,hidden('action','outreach-lift')+field('email','Email address','','email',true,'autocomplete="off" maxlength="254"')
    +'<label class="check"><input type="checkbox" name="confirmed" required>This person asked to receive mail again</label>'+button('Lift the earlier request')).replace(' data-draft','')
  :''
 const accounts=new Map(state.accounts.map(a=>[a.id,a.name]))
 const rows=data.deliveries.map(d=>{
  const answer=(value:string,label:string)=>form('outreach-answer-'+value+'-'+d.deliveryId,path,
   hidden('action','outreach-answer')+hidden('deliveryId',d.deliveryId)+hidden('response',value)+button(label)).replace(' data-draft','')
  return `<li class="record"><h3>${escape(d.message)} · <a href="/app/accounts/${pathId(d.accountId)}">${escape(accounts.get(d.accountId)??d.accountId)}</a></h3>
   <p>${d.route==='mail'?'Mail':'Receiver'} · ${escape(d.status)}${d.reason?' ('+escape(d.reason)+')':''} · ${date(d.requestedAt)} · ${escape(d.response?answerName[d.response]:'No answer recorded')}</p>
   ${d.next?'<p>'+escape(d.next)+'</p>':''}<p>Delivery ID <code>${escape(d.deliveryId)}</code></p>
   ${d.response?'':answer('replied','Record a reply')}${d.response==='stop'?'':answer('stop','Record an opt-out')}</li>`
 }).join('')
 return section('Customer messages',`<dl>${route('Renewal messages',data.routes.renewals)}${route('Playbook messages',data.routes.playbooks)}<dt>Mail sender</dt><dd>${escape(data.sender??'Not set')}${data.mailProblem?'<br>'+escape(data.mailProblem):''}</dd></dl>
  ${editor}${lift}<h3>Latest messages</h3><p>Accepted means taken for delivery. It does not show that the customer received or read it. An unconfirmed message is never repeated.</p>${rows?`<ul class="journal">${rows}</ul>`:'<p>No messages requested yet.</p>'}`,'customer-messages')
}
