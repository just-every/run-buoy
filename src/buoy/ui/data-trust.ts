import type {TrustPage} from '../data-trust'
import type {StripeReview} from '../billing/identity'
import {button,disclosure,escape,field,form,hidden,money,personSelect,section,textarea,valueOf} from './html'
import type {Fields,State} from './types'

export function dataTrustPanel(data:TrustPage,state:State,fields?:Fields,open=false){
 const action=fields?.action,base='/app/audit'
 const scan=form('trust-scan',base,hidden('action','trust-scan')+'<p>Find Segment links that need review, possible duplicates, differences in ARR, and stale sources.</p>'+button('Prepare trust review'))
 const draft=action==='trust-mapping'?fields:undefined
 const mapping=form('trust-mapping',base,hidden('action','trust-mapping')+field('sourceId','Segment source ID',valueOf(draft,'sourceId'))+field('groupId','Exact group ID',valueOf(draft,'groupId'))+field('userId','Exact user ID (optional)',valueOf(draft,'userId'),'text',false)+field('personId','Customer person ID (for user claims)',valueOf(draft,'personId'),'text',false)+`<label>Correct account<select aria-label="Correct account" name="accountId" required><option value="">Choose the reviewed account</option>${state.accounts.map(a=>`<option value="${escape(a.id)}"${draft?.accountId===a.id?' selected':''}>${escape(a.name)} (${escape(a.id)})</option>`).join('')}</select></label>`+textarea('reason','Source reference and correction evidence',valueOf(draft,'reason'),true,'maxlength="2000" aria-label="Source reference and correction evidence"')+button('Propose group correction'))
 const record=(label:string,value:unknown)=>`<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`
 const segmentDraft=action==='trust-segment'?fields:undefined
 const segmentGroups=data.segmentReview.map(claim=>{
  const value=JSON.stringify([claim.sourceId,claim.groupId])
  return `<option value="${escape(value)}"${segmentDraft?.segmentGroup===value?' selected':''}>${escape(claim.groupId)} · ${escape(claim.sourceName)} (${claim.eventCount} observations)</option>`
 }).join('')
 const segmentOptions=state.accounts.map(a=>`<option value="${escape(a.id)}"${segmentDraft?.accountId===a.id?' selected':''}>${escape(a.name)} (${escape(a.id)})</option>`).join('')
 const segment=segmentGroups?form('trust-segment',base,hidden('action','trust-segment')
  +`<label>Segment group<select name="segmentGroup" aria-label="Segment group" required><option value="">Choose a group</option>${segmentGroups}</select></label>`
  +`<label>Account for Segment group<select name="accountId" required><option value="">Choose an account</option>${segmentOptions}</select></label>`
  +textarea('reason','Source reference and link evidence',valueOf(segmentDraft,'reason'),true,'maxlength="2000"')+button('Prepare Segment link')):''
 const accountName=(id:string|null)=>{
  const account=state.accounts.find(a=>a.id===id)
  return account?`${account.name} (${account.id})`:id??'Unlinked'
 }
 const stripe=data.stripeReview.map(claim=>{
  const draft=action==='trust-stripe'&&fields?.connectionId===claim.connectionId&&fields?.eventId===claim.eventId?fields:undefined
  const picked=valueOf(draft,'accountId',claim.claimedAccountId??'')
  const facts=record('Source',claim.sourceName)+record('Stripe event',claim.eventId)+record('Received at',claim.receivedAt)
   +record('Current account',accountName(claim.currentAccountId))+record('Suggested account',accountName(claim.claimedAccountId))
  const options=state.accounts.filter(a=>a.id!==claim.currentAccountId).map(a=>`<option value="${escape(a.id)}"${picked===a.id?' selected':''}>${escape(a.name)} (${escape(a.id)})</option>`).join('')
  const prepare=form('trust-stripe-'+claim.connectionId+'-'+claim.eventId,base,hidden('action','trust-stripe')+hidden('connectionId',claim.connectionId)+hidden('customerId',claim.customerId)+hidden('eventId',claim.eventId)
   +`<label>Account for Stripe customer<select name="accountId" required><option value="">Choose an account</option>${options}</select></label>`+button('Prepare Stripe link'))
  return `<article class="record"><h3>${escape(claim.customerId)}</h3><dl>${facts}</dl>${prepare}</article>`
 }).join('')
 const rows=data.proposals.map(row=>{
  const draft=action==='trust-review'&&fields?.id===row.id?fields:undefined
  const source=row.evidence
  let facts=''
  if(row.kind==='duplicate')facts=(source.accounts as {id:string;name:string}[]).map(a=>record('Company',`${a.name} (${a.id})`)).join('')+record('Match basis',source.match)
  else if(row.kind==='arr'){
   const contract=source.contract as {currency:string;arrMinor:number;reference:string},stripe=source.stripe as {reference:string;observedAt:string;amounts:{currency:string;arr:{roundedMinor:number}}[]}
   facts=`<dt>Recorded contract ARR, a yearly rate</dt><dd>${escape(contract.currency)} ${money(contract.arrMinor,contract.currency)}</dd>`+record('Contract reference',contract.reference)+`<dt>Stripe ARR</dt><dd>${stripe.amounts.map(a=>escape(a.currency)+' '+money(a.arr.roundedMinor,a.currency)).join(', ')}</dd>`+record('Stripe reference',stripe.reference)+record('Observed at',stripe.observedAt)
  }else if(source.stripeIdentity){
   const {claim}=source.stripeIdentity as StripeReview
   facts=record('Source',claim.sourceName)+record('Stripe customer',claim.customerId)+record('Stripe event',claim.eventId)
    +record('Current account at review',accountName(claim.currentAccountId))+record('Suggested account',accountName(claim.claimedAccountId))+record('Selected account',accountName(row.accountId))
  }else if(row.kind==='mapping'){
   const preview=source.preview as {source:{name:string;reference:string};previous:{account_id:string}|null;account:{id:string};claims:{eventCount:number};person:{id:string;name:string}|null},claim=source.claim as {userId:string|null;groupId:string;personId:string|null}
   facts=record('Source',preview.source.name)+record('Source reference',preview.source.reference)+record('Exact group',claim.groupId)+record('Exact user',claim.userId??'Group only')+record('Previous account',accountName(preview.previous?.account_id??null))+record('Selected account',accountName(preview.account.id))+record('Affected observations',preview.claims.eventCount)+record('Source-owner evidence',source.reference)
   if(preview.person)facts+=record('Reviewed customer membership',`${preview.person.name} (${preview.person.id})`)
   if(source.sourceClaim){const observed=source.sourceClaim as {messageId:string;observedAt:string};facts+=`<dt>Stored group observation</dt><dd><a href="/api/buoy/usage/events?sourceId=${encodeURIComponent((source.claim as {sourceId:string}).sourceId)}&amp;messageId=${encodeURIComponent(observed.messageId)}">Open source observation</a> · ${escape(observed.observedAt)} UTC</dd>`}
  }else facts=(source.sources as {kind:string;staleAfterDays:number}[]).map(s=>record('Stale health source',`${s.kind}: older than ${s.staleAfterDays} days`)).join('')
  const evidence=`<details><summary>Review source evidence</summary><dl>${facts}</dl></details>`
  const review=row.status==='prepared'?form('trust-review-'+row.id,base,hidden('action','trust-review')+hidden('id',row.id)+`<label>Decision<select aria-label="Decision" name="decision"><option value="approve"${draft?.decision==='approve'?' selected':''}>Approve ${row.kind==='mapping'?'identity link':'fix task'}</option><option value="reject"${draft?.decision==='reject'?' selected':''}>Reject proposal</option></select></label>`+textarea('reason','Review reason',valueOf(draft,'reason'),true,'maxlength="2000" aria-label="Review reason"')+(row.kind!=='mapping'?personSelect('ownerId','Source owner for fix task',state.people,valueOf(draft,'ownerId',state.operator.id),'Choose an active person',false)+field('dueDate','Fix task due date',valueOf(draft,'dueDate'),'date',false)+'<p>Owner and due date are required when approving a fix task.</p>':'' )+button('Record trust decision')):`<p>${row.undo?'Approved':escape(row.status)} · ${escape(row.reviewedAt)} UTC · ${escape(row.reason)}</p>`
  const undoDraft=action==='trust-undo'&&fields?.id===row.id?fields:undefined
  const undo=row.undo?`<p>Undone · ${escape(row.undo.at)} UTC · ${escape(row.undo.reason)}</p>`:row.canUndo
   ?form('trust-undo-'+row.id,base,hidden('action','trust-undo')+hidden('id',row.id)+textarea('reason','Undo reason',valueOf(undoDraft,'reason'),true,'maxlength="2000"')+button('Undo identity link')):''
  return `<article class="record" id="trust-${escape(row.id)}"><h3>${escape(row.title)}</h3><p><a href="/app/accounts/${encodeURIComponent(row.accountId)}">Open affected account</a></p><p>${escape(row.fix)}</p>${evidence}${review}${undo}</article>`
 }).join('')
 const segmentQueue=section('Unlinked Segment groups',`${data.segmentReviewLimited?'<p>Showing the latest 200 groups. <a href="/app/usage#usage-review">Open usage review</a> for other claims.</p>':''}${segment||'<p>No group-only Segment claims need review.</p>'}`,'trust-segment-queue')
 return disclosure('Data trust review','Review identity links and data quality findings.',scan+disclosure('Correct a Segment group','Use a source-owner reference.',mapping,'trust-mapping-panel',!!draft)+segmentQueue+section('Stripe customers to review',stripe||'<p>No Stripe customers need review.</p>','trust-stripe-queue')+section('Trust proposals',rows||'<p>No data trust proposals yet.</p>','trust-proposals'),'data-trust',open||!!action?.startsWith('trust-'))
}
