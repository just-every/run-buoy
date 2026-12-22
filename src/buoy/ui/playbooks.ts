import type {emailDraftState,playState} from '../play/engine';
import {escape,section,disclosure,form,hidden,field,textarea,button,personSelect,details,pathId} from './html';
import type {State,Fields} from './types';
const select=(name:string,label:string,options:string[],value:string,placeholder:string)=>'<label>'+escape(label)+'<select aria-label="'+escape(label)+'" name="'+escape(name)+'" required><option value="">'+escape(placeholder)+'</option>'+options.map(v=>'<option value="'+escape(v)+'"'+(v===value?' selected':'')+'>'+escape(v)+'</option>').join('')+'</select></label>';
const webhookLabels:Record<string,string>={
 dispatching:'Webhook dispatch started',
 accepted:'Webhook accepted',
 'http-error':'Webhook failed',
 unconfirmed:'Webhook outcome unconfirmed',
 blocked:'Webhook blocked before dispatch',
 'reported-delivered':'Unverified receiver report (delivered)',
};
export type PlayPage=Awaited<ReturnType<typeof playState>>;
export function playbooksPanel(data:PlayPage,state:State,accountId:string,values?:Fields){
 const base='/app/accounts/'+pathId(accountId),mine=(action:string)=>values?.action===action;
 const sample={name:'Customer recovery follow-up',ownerId:state.operator.id,enabled:false,reentryDays:30,failureThreshold:3,trigger:{kind:'manual'},entry:null,exit:{match:'all',conditions:[{field:'health.status',op:'eq',value:'healthy'}]},steps:[{id:'review',kind:'task',title:'Review customer evidence',dueDays:1},{id:'wait',kind:'wait',title:'Allow time for recovery',seconds:86400},{id:'check',kind:'branch',title:'Check recovery',rules:{match:'all',conditions:[{field:'health.status',op:'eq',value:'healthy'}]},next:5,otherwise:3},{id:'external',kind:'external',title:'Record the follow-up performed outside Buoy',channel:'webhook'},{id:'draft',kind:'email-draft',title:'Draft a customer check-in',template:{subject:'Checking in with {{account.name}}',body:'Hi {{contact.name}},\n\nCould we find time to review your next steps before {{account.renewalDate}}?'}}]};
 const editor=(id:string,revision:string,config:unknown)=>form('playbook-edit-'+(id||'new'),base,hidden('action','play-publish')+hidden('playbookId',id)+hidden('revision',revision)+textarea('config','Playbook configuration (JSON)',mine('play-publish')&&values?.playbookId===id?values.config:JSON.stringify(config,null,2),true,'aria-label="Playbook configuration (JSON)" maxlength="30000"')+button(id?'Publish new version':'Publish playbook'));
 const create=disclosure('Publish a playbook','Versioned tasks, waits, branches, approvals, email drafts, webhooks and external-work receipts.',`<p>Start with a disabled definition, then set enabled to true after review. Task steps require revision-bound approval by default. Set <code>"delegated": true</code> on a task to wait for a signed <code>buoy.task.create</code> call under company policy. Keep automatic webhooks in a separate playbook. Owners can authorize a signed manual play for an exact segment revision. See <a href="/docs/agents#signed-playbooks">signed playbooks</a> for audience and contact permission. Seconds use elapsed UTC time and dueDays uses the installation calendar date. Branch indices start at zero and only move forward. An index equal to the step count finishes the run.</p><p>Owners can add a <code>webhook</code> step with a <code>url</code> matching the configured endpoint. The run log shows its delivery ID and each attempt.</p>${editor('','',sample)}`,'playbook-publish',mine('play-publish')&&!values?.playbookId);
 const definitions=data.definitions.map(d=>{
  const enroll=d.privatePublication
   ?'<p>Signed private tasks only. The publishing agent enrolls the assigned account. Publishing a staff version ends agent editing. To freeze this play, publish with <code>"enabled": false</code>.</p>'
   :form('playbook-enroll-'+d.id,base,hidden('action','play-enroll')+hidden('playbookId',d.id)+hidden('operationKey',crypto.randomUUID())+button('Enroll this account'))
  return disclosure(d.config.name,`${d.config.enabled?'Enabled':'Disabled; existing runs frozen'} · revision ${d.revision}`,
   editor(d.id,d.revision,d.config)+enroll,'playbook-definition-'+d.id,mine('play-publish')&&values?.playbookId===d.id)
 }).join('');
 const logs=data.runs.map(r=>{
  const entered=mine('play-action')&&values?.runId===r.id?values:undefined;
  const draftStep=r.status==='approval'&&r.config.steps[r.cursor]?.kind==='email-draft';
  const pending=!draftStep&&['approval','receipt'].includes(r.status),act=(action:string,label:string,extra='')=>form('play-run-'+action+'-'+r.id,base,hidden('action','play-action')+hidden('runId',r.id)+hidden('runAction',action)+hidden('revision',r.revision)+extra+button(label)).replace('data-draft','data-draft data-draft-group="play-run-'+r.id+'"');
  const lastEvent=r.events.at(-1),needsReceiverEvidence=lastEvent?.status==='webhook-result';
  const retryEvidence=needsReceiverEvidence?textarea('reference','Receiver evidence confirming it is safe to retry',entered?.runAction==='retry'?entered.reference??'':'',true,'maxlength="1000"'):'';
  const resolveDelivery=r.status==='failed'&&needsReceiverEvidence
   ?act('confirm-delivery','Record delivery reported by receiver',textarea('reference','Receiver evidence confirming delivery',entered?.runAction==='confirm-delivery'?entered.reference??'':'',true,'maxlength="1000"')):'';
  const d=r.delegation
  const delegated=d?'<p>Signed play. A fresh agent decision is required for each step.</p>'
   +(d.delivery_id?'<p>'+(d.route==='mail'?'Mail '+escape(d.status)+(d.reason?' ('+escape(d.reason)+')':''):'Receiver handoff '+escape(d.status))+' · Delivery '+escape(d.delivered_at??'unverified')+
    ' · Response '+escape(d.response??'none')+'. No renewal or revenue inferred.</p>':'')
   +(!['completed','exited'].includes(r.status)?act('stop','Stop this run'):''):''
  const controls=delegated+(pending?act('review','Review current inputs'):'')+(r.status==='approval'&&!draftStep&&!r.proposalId?act('approve','Approve this step',textarea('reference','Approval evidence',entered?.reference??'',true,'aria-label="Approval evidence"')):'')+(r.status==='receipt'?act('receipt','Record external-work result',select('outcome','External-work result',['succeeded','failed'],entered?.outcome??'','Choose result')+textarea('reference','External-work evidence reference',entered?.reference??'',true,'aria-label="External-work evidence reference"')):'')+(r.status==='failed'?act('retry','Retry failed step',personSelect('ownerId','Run owner for retry',state.people,entered?.ownerId??r.owner_id,'Choose an active owner')+retryEvidence):'')+resolveDelivery;
  const events=r.events.map((e,i)=>{
   const step=r.config.steps[e.stepIndex],label=step?'Step '+(e.stepIndex+1)+': '+step.title:e.stepIndex<0?'Enrollment':'Run';
   const webhook=e.result.webhookOutcome,receipt=step?.kind==='external'&&e.result.recordedBy;
   const status=webhookLabels[webhook]??({dispatching:'Message request claimed',handoff:'Handoff '+e.result.status+(e.result.reason?' ('+e.result.reason+')':'')}[e.status])??(receipt?'Unverified external-work report ('+e.result.outcome+')':e.result.reviewedBy?'Current inputs reviewed':e.result.retriedBy?'Retry requested':({running:'Step completed',receipt:'Awaiting external-work result',approval:'Awaiting approval',waiting:'Waiting',failed:'Failed',completed:'Run completed',exited:'Exited',enrolled:'Enrolled'}[e.status]??e.status));
   const http=e.result.httpStatus?' · HTTP '+escape(e.result.httpStatus):'';
   const delivery=e.result.deliveryId?'<p>Delivery ID <code>'+escape(e.result.deliveryId)+'</code></p>':'';
   return '<li><p>'+escape(label)+' · attempt '+e.attempt+' · '+escape(status)+http+' · '+escape(e.recordedAt)+'</p>'+delivery+details('play-event-'+r.id+'-'+i,label+' inputs and result',e)+'</li>';
  }).join('');
  return `<article class="record" id="play-run-${escape(r.id)}"><h3>${escape(r.config.name)}</h3><p>Run ${escape(r.id)} · ${escape(r.status)} · step ${r.status==='completed'?'all selected steps complete':r.cursor+1} · version ${escape(r.version_id)}</p>${r.status==='running'&&r.config.steps[r.cursor]?.delegated?'<p>Awaiting delegated task creation for run revision '+escape(r.revision)+'.</p>':''}${r.error?'<p>'+escape(r.error)+'</p>':''}${r.status==='waiting'&&r.due_at?'<p>Wait until (UTC): '+escape(r.due_at)+'</p>':''}${r.proposalId&&r.status==='approval'?'<p><a href="#proposals">Review and approve the task proposal above</a>. If its evidence is stale, review current inputs here to prepare a replacement.</p>':''}${r.status==='approval'&&r.events.at(-1)?.result.changes?'<p>Proposed custom field changes (before → after):</p><pre>'+escape(JSON.stringify(r.events.at(-1)?.result.changes,null,2))+'</pre>':''}${r.status==='approval'&&r.events.at(-1)?.result.childPlaybookId?'<p>Start child playbook '+escape(r.events.at(-1)?.result.childPlaybookId)+' using reviewed version '+escape(r.events.at(-1)?.result.childVersion)+'. Its own sensitive steps still require approval.</p>':''}${controls}${form('play-outcome-'+r.id,base,hidden('action','play-outcome')+hidden('runId',r.id)+hidden('operationKey',crypto.randomUUID())+field('name','Outcome report name','')+field('segmentId','Current segment ID','')+select('kind','Outcome to observe',['healthy','renewed'],'healthy','Choose outcome')+field('windowDays','Observation window (UTC days, 1–365)',30,'number',true,'min="1" max="365" step="1"')+button('Start run outcome tracking'))}<ol class="journal">${events}</ol></article>`;
 }).join('');
 return section('Multi-step playbooks',`<p>${escape(data.interpretation)}</p><p><a href="/docs/playbooks">Playbook configuration and run-history guide</a></p>${create}${definitions}${logs||'<p>No playbook runs for this account yet.</p>'}`,'playbooks');
}

export type PlaybookDrafts = {drafts:Awaited<ReturnType<typeof emailDraftState>>};

export function playbookDraftsPanel({drafts}:PlaybookDrafts,accountId:string){
 const path='/app/accounts/'+pathId(accountId),api='/api/buoy/accounts/'+pathId(accountId)+'/playbook-email-drafts/';
 const cards=drafts.map(draft=>{
  const act=(action:string,label:string,extra='')=>form('email-draft-'+action+'-'+draft.id,path,
   hidden('action','play-email-draft')+hidden('runId',draft.id)+hidden('runAction',action)+hidden('revision',draft.revision)+extra+button(label)).replace(' data-draft','');
  const contactId=draft.contactId??(draft.contacts.length===1?draft.contacts[0].id:null);
  const review=draft.contacts.length
   ?act('review','Prepare draft for review',personSelect('contactId','Email draft contact',draft.contacts,contactId,'Choose an account contact'))
   :'<p>Link a customer contact to this account to prepare an email draft.</p>';
  const editor=draft.content
   ?`<div data-email-draft-content>
      <p>Draft for <strong>${escape(draft.contacts.find(p=>p.id===contactId)?.displayName)}</strong>. Review and edit the text before copying it to your email app.</p>
      ${field('subject','Email draft subject',draft.content.subject,'text',false)}
      <button type="button" class="secondary" data-copy-email-draft="subject">Copy subject</button>
      ${textarea('body','Email draft body',draft.content.body,false)}
      <button type="button" class="secondary" data-copy-email-draft="body">Copy body</button>
      ${act('finish-draft','Finish draft review')}
     </div><p role="status"></p>`
   :'';
  const controls=draft.content?` data-email-draft="${escape(api+pathId(draft.id))}" data-revision="${escape(draft.revision)}" data-draft-contact="${escape(contactId)}"`:'';
  return `<article class="record"${controls}><h3>${escape(draft.title)}</h3>${draft.stale?'<p>Contact or account evidence changed. Prepare a fresh draft for review.</p>':''}${review}${editor}</article>`;
 }).join('');
 return section('Playbook email drafts',cards||'<p>No email drafts are awaiting review.</p>','playbook-email-drafts');
}
