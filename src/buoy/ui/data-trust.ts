import type {StaleSource,TrustPage} from '../data-trust'
import {button,disclosure,escape,field,form,hidden,money,personSelect,section,textarea,valueOf} from './html'
import type {Fields,State} from './types'

export function dataTrustPanel(data:TrustPage,state:State,fields?:Fields,open=false){
 const action=fields?.action,base='/app/audit'
 const scan=form('trust-scan',base,hidden('action','trust-scan')+'<p>Find possible duplicate names, differences between confirmed and Stripe ARR, and stale sources behind health. Preparation changes no customer data.</p>'+button('Prepare trust review'))
 const watch=data.staleFollowUp,watchDraft=action==='trust-stale-follow-up'?fields:undefined
 const unavailable=watch.enabled&&[watch.billingOwnerId,watch.supportOwnerId].some(id=>!data.sourceOwners.some(person=>person.id===id))
 const settings=state.operator.role==='owner'?section('Hourly stale-source check',
  form('trust-stale-follow-up',base,hidden('action','trust-stale-follow-up')+
   `<label class="check"><input type="checkbox" name="enabled"${(watchDraft?watchDraft.enabled==='on':watch.enabled)?' checked':''}> Open fix tasks for stale evidence</label>`+
   '<p>Buoy checks billing and support freshness every hour and opens one fix task per stale observation. Choose who should receive tasks for each source.</p>'+
   (data.followUpNeedsAuthorization?'<p>The hourly check is paused. Save these settings to authorize it again.</p>':'')+
   (unavailable?'<p>Choose a replacement for any source owner who no longer has access to account tasks.</p>':'')+
   personSelect('billingOwnerId','Billing source owner',data.sourceOwners,valueOf(watchDraft,'billingOwnerId',watch.billingOwnerId),'Choose a billing source owner',false)+
   personSelect('supportOwnerId','Support source owner',data.sourceOwners,valueOf(watchDraft,'supportOwnerId',watch.supportOwnerId),'Choose a support source owner',false)+
   button('Save hourly stale-source check'))):''
 const current=data.findings.filter(item=>item.kind==='stale').map(item=>{
  const name=state.accounts.find(account=>account.id===item.accountId)?.name??item.accountId
  const sources=(item.evidence.sources as Pick<StaleSource,'kind'|'sourceSystem'>[]).map(source=>source.sourceSystem==='stripe-test'?'Stripe billing':source.kind)
  return `<li><a href="/app/accounts/${encodeURIComponent(item.accountId)}#health">${escape(name)}</a> · ${escape(sources.join(', '))}</li>`
 }).join('')
 const draft=action==='trust-mapping'?fields:undefined
 const mapping=form('trust-mapping',base,hidden('action','trust-mapping')+field('sourceId','Segment source ID',valueOf(draft,'sourceId'))+field('groupId','Exact group ID',valueOf(draft,'groupId'))+field('userId','Exact user ID (optional)',valueOf(draft,'userId'),'text',false)+field('personId','Customer person ID (for user claims)',valueOf(draft,'personId'),'text',false)+`<label>Correct account<select aria-label="Correct account" name="accountId" required><option value="">Choose the reviewed account</option>${state.accounts.map(a=>`<option value="${escape(a.id)}"${draft?.accountId===a.id?' selected':''}>${escape(a.name)} (${escape(a.id)})</option>`).join('')}</select></label>`+textarea('reason','Source reference and correction evidence',valueOf(draft,'reason'),true,'maxlength="2000" aria-label="Source reference and correction evidence"')+button('Propose group correction'))
 const rows=data.proposals.map(row=>{
  const draft=action==='trust-review'&&fields?.id===row.id?fields:undefined
  const source=row.evidence
  const record=(label:string,value:unknown)=>`<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`
  let facts=''
  if(row.kind==='duplicate')facts=(source.accounts as {id:string;name:string}[]).map(a=>record('Company',`${a.name} (${a.id})`)).join('')+record('Match basis',source.match)
  else if(row.kind==='arr'){
   const contract=source.contract as {currency:string;arrMinor:number;reference:string},stripe=source.stripe as {reference:string;observedAt:string;amounts:{currency:string;arr:{roundedMinor:number}}[]}
   facts=`<dt>Confirmed ARR</dt><dd>${escape(contract.currency)} ${money(contract.arrMinor,contract.currency)}</dd>`+record('Contract reference',contract.reference)+`<dt>Stripe ARR</dt><dd>${stripe.amounts.map(a=>escape(a.currency)+' '+money(a.arr.roundedMinor,a.currency)).join(', ')}</dd>`+record('Stripe reference',stripe.reference)+record('Observed at',stripe.observedAt)
  }else if(row.kind==='mapping'){
   const preview=source.preview as {source:{name:string;reference:string};previous:{account_id:string};account:{id:string};claims:{eventCount:number}},claim=source.claim as {userId:string|null;groupId:string;personId:string|null}
   facts=record('Source',preview.source.name)+record('Source reference',preview.source.reference)+record('Exact group',claim.groupId)+record('Exact user',claim.userId??'Group only')+record('Previous account',preview.previous.account_id)+record('Correct account',preview.account.id)+record('Affected observations',preview.claims.eventCount)+record('Source-owner evidence',source.reference)
   if(source.sourceClaim){const observed=source.sourceClaim as {messageId:string;observedAt:string};facts+=`<dt>Stored group observation</dt><dd><a href="/api/buoy/usage/events?sourceId=${encodeURIComponent((source.claim as {sourceId:string}).sourceId)}&amp;messageId=${encodeURIComponent(observed.messageId)}">Open source observation</a> · ${escape(observed.observedAt)} UTC</dd>`}
  }else if(source.staleSource){
   const cited=source.staleSource as StaleSource
   facts=record('Stale health source',cited.sourceSystem==='stripe-test'?'Stripe billing':cited.kind)+record('Source reference',cited.reference)+
    record('Observed at',cited.observedAt)+record('Freshness threshold',cited.staleAfterDays+' days')
  }else facts=(source.sources as {kind:string;staleAfterDays:number}[]).map(s=>record('Stale health source',`${s.kind}: older than ${s.staleAfterDays} days`)).join('')
  const evidence=`<details><summary>Review source evidence</summary><dl>${facts}</dl></details>`
  const review=row.status==='prepared'?form('trust-review-'+row.id,base,hidden('action','trust-review')+hidden('id',row.id)+`<label>Decision<select aria-label="Decision" name="decision"><option value="approve"${draft?.decision==='approve'?' selected':''}>Approve ${row.kind==='mapping'?'exact correction':'fix task'}</option><option value="reject"${draft?.decision==='reject'?' selected':''}>Reject proposal</option></select></label>`+textarea('reason','Review reason',valueOf(draft,'reason'),true,'maxlength="2000" aria-label="Review reason"')+(row.kind!=='mapping'?personSelect('ownerId','Source owner for fix task',state.people,valueOf(draft,'ownerId',state.operator.id),'Choose an active person',false)+field('dueDate','Fix task due date',valueOf(draft,'dueDate'),'date',false)+'<p>Owner and due date are required when approving a fix task.</p>':'' )+button('Record trust decision')):`<p>${escape(row.status)} · ${escape(row.reviewedAt)} UTC · ${escape(row.reason)}</p>`
  return `<article class="record" id="trust-${escape(row.id)}"><h3>${escape(row.title)}</h3><p><a href="/app/accounts/${encodeURIComponent(row.accountId)}">Open affected account</a></p><p>${escape(row.fix)}</p>${evidence}${review}</article>`
 }).join('')
 return disclosure('Data trust review','Prepare findings, review evidence and approve exact work.',
  settings+section('Current stale health sources',current?`<ul>${current}</ul>`:'<p>No stale billing or support evidence.</p>','trust-current-stale-sources')+
  scan+disclosure('Correct a Segment group','Use a source-owner reference; no identity is inferred.',mapping,'trust-mapping-panel',!!draft)+
  section('Trust proposals',rows||'<p>No data trust proposals yet.</p>','trust-proposals'),'data-trust',open||(action?.startsWith('trust-')??false))
}
