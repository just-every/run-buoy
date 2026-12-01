import type {emailDraftState,playState} from '../play/engine';
import {escape,section,disclosure,form,hidden,field,textarea,button,personSelect,details,pathId} from './html';
import type {State,Fields} from './types';
const select=(name:string,label:string,options:string[],value:string,placeholder:string)=>'<label>'+escape(label)+'<select aria-label="'+escape(label)+'" name="'+escape(name)+'" required><option value="">'+escape(placeholder)+'</option>'+options.map(v=>'<option value="'+escape(v)+'"'+(v===value?' selected':'')+'>'+escape(v)+'</option>').join('')+'</select></label>';
export type PlayPage=Awaited<ReturnType<typeof playState>>;
export function playbooksPanel(data:PlayPage,state:State,accountId:string,values?:Fields){
 const base='/app/accounts/'+pathId(accountId),mine=(action:string)=>values?.action===action;
 const sample={name:'Customer recovery follow-up',ownerId:state.operator.id,enabled:false,reentryDays:30,failureThreshold:3,trigger:{kind:'manual'},entry:null,exit:{match:'all',conditions:[{field:'health.status',op:'eq',value:'healthy'}]},steps:[{id:'review',kind:'task',title:'Review customer evidence',dueDays:1},{id:'wait',kind:'wait',title:'Allow time for recovery',seconds:86400},{id:'check',kind:'branch',title:'Check recovery',rules:{match:'all',conditions:[{field:'health.status',op:'eq',value:'healthy'}]},next:5,otherwise:3},{id:'external',kind:'external',title:'Record the follow-up performed outside Buoy',channel:'webhook'},{id:'draft',kind:'email-draft',title:'Draft a customer check-in',template:{subject:'Checking in with {{account.name}}',body:'Hi {{contact.name}},\n\nCould we find time to review your next steps before {{account.renewalDate}}?'}}]};
 const editor=(id:string,revision:string,config:unknown)=>form('playbook-edit-'+(id||'new'),base,hidden('action','play-publish')+hidden('playbookId',id)+hidden('revision',revision)+textarea('config','Playbook configuration (JSON)',mine('play-publish')&&values?.playbookId===id?values.config:JSON.stringify(config,null,2),true,'aria-label="Playbook configuration (JSON)" maxlength="30000"')+button(id?'Publish new version':'Publish playbook'));
 const create=disclosure('Publish a playbook','Owner/admin versions with task proposals, email drafts and other reviewed steps.',`<p>Start with a disabled definition, then set enabled to true after review. Task steps still require revision-bound approval. Seconds use elapsed UTC time; dueDays uses the installation calendar date. Branch indices are zero-based and only move forward; an index equal to the step count finishes the run.</p>${editor('','',sample)}`,'playbook-publish',mine('play-publish')&&!values?.playbookId);
 const definitions=data.definitions.map(d=>disclosure(d.config.name,`${d.config.enabled?'Enabled':'Disabled; existing runs frozen'} · revision ${d.revision}`,editor(d.id,d.revision,d.config)+form('playbook-enroll-'+d.id,base,hidden('action','play-enroll')+hidden('playbookId',d.id)+hidden('operationKey',crypto.randomUUID())+button('Enroll this account')),'playbook-definition-'+d.id,mine('play-publish')&&values?.playbookId===d.id)).join('');
 const logs=data.runs.map(r=>{
  const entered=mine('play-action')&&values?.runId===r.id?values:undefined;
  const draftStep=r.status==='approval'&&r.config.steps[r.cursor]?.kind==='email-draft';
  const pending=!draftStep&&['approval','receipt'].includes(r.status),act=(action:string,label:string,extra='')=>form('play-run-'+action+'-'+r.id,base,hidden('action','play-action')+hidden('runId',r.id)+hidden('runAction',action)+hidden('revision',r.revision)+extra+button(label)).replace('data-draft','data-draft data-draft-group="play-run-'+r.id+'"');
  const controls=(pending?act('review','Review current inputs'):'')+(r.status==='approval'&&!draftStep&&!r.proposalId?act('approve','Approve this step',textarea('reference','Approval evidence',entered?.reference??'',true,'aria-label="Approval evidence"')):'')+(r.status==='receipt'?act('receipt','Record external-work result',select('outcome','External-work result',['succeeded','failed'],entered?.outcome??'','Choose result')+textarea('reference','External-work evidence reference',entered?.reference??'',true,'aria-label="External-work evidence reference"')):'')+(r.status==='failed'?act('retry','Retry failed step',personSelect('ownerId','Run owner for retry',state.people,entered?.ownerId??r.owner_id,'Choose an active owner')):'');
  return `<article class="record" id="play-run-${escape(r.id)}"><h3>${escape(r.config.name)}</h3><p>Run ${escape(r.id)} · ${escape(r.status)} · step ${r.status==='completed'?'all selected steps complete':r.cursor+1} · version ${escape(r.version_id)}</p>${r.error?'<p>'+escape(r.error)+'</p>':''}${r.due_at?'<p>Wait until (UTC): '+escape(r.due_at)+'</p>':''}${r.proposalId&&r.status==='approval'?'<p><a href="#proposals">Review and approve the task proposal above</a>. If its evidence is stale, review current inputs here to prepare a replacement.</p>':''}${r.status==='approval'&&r.events.at(-1)?.result.changes?'<p>Proposed custom field changes (before → after):</p><pre>'+escape(JSON.stringify(r.events.at(-1)?.result.changes,null,2))+'</pre>':''}${r.status==='approval'&&r.events.at(-1)?.result.childPlaybookId?'<p>Start child playbook '+escape(r.events.at(-1)?.result.childPlaybookId)+' using reviewed version '+escape(r.events.at(-1)?.result.childVersion)+'. Its own sensitive steps still require approval.</p>':''}${controls}${form('play-outcome-'+r.id,base,hidden('action','play-outcome')+hidden('runId',r.id)+hidden('operationKey',crypto.randomUUID())+field('name','Outcome report name','')+field('segmentId','Current segment ID','')+select('kind','Outcome to observe',['healthy','renewed'],'healthy','Choose outcome')+field('windowDays','Observation window (UTC days, 1–365)',30,'number',true,'min="1" max="365" step="1"')+button('Start run outcome tracking'))}<ol class="journal">${r.events.map((e,i)=>{const step=r.config.steps[e.stepIndex],label=step?'Step '+(e.stepIndex+1)+': '+step.title:e.stepIndex<0?'Enrollment':'Run';const status=e.result.draftReviewedBy?'Email draft review completed':step?.kind==='email-draft'&&e.status==='approval'?(e.result.draftContactRevision?'Email draft awaiting review':'Awaiting draft contact'):e.result.reviewedBy?'Current inputs reviewed':e.result.retriedBy?'Retry requested':({running:'Step completed',receipt:'Awaiting external-work result',approval:'Awaiting approval',waiting:'Waiting',failed:'Failed',completed:'Run completed',exited:'Exited',enrolled:'Enrolled'}[e.status]??e.status);return '<li><p>'+escape(label)+' · attempt '+e.attempt+' · '+escape(status)+' · '+escape(e.recordedAt)+'</p>'+details('play-event-'+r.id+'-'+i,label+' inputs and result',e)+'</li>'}).join('')}</ol></article>`;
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
