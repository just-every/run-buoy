import type {IntegrationInventory} from '../integration'
import type {WebhookInventory} from '../integration/webhooks'
import {button,disclosure,escape,field,form,hidden,section} from './html'
import type {Fields,State} from './types'

const timestamp=(value:string|number|null,unknown:string)=>{
 if(value===null)return unknown
 const instant=new Date(value)
 return '<time datetime="'+escape(instant.toISOString())+'">'+escape(new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'medium',timeZone:'UTC'}).format(instant))+' UTC</time>'
}
const operations:Record<string,string>={'accounts.read':'Read accounts','accounts.write':'Write accounts'}
const reasons:Record<string,string>={revocation:'Revoked by owner',expiry:'Expired',issuer_change:'Issuing owner changed',account_erasure:'Account erased; named grant withdrawn'}

export function integrationPanel(inventory:IntegrationInventory,state:State):string{
 const records=inventory.items.map(token=>{
  const accounts=token.accountScope==='all'?'All current and future accounts':token.accountIds.map(id=>{
   const account=state.accounts.find(account=>account.id===id)
   return account?account.name+' ('+id+')':id
  }).join(', ')||'No remaining accounts'
  const values=[
   ['Operations',token.scopes.map(scope=>escape(operations[scope]??scope)).join(' · ')],
   ['Account scope',escape(accounts)],
   ['Rate limit',escape(token.requestsPerMinute)+' requests per UTC minute'],
   ['Issuer',escape(token.issuer.displayName??'Former owner')+' ('+escape(token.issuer.id)+')'],
   ['Created (UTC)',timestamp(token.createdAt,'Unknown')],
   ['Last used (UTC)',timestamp(token.lastUsedAt,'Never used')],
   ['Expires (UTC)',timestamp(token.expiresAt,'Unknown')],
   ['Expiry warning',token.expiringSoon?'Expires within 14 days':'None'],
   ['Stop reason',token.stoppedReason?escape(reasons[token.stoppedReason]??token.stoppedReason):'Active']
  ]
  return '<article class="record" data-integration-id="'+escape(token.id)+'"><h3>'+escape(token.label)+'</h3><dl>'+values.map(([label,value])=>'<dt>'+label+'</dt><dd>'+value+'</dd>').join('')+'</dl></article>'
 }).join('')
 return section('Integration credentials','<p>Owner-only inventory of server credentials. Secrets and stored hashes are never shown. Times are UTC; unknown creation times remain unknown.</p>'+ (records||'<p>No integration credentials have been issued.</p>'),'integration-inventory')
}

const outcomes:Record<string,string>={
 sending:'Sending',delivered:'Delivered',http_error:'HTTP failure',transport_error:'No HTTP response',interrupted:'Interrupted'
}

export function healthWebhookPanel(inventory:WebhookInventory,state:State,local:boolean,fields?:Fields):string{
 const names = new Map(state.accounts.map(account=>[account.id,account.name]))
 const subscriptions = new Map(inventory.subscriptions.map(subscription=>[subscription.id,subscription.label]))
 const choices = state.accounts.map(account=>{
  const name='webhookAccount:'+account.id
  return `<label class="check"><input type="checkbox" name="${escape(name)}"${fields?.[name]==='on'?' checked':''}> ${escape(account.name)} (${escape(account.id)})</label>`
 }).join('')
 // Endpoint paths and signing secrets must never enter the browser draft store.
 const create = !local ? '<p>Health webhook delivery is available in local development.</p>'
  : choices ? disclosure('Add health webhook','Subscribe an endpoint to selected accounts',`
  <form method="post" action="/app/audit#health-webhooks">
  ${hidden('action','health-webhook-subscribe')}
  ${field('label','Subscription label',fields?.label,'text',true,'maxlength="100"')}
  ${field('endpoint','Webhook URL','','url',true,'maxlength="2048" autocomplete="off"')}
  <p>Use an HTTP receiver on 127.0.0.1 at a different port from Buoy.</p>
  ${field('signingSecret','Signing secret','','password',true,'minlength="32" maxlength="256" autocomplete="new-password"')}
  <p>Use a secret of 32 to 256 characters with no spaces. Configure the same secret on your receiver.</p>
  <fieldset><legend>Accounts (select 1 to 50)</legend>${choices}</fieldset>
  ${button('Subscribe to health changes')}</form>`,'add-health-webhook',fields?.action==='health-webhook-subscribe')
  : '<p>Add an account before subscribing a webhook.</p>'
 const records = inventory.subscriptions.map(subscription=>`<article class="record"><h3>${escape(subscription.label)}</h3>
  <p>${escape(subscription.endpointOrigin)} · ${subscription.state==='active'?'Active':'Stopped'}</p>
  <p>Accounts: ${escape(subscription.accountIds.map(id=>names.get(id)??id).join(', ')||'None remaining')}</p>
  ${subscription.state==='active'?form('stop-health-webhook-'+subscription.id,'/app/audit#health-webhooks',hidden('action','health-webhook-stop')+hidden('id',subscription.id)+button('Stop '+subscription.label)):''}
  </article>`).join('')
 const attempts = inventory.attempts.map(attempt=>`<li class="record"><h3>${escape(subscriptions.get(attempt.subscriptionId))} · ${escape(names.get(attempt.accountId)??attempt.accountId)}</h3>
  <p>Event <code>${escape(attempt.eventId)}</code> · Attempt ${attempt.number} · ${escape(outcomes[attempt.outcome])}${attempt.httpStatus===null?'':` (HTTP ${attempt.httpStatus})`}</p>
  <p>Attempted ${timestamp(attempt.startedAt,'Unknown')}${attempt.nextAttemptAt===null?'':` · Retry due ${timestamp(attempt.nextAttemptAt,'Unknown')}`}</p></li>`).join('')
 const dispatch = local && inventory.subscriptions.some(subscription=>subscription.state==='active')
  ? form('dispatch-health-webhooks','/app/audit#health-webhooks',hidden('action','health-webhook-dispatch')+button('Process due deliveries')) : ''
 return section('Health change webhooks',`<p>Buoy signs a delivery when a selected account’s published score or band changes. Scheduled delivery runs hourly.</p>
  ${create}${records||'<p>No health webhooks have been configured.</p>'}
  <h3>Recent delivery attempts</h3>${dispatch}${attempts?`<ol class="journal">${attempts}</ol>`:'<p>No delivery attempts yet.</p>'}`,'health-webhooks')
}
