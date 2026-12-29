import {button,date,disclosure,escape,field,form,hidden,money,personSelect,section,textarea,valueOf} from './html'
import {agreementAnswer,agreementQuestion} from './agreement-question'
import {asOfferedSection,scopeText,type AsOfferedPage} from './as-offered'
import {offerInputs} from './offer-inputs'
import {offerDraft} from './offer-suggestion'
import {renewalApprovals,waitingApprovals} from './renewal-approvals'
import {permissionPanel} from './renewal-permission'
import {canManage,personName,type Fields,type State} from './types'
import {agrees,conflicting,type DecisionTerm} from '../renewals/decisions'
import {outcomeName} from '../renewals/outcome-names'
import type {RenewalReadiness} from '../renewals/readiness'
import type {Pairing} from '../renewals/agreements'
import type {offerView} from '../revenue/model'
import type {PaperworkConfirmation,RenewalPaperwork,RenewalTermValues} from '../revenue/types'
interface Renewal {
 decisionTerm?:DecisionTerm
 decisionConflict?:boolean
 sourceIssue?:import('../renewals/comparison').SourceIssue
 currentTerms?:Pick<Renewal,'contractStart'|'renewalDate'|'expectedArrMinor'|'noticeDeadline'|'currency'|'termMonths'|'termMinor'|'sourceReference'>&{sourceRecordedAt:string}
 readiness?:RenewalReadiness;goalReadiness?:{status:string;total:number;achieved:number;unavailable:number;awaitingConfirmation:number;interpretation:string};id:string;accountId:string;name:string;ownerId:string|null;contractStart:string;renewalDate:string;noticeDeadline:string|null;expectedArrMinor:number;currency:string;stage:string;forecast:string;riskReasons:string[];outcome:string|null;billingReconciliation?:string;billingActual?:{sourceReference:string;observedAt:string;arrMinor:number;expectedArrMinor:number;differenceMinor:number};resultArrMinor?:number;sourceReference:string;revision:string;quarter:string;paperwork:RenewalPaperwork;sourceKind?:string;approvedBy?:string;asOffered?:{name:string};termMonths:number|null;termMinor:number|null;offer:ReturnType<typeof offerView>;counted:boolean;basis:string;questions:{subscriptionId:string;words:string}[];agreement?:Pairing['agreement'];separate?:Pairing['separate'];sourceSubscriptionId?:string}
interface Definition {key:string;label:string;type:string;options?:string[];formula?:string}
interface FieldRecord {id:string;name:string;revision:string;values:Record<string,unknown>;explanations:Record<string,string>}
export interface RenewalPage extends AsOfferedPage {settings:{revision:string;leadDays:number;stages:string[]};records:Renewal[];quarters:string[];fields:{definitions:Definition[];records:FieldRecord[];history:{recordId:string;key:string;oldValue:unknown;newValue:unknown;actor:string;source:string;recordedAt:string}[]};interpretation:string}
export interface RenewalPreview {definition:Definition;records:FieldRecord[];accounts:{id:string;name:string;records:FieldRecord[]}[];totalRecords:number;totalAccounts:number;unsaved:boolean}
const path='/app/renewals',json=(value:unknown)=>JSON.stringify(value,null,2)
const option=(value:string,label:string,selected:unknown)=>`<option value="${escape(value)}"${selected===value?' selected':''}>${escape(label)}</option>`
const select=(name:string,label:string,values:string[],chosen:unknown)=>`<label>${escape(label)}<select aria-label="${escape(label)}" name="${escape(name)}">${values.map(v=>option(v,v,chosen)).join('')}</select></label>`
function fieldValues(record:FieldRecord,definitions:Definition[]){return '<dl>'+definitions.map(d=>'<dt>'+escape(d.label)+' · '+escape(d.type)+'</dt><dd><code>'+escape(json(record.values[d.key]??null))+'</code>'+(record.explanations[d.key]?'<p>'+escape(record.explanations[d.key])+'</p>':'')+'</dd>').join('')+'</dl>'}
function readinessSections(readiness:RenewalReadiness,currency:string){
 const status={ready:'Ready','needs-attention':'Needs attention',unavailable:'Evidence unavailable'}
 const checks=readiness.checklist.map(({message,status:state,evidence,amounts})=>`<li class="record"><p><strong>${status[state]}</strong> · ${escape(message)}</p>
  ${amounts?`<p>Stripe ARR ${money(amounts.actualMinor,currency)} · Expected ARR ${money(amounts.expectedMinor,currency)} · Observed ${date(amounts.observedAt)}</p>`:''}
  <p>${evidence.map(item=>`<a href="${escape(item.href)}">${escape(item.label)}</a>`).join(' · ')}</p></li>`).join('')
 const timeline=readiness.timeline.map(step=>`<li><time datetime="${escape(step.on)}">${date(step.on)}</time> · ${escape(step.title)}</li>`).join('')
 return section('Renewal readiness checklist',`<ul class="journal">${checks}</ul>`,'renewal-readiness')
  +section('Draft customer timeline',`<p>Proposed dates for review with the customer. All dates are UTC.</p><ol class="journal">${timeline}</ol>`,'renewal-customer-timeline')
}

const months=(count:number)=>count+(count===1?' month':' months')
/** ARR is a yearly rate, so every renewal also says what its own signed term brings. */
export function termText({termMonths,termMinor,currency,sourceKind}:{termMonths?:number|null;termMinor?:number|null;currency:string;sourceKind?:string}){
 if(termMonths!=null&&termMinor!=null)return `Signed for ${months(termMonths)}, ${money(termMinor,currency)} in all`
 return sourceKind==='stripe-test'?'Signed term not known from billing':'Signed term worth unavailable: not a whole number of months. Check that the contract end is the last covered day'
}
export const forecastName=(forecast:string)=>forecast==='not-judged'?'Forecast not judged':forecast

// The company's own decision, made before anybody asks for the customer's answer.
function offerPanel(renewal:Renewal,manage:boolean,owner:boolean,fields?:Fields){
 const {offer,termMonths,termMinor,currency,paperwork}=renewal
 const same=renewal.sourceIssue?'Unavailable until the contract rate is verified':termMonths===null||termMinor===null?termText(renewal):`Another term on the same terms brings ${money(termMinor,currency)} for ${months(termMonths)}`
 const decided=!offer?'Not decided yet':offer.decision==='offer'
  ?`Offer ${months(offer.months)} ${offer.frequency==='term'?'for':`at ${money(offer.amountMinor,offer.currency)} per ${offer.frequency==='monthly'?'month':'year'},`} ${money(offer.termMinor!,offer.currency)} in all`:'Do not offer another term'
 const by=offer?`<br>${escape(offer.reference)} · Decided by ${escape(paperwork.offer!.confirmedByName)} on ${date(offer.decidedAt)}${offer.decision==='offer'?'<br>'+scopeText(offer):''}`:''
 const open=!renewal.decisionTerm?.accountOutcomes.length&&(!renewal.outcome||renewal.outcome==='deferred'),sent=offer?.sent
 const reached=offer?.decision!=='offer'?'':`<dt>Sent to the customer</dt><dd>${sent?`Sent on ${date(sent.sentOn)}${open?', no answer recorded yet':''}<br>${escape(sent.reference)} · Recorded by ${escape(paperwork.offer!.sent!.confirmedByName)} on ${date(sent.recordedAt)}`:'Not recorded'}</dd>`
 let body=`<p>Whether to offer this customer another term, and at what price, is the company’s own decision. It sends nothing and is not the customer’s answer.</p><dl><dt>Decision</dt><dd>${decided}${by}</dd>${reached}<dt>For comparison</dt><dd>${escape(same)}.</dd></dl>`
 if(manage&&open){
  if(owner&&!renewal.outcome&&offer?.decision!=='do-not-offer')body+=`<p><a href="${path}/letter?renewal=${encodeURIComponent(renewal.id)}">${sent?'Write to one other person there about this offer':'Offer it and write to the customer in one step'}</a></p>`
  const {draft,note}=offerDraft(fields?.action==='renewal-paperwork'&&fields.item==='offer'?fields:undefined,renewal),prior=offer?.decision==='offer'?offer:undefined
  // Keep the old offer visible above, but don't submit its defaults as
  // explicit overrides of the corrected paper. Never reprice into a new currency.
  const revised=prior&&renewal.currentTerms&&prior.decidedAt<=renewal.currentTerms.sourceRecordedAt
  const defaults=prior?.currency!==currency?undefined:revised?{...prior,firstDay:undefined,quantities:undefined}:prior
  const decision=valueOf(draft,'decision',offer?.decision??'')
  const recovery=draft&&draft.revision!==renewal.revision
   ?`<p><a href="${path}?renewal=${encodeURIComponent(renewal.id)}#renewal-offer">Reload this renewal to review the current offer decision</a></p>`:''
  body+=disclosure(offer?'Change the decision':'Decide the offer','Offer another term with its price, or decide not to offer one.',
   recovery+note+(revised?'<p>Check the price and length against the correction. The first day and quantities now default to the corrected terms.</p>':'')+form('renewal-paperwork-offer',path,hidden('action','renewal-paperwork')+hidden('renewalId',renewal.id)+hidden('item','offer')+hidden('revision',valueOf(draft,'revision',renewal.revision))+
    `<label>Decision<select name="decision" aria-label="Offer decision" required>${option('','Choose a decision',decision)}${option('offer','Offer another term',decision)}${option('do-not-offer','Do not offer another term',decision)}</select></label>`+
    offerInputs(draft,defaults,renewal,offer?.reference)+button('Save offer decision')).replace(' data-draft',''),'renewal-offer-editor',!!(draft||note))
  const mark=fields?.action==='renewal-paperwork'&&fields.item==='offerSent'?fields:undefined
  if(prior)body+=disclosure('Record that the offer was sent','Saving this sends nothing. Give the day and what shows it, such as the message.',
   form('renewal-offer-sent',path,hidden('action','renewal-paperwork')+hidden('renewalId',renewal.id)+hidden('item','offerSent')+hidden('revision',renewal.revision)+
    field('sentOn','Sent on',valueOf(mark,'sentOn',sent?.sentOn),'date')+field('reference','Evidence that it was sent',valueOf(mark,'reference',sent?.reference),'text',true,'maxlength="1000"')+button('Save sent offer')).replace(' data-draft',''),'renewal-offer-sent-editor',!!mark)
 }
 return section('Offer for the next term',body,'renewal-offer')
}

const termLabels={noticeDays:'Notice period',autoRenew:'Auto-renewal',priceUplift:'Price uplift',terminationRights:'Termination rights'} satisfies Record<keyof RenewalTermValues,string>
const termKeys=Object.keys(termLabels) as (keyof RenewalTermValues)[]
const confirmation=(item:PaperworkConfirmation)=>'Confirmed by '+escape(item.confirmedByName)+' on '+date(item.confirmedAt)

function paperworkPanel(renewal:Renewal,manage:boolean,fields?:Fields){
 const {paperwork}=renewal,signature=paperwork.signature
 const terms=termKeys.map(key=>{
  const term=paperwork[key]
  if(!term)return `<dt>${termLabels[key]}</dt><dd>Awaiting confirmation</dd>`
  const value=typeof term.value==='boolean'?(term.value?'Yes':'No'):typeof term.value==='number'?`${term.value} days`:term.value
  return `<dt>${termLabels[key]}</dt><dd>${escape(value)}<br>${escape(term.reference)} · ${confirmation(term)}</dd>`
 }).join('')
 const signed=signature?`Signed ${date(signature.signedOn)} · <a href="${escape(signature.documentUrl)}" rel="noreferrer">Open signed document</a><br>${confirmation(signature)}`:'No signed document recorded'
 let body=section('Renewal paperwork',`<p>Contract period ${date(renewal.contractStart)} to ${date(renewal.renewalDate)}</p><dl>${terms}<dt>Signature evidence</dt><dd>${signed}</dd></dl>`,'renewal-paperwork')
 if(!manage)return body

 const active=fields?.action==='renewal-paperwork'&&!['offer','offerSent'].includes(fields.item)?fields:undefined
 const recovery=active&&active.revision!==renewal.revision
  ?`<p><a href="${path}?renewal=${encodeURIComponent(renewal.id)}#renewal-paperwork-editor">Reload this renewal to review the current paperwork</a></p>`:''
 const submitted=(key:keyof RenewalPaperwork)=>active?.item===key?active:undefined
 const editor=(key:keyof RenewalPaperwork,inputs:string,label:string)=>
  form('renewal-paperwork-'+key,path,hidden('action','renewal-paperwork')+hidden('renewalId',renewal.id)+hidden('item',key)+
   hidden('revision',valueOf(submitted(key),'revision',renewal.revision))+inputs+button(label)).replace(' data-draft','')
 const termEditors=termKeys.map(key=>{
  const term=paperwork[key],draft=submitted(key),label=termLabels[key],current=term?.value
  const initial=typeof current==='boolean'?(current?'yes':'no'):current
  const value=valueOf(draft,'value',initial)
  let input:string
  switch(key){
  case 'noticeDays':input=field('value','Notice period (days)',value,'number',true,'min="0" max="3650" step="1"');break
  case 'autoRenew':input=`<label>Auto-renewal<select name="value" required>${option('','Choose yes or no',value)}${option('yes','Yes',value)}${option('no','No',value)}</select></label>`;break
  case 'priceUplift':input=field('value',label,value,'text',true,'maxlength="1000"');break
  case 'terminationRights':input=textarea('value',label,value,true,'maxlength="2000"');break
  }
  return editor(key,input+field('reference',label+' evidence reference',valueOf(draft,'reference',term?.reference),'text',true,'maxlength="1000"'),'Confirm '+label.toLowerCase())
 }).join('')
 const draft=submitted('signature')
 const signatureEditor=editor('signature',field('documentUrl','Signed document link',valueOf(draft,'documentUrl',signature?.documentUrl),'url',true,'maxlength="2000"')+
  field('signedOn','Signing date',valueOf(draft,'signedOn',signature?.signedOn),'date'),'Save signed document')
 body+=disclosure('Record renewal paperwork','Confirm each term against its evidence and attach the signed document for this period.',recovery+termEditors+signatureEditor,'renewal-paperwork-editor',!!active)
 return body
}

const notCounted=({counted,questions}:Renewal)=>(counted?'':' · Not counted')+(questions.length?' · Open question about its sum':'')
/** Where the sum and the day come from, what is asked about them, and the answer already given. */
function agreementPart(renewal:Renewal,accountRevision:string,manage:boolean,fields?:Fields){
 const {id,accountId,basis,questions,agreement,separate,sourceSubscriptionId}=renewal,back='renewal='+encodeURIComponent(id)
 const answered=separate?[sourceSubscriptionId!]:agreement?.answered?agreement.subscriptions.map(({id})=>id):[]
 return '<p>'+escape(basis)+'</p>'+questions.map(question=>agreementQuestion({...question,accountId,accountRevision},path,back,manage,fields)).join('')
  +(manage?answered.map(subscriptionId=>agreementAnswer({accountId,accountRevision,subscriptionId},path,back,'Change the answer about '+subscriptionId,fields)).join(''):'')
}
/** Where a renewal stands: its outcome, or what is known while nobody has recorded one. */
function standing({outcome,offer,renewalDate,decisionTerm,decisionConflict,sourceIssue}:Renewal){
 if(decisionConflict||decisionTerm&&conflicting(decisionTerm))return 'Conflicting decisions'
 if(sourceIssue)return 'Recorded outcome · '+outcomeName(outcome)+' · yearly change unresolved'
 if(decisionTerm?.accountOutcomes.length&&(!outcome||outcome==='deferred'))return outcomeName(decisionTerm.accountOutcomes[0])+' on the account only'
 if(outcome)return outcomeName(outcome)
 const sent=offer?.sent?'Offer sent, no answer recorded yet':''
 return renewalDate<new Date().toISOString().slice(0,10)?(sent||'No decision recorded')+', term ended':sent||'Open'
}
function accountNote(renewal:Renewal,state:State,canConfirm:boolean){
 const {accountId,renewalDate}=renewal
 const term=renewal.decisionTerm??state.decisionTerms.find(t=>t.ambiguous&&t.accountId===accountId&&t.renewalDate===renewalDate)
 if(!term?.accountOutcomes.length)return ''
 const recorded='The account records <strong>'+escape(outcomeName(term.accountOutcomes[0]))+'</strong> for '+date(renewalDate)+'.'
 const note=term.ambiguous?'The account answer for this date names no agreement. Review this renewal separately.'
  :conflicting(term)?'<strong>Conflicting decisions.</strong> '+(term.accountOutcomes.length===1?recorded:'Review the original approvals.')
  :recorded+(canConfirm?' Confirm that answer here to record the amount.':'')
 return `<p>${note} <a href="/app/accounts/${encodeURIComponent(accountId)}#decisions">Review renewal decisions</a></p>`
}
export function renewalsPage(data:RenewalPage,state:State,fields?:Fields,preview?:RenewalPreview,selectedId?:string){
 // The board and offer editor follow the running terms. Keep the decision
 // on the paper that was in front of the approver when they deferred it.
 const byId=new Map(state.decisionTerms.map(t=>[t.renewalId,t]))
 const records=data.records.map(r=>({...r,...r.currentTerms,decisionTerm:byId.get(r.id)}))
 const manage=canManage(state),selected=records.find(r=>r.id===selectedId)??records[0],mine=fields?.renewalId===selected?.id?fields:undefined
 let body=section('Renewal pipeline','<p>'+escape(data.interpretation)+'</p><p><a href="/app">Accounts</a> · <a href="/app/forecast">Renewal forecast</a> · <a href="/app/expansions">Expansion pipeline</a> · <a href="/app/renewals">All quarters</a></p><form method="get" action="'+path+'">'+select('quarter','Quarter',data.quarters,selected?.quarter)+button('Open quarter')+'</form>')+waitingApprovals(state)
 body+=section('Renewal board',data.settings.stages.map(stage=>'<h3>'+escape(stage)+'</h3><ul class="journal">'+records.filter(r=>r.stage===stage).map(r=>'<li class="record"><h4><a href="'+path+'?renewal='+encodeURIComponent(r.id)+'#renewal-record">'+escape(r.name)+'</a></h4><p>'+escape(r.quarter)+' · '+money(r.expectedArrMinor,r.currency)+(r.sourceIssue?' a year at approval · ':' expected ARR, a yearly rate · ')+escape(forecastName(r.forecast))+notCounted(r)+'</p><p>'+(r.sourceIssue?'At approval · ':'')+escape(termText(r))+'.</p><p>'+(r.sourceKind==='stripe-test'?'Billing period ends ':'Last covered day ')+date(r.renewalDate)+' · Notice '+(r.noticeDeadline?date(r.noticeDeadline):'not confirmed; the deadline may be earlier than the renewal date')+'</p><p>Owner '+escape(personName(state,r.ownerId))+' · '+escape(standing(r))+'</p></li>').join('')+'</ul>').join(''),'renewal-board')
 body+=section('Renewal list',records.length?'<ul class="journal">'+records.map(r=>'<li class="record"><a href="'+path+'?renewal='+encodeURIComponent(r.id)+'#renewal-record">'+escape(r.name)+'</a><p>'+escape(r.quarter)+' · '+escape(r.stage)+' · '+money(r.expectedArrMinor,r.currency)+(r.sourceIssue?' a year at approval · ':' a year · ')+escape(standing(r))+notCounted(r)+'</p></li>').join('')+'</ul>':'<p>No confirmed contract is inside the configured lead window. <a href="/app">Record recurring terms on an account</a>.</p>','renewal-list')
 if(selected){
  const recorded=data.records.find(r=>r.id===selected.id)!
  const pending=selected.outcome==='deferred'&&!selected.sourceKind&&selected.counted
  const term=selected.decisionTerm
  const outcomes=['renewed','renewed-with-expansion','renewed-with-contraction','churned'].filter(outcome=>agrees(term,outcome))
  if(!pending)outcomes.push('deferred')
  const draft=mine?.action==='renewal-outcome'&&!outcomes.includes(mine.outcome)?undefined:mine
  const base=hidden('renewalId',selected.id)+hidden('revision',valueOf(mine,'revision',selected.revision)),record=data.fields.records.find(r=>r.id===selected.id),v=(key:string,initial:unknown='')=>valueOf(draft,key,initial)
  const linked=state.proposals.filter(p=>(p.payload as typeof p.payload&{renewalId?:string}).renewalId===selected.id),account=state.accounts.find(a=>a.id===selected.accountId)
  const yes=linked.flatMap(p=>state.decisions.find(d=>d.proposalId===p.id&&d.outcome===selected.outcome)?.approvedBy??[])[0]
  const by=(yes?'Approved by '+escape(yes.name)+' on '+date(yes.at)+' and recorded by an agent: ':selected.asOffered?`Recorded by an agent without asking, as ${escape(selected.asOffered.name)} allowed for papers signed exactly as offered: `:selected.approvedBy?.startsWith('agent:')?'Recorded by an agent under company policy: ':'Approved ')
  const accountAnswer=accountNote(selected,state,!selected.outcome||pending)
  const issue=selected.sourceIssue
  const dispute=issue?'<p><strong>Yearly change unresolved.</strong> '+(issue.latest?'The contract for these dates now shows '+escape(issue.latest.currency)+' '+money(issue.latest.arrMinor,issue.latest.currency)+' a year.':'The original contract is missing.')+
   ' The approved amounts remain in history. <a href="/app/accounts/'+encodeURIComponent(selected.accountId)+'#contract-history">Review contract history</a>.</p>':''
  const decision=selected.currentTerms
   ?'<p>'+by+'a deferral for the term ending '+date(recorded.renewalDate)+' at '+money(recorded.expectedArrMinor,recorded.currency)+' a year. The corrected term ends '+date(selected.renewalDate)+' at '+money(selected.expectedArrMinor,selected.currency)+' a year.'+(term?.accountOutcomes.length?'':' A final answer is still due.')+'</p>'
   :selected.decisionConflict?'<p>Conflicting decisions. '+(selected.outcome?by+escape(outcomeName(selected.outcome))+(selected.resultArrMinor==null?'':' · '+money(selected.resultArrMinor,selected.currency)+' a year recorded')+'. ':'')+'The result is unknown. <a href="/app/accounts/'+encodeURIComponent(selected.accountId)+'#decisions">Compare the approvals</a>.</p>'
   :issue?'<p>'+by+escape(outcomeName(selected.outcome))+(selected.resultArrMinor==null?'':' at '+escape(selected.currency)+' '+money(selected.resultArrMinor,selected.currency)+' a year')+'.</p>'
   :selected.outcome?'<p>'+by+escape(outcomeName(selected.outcome))+' · '+money(selected.resultArrMinor??selected.expectedArrMinor,selected.currency)+' expected outcome ARR, a yearly rate. Billing reconciliation: '+escape(selected.billingReconciliation??'pending-provider-sync')+'.</p>':''
  const observation=selected.billingActual?'<p>Provider actual ARR '+money(selected.billingActual.arrMinor,selected.currency)+' · Difference from approved expectation '+money(selected.billingActual.differenceMinor,selected.currency)+' · '+escape(selected.billingActual.observedAt)+' · '+escape(selected.billingActual.sourceReference)+'</p>':''
  body+=section(selected.name,'<p><a href="/app/accounts/'+encodeURIComponent(selected.accountId)+'">Open account</a></p><p>Source: '+escape(selected.sourceReference)+'</p>'+agreementPart(selected,account?.revision??'',manage,fields)+'<p>Risk reasons: '+escape(selected.riskReasons.join('; ')||'None recorded')+'</p>'+accountAnswer+dispute+decision+observation
   +(selected.goalReadiness?'<p>Success goal readiness: '+escape(selected.goalReadiness.status)+' · '+escape(selected.goalReadiness.achieved)+' of '+escape(selected.goalReadiness.total)+' achieved · '+escape(selected.goalReadiness.awaitingConfirmation)+' awaiting customer confirmation. <a href="/app/accounts/'+encodeURIComponent(selected.accountId)+'#success-plans">Review plan evidence</a>. '+escape(selected.goalReadiness.interpretation)+'</p>':'')
   +(manage&&!selected.outcome?disclosure('Edit renewal pipeline','Stage, forecast, owner and explicit risk reasons.',form('renewal-edit',path,hidden('action','renewal-edit')+base+select('stage','Renewal stage',data.settings.stages,v('stage',selected.stage))+select('forecast','Forecast category',['not-judged','commit','likely','at-risk'],v('forecast',selected.forecast))+personSelect('ownerId','Renewal owner',state.people,v('ownerId',selected.ownerId),'No owner',false)+textarea('riskReasons','Risk reasons (one per line)',v('riskReasons',selected.riskReasons.join('\n')),false,'aria-label="Risk reasons (one per line)"')+button('Save renewal pipeline')),'renewal-edit-panel',mine?.action==='renewal-edit'):'')
   +(!selected.decisionConflict&&(!selected.outcome||pending)&&outcomes.length?disclosure('Prepare a renewal outcome','A person must separately review and approve. This changes no billing terms.',form('renewal-outcome',path,hidden('action','renewal-outcome')+base+hidden('accountId',selected.accountId)+select('outcome','Renewal outcome',outcomes,v('outcome',outcomes[0]))+field('resultArrMinor','Expected outcome ARR (yearly rate, native minor units)',v('resultArrMinor',outcomes[0]==='churned'?0:selected.expectedArrMinor),'number',true,'min="0" step="1"')+field('reason','Outcome reason code',v('reason'))+textarea('evidence','Outcome evidence',v('evidence'))+button('Prepare renewal outcome'),selected.id+':'+selected.renewalDate),'renewal-outcome-panel',mine?.action==='renewal-outcome'):'')
   +(record?fieldValues(record,data.fields.definitions):''),'renewal-record')
  body+=offerPanel(selected,manage,state.operator.role==='owner',mine)+(manage&&!selected.outcome?permissionPanel(path,selected.id,account,mine):'')+paperworkPanel(selected,manage,mine)
  if(selected.readiness)body+=readinessSections(selected.readiness,selected.currency)
  if(manage&&record){const current=Object.fromEntries(data.fields.definitions.filter(d=>d.type!=='formula').map(d=>[d.key,record.values[d.key]??null]));body+=disclosure('Edit renewal custom fields','All typed values retain their source and history.',form('renewal-values',path,hidden('action','renewal-values')+hidden('renewalId',selected.id)+hidden('revision',valueOf(mine,'revision',record.revision))+textarea('values','Renewal values (JSON object)',v('values',json(current)),true,'aria-label="Renewal values (JSON object)" spellcheck="false"')+field('source','Renewal field source reference',v('source'))+'<p>Use the same text, number, ISO currency/minor units, dates, picklist, multi-select, boolean and read-only formula types as account fields. Omitted manual keys clear. No currency conversion occurs.</p>'+button('Save renewal field values')),'renewal-values-panel',mine?.action==='renewal-values')}
  body+=section('Renewal field and source history','<ol class="journal">'+data.fields.history.filter(h=>h.recordId===selected.id).map(h=>'<li class="record"><h3>'+escape(h.key)+'</h3><p>Previous: <code>'+escape(json(h.oldValue))+'</code></p><p>New: <code>'+escape(json(h.newValue))+'</code></p><p>'+escape(h.actor)+' · '+escape(h.recordedAt)+' UTC · '+escape(h.source)+'</p></li>').join('')+'</ol>','renewal-history')
  const tasks=state.tasks.filter(t=>(t as typeof t&{renewalId?:string}).renewalId===selected.id)
  body+=section('Linked renewal work',tasks.length?'<ul>'+tasks.map(t=>'<li><a href="/app/accounts/'+encodeURIComponent(t.accountId)+'#tasks">'+escape(t.title)+'</a> · '+escape(personName(state,t.handlerId))+' · '+date(t.dueDate)+'</li>').join('')+'</ul>':'<p>No linked task recorded.</p>','renewal-work')
  body+=renewalApprovals(selected.id,selected.accountId,state)
 }
 body+=asOfferedSection(data,state)
 if(manage){
  body+=disclosure('Configure renewal generation','Confirmed contract periods generate once at the chosen UTC lead time.',form('renewal-settings',path,hidden('action','renewal-settings')+hidden('revision',fields?.action==='renewal-settings'?fields.revision:data.settings.revision)+field('leadDays','Lead time (whole UTC days)',valueOf(fields?.action==='renewal-settings'?fields:undefined,'leadDays',data.settings.leadDays),'number',true,'min="0" max="730" step="1"')+textarea('stages','Renewal stages (one per line)',valueOf(fields?.action==='renewal-settings'?fields:undefined,'stages',data.settings.stages.join('\n')),true,'aria-label="Renewal stages (one per line)"')+button('Save renewal configuration')),'renewal-settings-panel',fields?.action==='renewal-settings')
  body+=disclosure('Define or preview a renewal field','The same safe field and formula language as accounts.',form('renewal-field',path,hidden('action','renewal-field')+textarea('definition','Renewal field definition (JSON object)',valueOf(fields?.action==='renewal-field'?fields:undefined,'definition'),true,'spellcheck="false"')+select('intent','Field action',['preview','save'],valueOf(fields?.action==='renewal-field'?fields:undefined,'intent','preview'))+button('Apply renewal field action')),'renewal-field-panel',fields?.action==='renewal-field')
 }
 if(preview)body+=section('Unsaved renewal field preview','<p role="status">Nothing saved. Showing '+preview.records.length+' of '+preview.totalRecords+' real renewals and '+preview.accounts.length+' of '+preview.totalAccounts+' real accounts. Portfolio calculations evaluate every renewal once.</p><ul class="journal">'+preview.accounts.map(a=>'<li class="record"><h3>'+escape(a.name)+'</h3>'+a.records.map(r=>'<h4>'+escape(r.name)+'</h4>'+fieldValues(r,[...data.fields.definitions.filter(d=>d.key!==preview.definition.key),preview.definition])).join('')+'</li>').join('')+'</ul>','renewal-field-preview')
 return body
}
