import type {BindingPreview} from '../billing';
import type {PrivacyPreview,PrivacyReceipt} from './privacy';
import type {WorkspaceListPreview,WorkspaceBulkPreview} from './workspace';
import type {RenewalPreview} from './renewals';
import {expansionLink} from './expansions';
import {surveyForm} from './surveys';
import {revenueReconciliationForm} from './revenue-reconciliation';
import {contractForm} from './revenue';
import {scorecardFormConfig,type ScorecardPreview} from './scorecards';
import {mutateInapp,type InappCredential} from './inapp';
import {mutateCustomerPeople} from './customer-people';
import {permissionInput} from './renewal-permission';
import {noMailAction} from './no-mail';
import {contactAnswered,contactAnsweredMessage} from './contact-requests';
import type {CustomerFieldPreview} from './customer-people';
import type {MappingPreview} from './usage';
import {mutateUsage} from './usage-actions';
import type {UsageCredential} from './usage';
import type { AgentCredential } from './agents';
import {webhookPath} from '../integration/webhooks';
import { mutateTeam } from './team-actions';
import type { TeamPreview } from './team';
import { onboardingMessages } from './onboarding';
import { accountBody } from './account-form';
import {typedAmount} from '../currencies';
import {typedQuantities} from './as-offered';
import { RISK_TEAMS } from '../risk-evidence';
import type {AccountCustomObjects} from '../custom-objects';
import {customRecordFormId,customRecordValues} from './custom-objects';
import type { Api, Fields, Job } from './types';

export class ApiError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export async function apiCall<T>(api: Api, original: Request, path: string, method = 'GET', body?: unknown): Promise<T> {
  const headers = new Headers(original.headers);
  headers.delete('content-length');
  headers.delete('content-type');
  headers.set('accept', 'application/json');
  if (body !== undefined) headers.set('content-type', 'application/json');
  const response = await api(new Request(new URL(path, original.url), { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }));
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const record = data && typeof data === 'object' ? data as Record<string, unknown> : {};
    const message = typeof record.error === 'string' ? record.error : typeof record.message === 'string' ? record.message : 'This request could not be completed. Reload and try again.';
    throw new ApiError(message, response.status);
  }
  return data as T;
}

export interface MutationResult { billingPreview?:BindingPreview; privacyPreview?:PrivacyPreview; workspaceListPreview?:WorkspaceListPreview; workspaceBulkPreview?:WorkspaceBulkPreview; renewalFieldPreview?:RenewalPreview; privacyExport?:unknown; scorecardPreview?:ScorecardPreview; inappCredential?:InappCredential; customerFieldPreview?:CustomerFieldPreview; usageMappingPreview?:MappingPreview; usageCredential?:UsageCredential; fieldPreview?:unknown; agentCredential?:AgentCredential; redirect?: string; message?: string; saved?: string; teamPreview?: TeamPreview }
export async function mutate(api: Api, request: Request, path: string, fields: Fields, accountId?: string): Promise<MutationResult> {
  // Browser form posts must carry their real same-origin Origin. The API also
  // authenticates and authorizes every forwarded write independently.
  if (request.headers.get('origin') !== new URL(request.url).origin) throw new ApiError('This form must be submitted from this Buoy installation. Reload and try again.', 403);
  const send = <T>(url: string, body: unknown, method = 'POST') => apiCall<T>(api, request, url, method, body);
  if(fields.action===contactAnswered){await send('/api/buoy/contact-requests/'+encodeURIComponent(fields.requestId)+'/answered',{askedAt:fields.askedAt,done:fields.done});return {redirect:path,message:contactAnsweredMessage}}
  if(fields.action==='portal-invite'){await send('/api/buoy/portal-invitations',{email:fields.email,displayName:fields.displayName});return {redirect:path+'#success-plans',message:'Customer invitation requested. Share the reviewed plan after the recipient confirms their email.'}}
  if(accountId&&fields.action==='plan-milestone-start'){await send('/api/buoy/outcomes',{name:fields.name,kind:'plan-objective',planIds:[fields.planId],objectiveId:fields.objectiveId,segmentId:fields.segmentId,windowDays:Number(fields.windowDays),operationKey:fields.operationKey});return {redirect:path+'#success-plans',message:'Objective outcome report started. Link it to this plan as a milestone.'}}
  if(accountId&&fields.action==='plan-share'){
   await send('/api/buoy/accounts/'+encodeURIComponent(accountId)+'/portal-sharing',{planId:fields.planId,planRevision:fields.planRevision,email:fields.email,days:Number(fields.days),taskIds:Object.keys(fields).filter(k=>k.startsWith('customerTask:')&&fields[k]==='on').map(k=>k.slice(13)),riskIds:Object.keys(fields).filter(k=>k.startsWith('customerRisk:')&&fields[k]==='on').map(k=>k.slice(13))});return {redirect:path+'#success-plans',message:'Plan shared. Give the recipient their portal sign-in address.'}
  }
  if(accountId&&fields.action==='plan-revoke'){
   await send('/api/buoy/accounts/'+encodeURIComponent(accountId)+'/portal-sharing/'+encodeURIComponent(fields.grantId),{},'DELETE');return {redirect:path+'#success-plans',message:'Customer access revoked.'}
  }

  const accountPath = `/api/buoy/accounts/${encodeURIComponent(accountId ?? '')}`;
  const action = fields.action;
  if(accountId&&action?.startsWith('onboarding-')&&action!=='onboarding-approve'){
    const endpoint=accountPath+'/onboarding', command=action.slice('onboarding-'.length);
    const {projectId,revision,taskId,dueOn,staffOwnerId,customerOwnerId,email,days,grantId}=fields;
    switch(command){
      case 'start':
        await send(endpoint,{operationKey:fields.operationKey,templateId:fields.templateId,name:fields.name,targetOn:fields.targetOn,staffOwnerId:fields.staffOwnerId,customerOwnerId});
        break;
      case 'invite':
        await send('/api/buoy/portal-invitations',{accountId,projectId,revision,email,displayName:fields.displayName});
        break;
      case 'reschedule': case 'complete': case 'share': case 'revoke': case 'assign-customer': case 'assign-staff':
        await send(endpoint+'/'+encodeURIComponent(projectId)+'/action',{action:command,revision,taskId,dueOn,staffOwnerId,customerOwnerId,email,days,grantId});
        break;
      default:
        throw new ApiError('Choose an onboarding action.');
    }
    return {redirect:path+'#onboarding',message:onboardingMessages[command]};
  }
  if(path==='/app/fields'&&action==='custom-object-definition'){
    let definitions:unknown;
    try{definitions=JSON.parse(fields.fields)}catch{throw new ApiError('Enter a valid JSON array for typed fields.')}
    await send('/api/buoy/custom-objects',{name:fields.name,fields:definitions});
    return {redirect:path+'#custom-object-settings',message:'Custom object defined.',saved:'custom-object-definition'};
  }
  if(accountId&&action==='custom-object-save'){
    const route=accountPath+'/custom-objects';
    const data=await apiCall<AccountCustomObjects>(api,request,route);
    if(!data.canEdit)throw new ApiError('This account is outside your current edit authority.',403);
    const definition=data.objects.find(object=>object.id===fields.objectId);
    if(!definition)throw new ApiError('Custom object not found.',404);
    const current=definition.records.find(record=>record.id===fields.recordId);
    const saved=await send<{id:string}>(route+'/'+encodeURIComponent(definition.id),{
      externalId:fields.externalId,source:fields.source,values:customRecordValues(definition.fields,fields,current?.values),
      ...(fields.revision?{revision:Number(fields.revision)}:{}),
    },'PUT');
    return {redirect:path+'#custom-object-record-'+saved.id,message:'Custom object record saved.',saved:customRecordFormId(definition.id,fields.recordId)};
  }
  if(accountId&&action==='champion-departure'){
    const confirmation=await send<{id:string}>(accountPath+'/champion-departures',{operationKey:fields.operationKey,revision:fields.revision,personId:fields.personId,playbookId:fields.playbookId,evidence:fields.evidence});
    return {redirect:path+'#champion-departure-'+encodeURIComponent(confirmation.id),message:'Champion departure confirmed.',saved:'champion-departure'};
  }
  if(accountId&&action==='meeting-create'){
    const result=await send<{id:string}>(accountPath+'/meetings',{contactId:fields.contactId,title:fields.title,
      startsAt:fields.startsAt+'Z',status:fields.status,notes:fields.notes,operationKey:fields.operationKey});
    return {redirect:path+'?meeting='+encodeURIComponent(result.id)+'#meeting-brief',
      message:fields.status==='logged'?'Meeting logged.':'Meeting scheduled.',saved:'meeting-create'};
  }
  if(accountId&&action==='meeting-log'){
    const result=await send<{id:string}>(accountPath+'/meetings/'+encodeURIComponent(fields.meetingId),{notes:fields.notes},'PUT');
    return {redirect:path+'?meeting='+encodeURIComponent(result.id)+'#meeting-brief',message:'Meeting logged.',saved:'meeting-log-'+result.id};
  }
  if(path==='/app/reviews') {
    const parse=(value:string)=>{try{return JSON.parse(value)}catch{throw new ApiError('Enter valid follow-up JSON.')}};
    let result:{id:string}|undefined;
    if(action==='review-create')result=await send('/api/buoy/reviews',{name:fields.name,accountId:fields.accountId,kind:fields.kind,start:fields.start,end:fields.end});
    else if(action==='review-edit') {const slides=Object.keys(fields).filter(k=>k.startsWith('title:')).sort((a,b)=>Number(a.slice(6))-Number(b.slice(6))).map(k=>({title:fields[k],commentary:fields['commentary:'+k.slice(6)]??''}));await send('/api/buoy/reviews/'+encodeURIComponent(fields.id),{revision:fields.revision,slides},'PUT');result={id:fields.id};}
    else if(action==='review-approve'){await send('/api/buoy/reviews/'+encodeURIComponent(fields.id)+'/review',{revision:fields.revision,confirmation:fields.confirmation});result={id:fields.id};}
    else if(action==='review-meeting'){await send('/api/buoy/reviews/'+encodeURIComponent(fields.id)+'/meetings',{revision:fields.revision,accountRevision:fields.accountRevision,operationKey:fields.operationKey,heldOn:fields.heldOn,evidence:fields.evidence,followups:parse(fields.followups)});result={id:fields.id};}
    else throw new ApiError('This review action is unavailable.');
    return {redirect:path+'?review='+encodeURIComponent(result!.id),message:'Business review saved.',saved:action};
  }
  if(path==='/app/reports') {
    if(action==='dashboard-preset'){const saved=await send<{id:string}>('/api/buoy/dashboards',{presetId:fields.presetId,segmentId:fields.segmentId||null});return {redirect:path+'?dashboard='+encodeURIComponent(saved.id),message:'Private starter dashboard created. No sharing or delivery was configured.',saved:'dashboard-preset'};}
    const parse=(value:string)=>{try{return JSON.parse(value)}catch{throw new ApiError('Enter valid report JSON.')}};
    const split=(value:string)=>(value??'').split(',').map(s=>s.trim()).filter(Boolean);
    if(action==='report-create') {const saved=await send<{id:string}>('/api/buoy/reports',{spec:{name:fields.name,object:'account',rules:parse(fields.rules),segmentId:fields.segmentId||null,groupBy:fields.groupBy,measure:fields.measure,operation:fields.operation,formula:fields.formula||null,chart:fields.chart,sharedRoles:split(fields.sharedRoles)}});return {redirect:path+'?report='+encodeURIComponent(saved.id),message:'Report saved.',saved:'report-create'};}
    if(action==='report-edit'){const saved=await send<{id:string}>('/api/buoy/reports',{id:fields.id,revision:fields.revision,spec:parse(fields.spec)});return {redirect:path+'?report='+encodeURIComponent(saved.id),message:'Report saved.',saved:'report-edit-'+fields.id};}
    if(action==='dashboard-create'){const saved=await send<{id:string}>('/api/buoy/dashboards',{name:fields.name,reportIds:split(fields.reportIds),sharedRoles:split(fields.sharedRoles)});return {redirect:path+'?dashboard='+encodeURIComponent(saved.id),message:'Dashboard saved.',saved:'dashboard-create'};}
    throw new ApiError('This report action is unavailable.');
  }
  if(action==='renewal-agreement'&&['/app/forecast','/app/renewals'].includes(path)){
    const {accountId,revision,subscriptionId,answer,evidence}=fields;
    const {effect}=await send<{effect:string}>('/api/buoy/accounts/'+encodeURIComponent(accountId)+'/agreements',{revision,subscriptionId,answer,evidence});
    const back=new URLSearchParams(fields.returnQuery??'');for(const key of [...back.keys()])if(!['period','start','on','ownerId','teamId','segmentId','snapshotId','renewal'].includes(key))back.delete(key);
    return {redirect:path+'?'+back+(path==='/app/forecast'?'#forecast-totals':'#renewal-record'),message:'Answer saved. '+effect};
  }
  if(path==='/app/forecast'){
    if(action==='forecast-override')await send('/api/buoy/renewals/'+encodeURIComponent(fields.renewalId)+'/forecast-override',{revision:fields.revision,category:fields.category,reason:fields.reason});
    else if(action==='forecast-snapshot')await send('/api/buoy/renewals/forecast/snapshots',{});
    else throw new ApiError('Choose a forecast action.');
    const query=new URLSearchParams(fields.returnQuery??'');for(const key of [...query.keys()])if(!['period','start','on','ownerId','teamId','segmentId','snapshotId'].includes(key))query.delete(key);
    return {redirect:'/app/forecast?'+query,message:action==='forecast-override'?'Reasoned forecast override recorded.':'Weekly forecast snapshot retained.'};
  }
  if(path==='/app/billing')return (await import('./billing-actions')).mutateBilling(api,request,fields);
  if(path==='/app/roles')return (await import('./role-actions')).mutateRoles(api,request,fields);
  if(path==='/app/revenue'&&action==='rates'){let rates:unknown;try{rates=JSON.parse(fields.rates)}catch{throw new ApiError('Enter valid JSON for the rate periods.')}await send('/api/buoy/revenue/rates',{revision:fields.revision||null,table:{name:fields.name,mode:fields.mode,rates}});return {redirect:path+'#rate-table-panel',message:'Reporting rates published.',saved:'rate-table-editor'}}
  if(accountId&&action==='onboarding-approve'){
    await send(accountPath+'/plans/'+encodeURIComponent(fields.planId)+'/onboarding-approval',{proposalId:fields.proposalId});
    return {redirect:path+'#success-plan-'+encodeURIComponent(fields.planId),message:'Onboarding dates approved.'};
  }
  if(accountId&&action==='plan-save'){
    let objectives:unknown;try{objectives=JSON.parse(fields.objectives)}catch{throw new ApiError('Enter valid JSON for the objectives.')}
    const taskIds=Object.keys(fields).filter(k=>k.startsWith('linkTask:')&&fields[k]==='on').map(k=>k.slice('linkTask:'.length))
    const milestones=Object.keys(fields).filter(k=>k.startsWith('milestoneTitle:')&&fields[k].trim()&&fields['milestoneRemove:'+k.slice('milestoneTitle:'.length)]!=='on').map(k=>{const key=k.slice('milestoneTitle:'.length);return {id:key===''?crypto.randomUUID():key,title:fields[k],objectiveId:fields['milestoneObjective:'+key],outcomeId:fields['milestoneReport:'+key]}})
    const onboarding=fields.goLiveOn?{goLiveOn:fields.goLiveOn,tasks:Object.keys(fields)
      .filter(k=>k.startsWith('onboardTask:')&&fields[k]==='on')
      .map(k=>{const taskId=k.slice('onboardTask:'.length);return {taskId,customer:fields['onboardOwner:'+taskId]==='customer',dependsOn:fields['onboardPrior:'+taskId]||null}})}:null;
    for(const task of onboarding?.tasks??[])if(!taskIds.includes(task.taskId))taskIds.push(task.taskId);
    await send(accountPath+'/plans',{...(fields.goLiveOn!==undefined?{onboarding}:{}),...(fields.planId?{id:fields.planId,revision:fields.revision}:{}),accountRevision:fields.accountRevision,name:fields.name,staffOwnerId:fields.staffOwnerId,customerOwnerId:fields.customerOwnerId,objectives,milestones,taskIds});
    return {redirect:path+'#success-plans',message:'Internal success plan saved.',saved:'plan-edit-'+(fields.planId||'new')};
  }
  if(accountId&&action==='play-publish'){
    let config:unknown;try{config=JSON.parse(fields.config)}catch{throw new ApiError('Enter valid JSON for the playbook configuration.')}
    await send('/api/buoy/playbooks',{...(fields.playbookId?{id:fields.playbookId,revision:fields.revision}:{}),config});return {redirect:path+'#playbooks',message:'Playbook version published.',saved:'playbook-edit-'+(fields.playbookId||'new')};
  }
  if(accountId&&action==='play-enroll'){await send('/api/buoy/playbooks/'+encodeURIComponent(fields.playbookId)+'/enroll',{accountId,operationKey:fields.operationKey});return {redirect:path+'#playbooks',message:'Playbook enrollment recorded.'}}
  if(accountId&&action==='play-outcome'){await send('/api/buoy/outcomes',{name:fields.name,segmentId:fields.segmentId,kind:fields.kind,windowDays:Number(fields.windowDays),runIds:[fields.runId],operationKey:fields.operationKey});return {redirect:'/app/outcomes',message:'Run outcome tracking started.',saved:'play-outcome-'+fields.runId}}
  if(accountId&&action==='play-action'){await send('/api/buoy/playbook-runs/'+encodeURIComponent(fields.runId)+'/action',{revision:fields.revision,action:fields.runAction,...(fields.reference?{reference:fields.reference}:{}),...(fields.outcome?{outcome:fields.outcome}:{}),...(fields.ownerId?{ownerId:fields.ownerId}:{})});return {redirect:path+'#playbooks',message:'Run action recorded.',saved:'play-run-'+fields.runId}}
  if(accountId&&action==='play-email-draft'){
    await send(accountPath+'/playbook-email-drafts/'+encodeURIComponent(fields.runId),{revision:fields.revision,action:fields.runAction,...(fields.contactId?{contactId:fields.contactId}:{})})
    return {redirect:path+'#playbook-email-drafts',message:'Run action recorded.'}
  }
  if(accountId&&action==='account-hierarchy'){
    const selected=new Map<string,string[]>();for(const [key,value]of Object.entries(fields))if(key.startsWith('stakeholder:')&&value==='on'){const [,personId,role]=key.split(':');selected.set(personId,[...(selected.get(personId)??[]),role]);}
    await send(accountPath+'/hierarchy',{revision:fields.revision,parentId:fields.parentId||null,kind:fields.kind,accountExecutiveId:fields.accountExecutiveId||null,executiveSponsorId:fields.executiveSponsorId||null,supportOwnerId:fields.supportOwnerId||null,stakeholders:[...selected].map(([personId,roles])=>({personId,roles})),source:fields.source},'PUT');return {redirect:path+'#account-hierarchy',message:'Organization and stakeholder roles saved.',saved:'account-hierarchy-form'};
  }
  if(accountId&&action==='account-scorecard'){await send(accountPath+'/scorecard',{revision:fields.revision,versionId:fields.versionId||null},'PUT');return {redirect:path+'#health-scorecard',message:'Record scorecard saved.',saved:'account-scorecard'}}
  if(accountId&&action==='survey-response'){await send('/api/buoy/surveys/responses',surveyForm(fields,accountId));return {redirect:path+'#surveys',message:'Received survey response recorded.'}}
  if(accountId&&action==='nps-invite'){
    await send(accountPath+'/nps-invitations',{personId:fields.npsContact,email:fields.npsEmail,playbookId:fields.npsPlaybook});
    return {redirect:path+'#nps-outbox',message:'NPS invitation added to the local outbox.'};
  }
  if(accountId&&action==='revenue-reconcile'){await send(accountPath+'/revenue-reconciliation',revenueReconciliationForm(fields));return {redirect:path+'#revenue-reconciliation',message:'Revenue mismatch resolved; both sources retained.'}}
  if(accountId&&action==='contract'){await send(accountPath+'/contract',contractForm(fields));return {redirect:path+'#revenue',message:'Recurring contract confirmed.'}}
  if(path==='/app'&&action==='scorecard'){
    const config=scorecardFormConfig(fields);
    if(fields.scorecardIntent==='preview')return {scorecardPreview:await send<ScorecardPreview>('/api/buoy/scorecards/preview',{config})};
    if(fields.scorecardIntent!=='publish')throw new ApiError('Choose preview or publish.');
    await send('/api/buoy/scorecards/publish',{revision:fields.revision||null,config});
    return {redirect:'/app#health-scorecard',message:'Scorecard published.'};
  }
  if(path==='/app'&&action==='scorecard-history-preview')return {scorecardPreview:await send<ScorecardPreview>('/api/buoy/scorecards/preview',{versionId:fields.versionId,...(fields.historyId?{historyId:fields.historyId}:{})})};
  if(path==='/app/workspace'){
    const parse=(text:string)=>{try{return JSON.parse(text)}catch{throw new ApiError('Enter valid JSON for the workspace configuration.')}};
    if(action==='workspace-view'){
      const view={name:fields.name,kind:fields.kind,shared:fields.shared==='on',rules:parse(fields.rules),columns:fields.columns.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),sort:{field:fields.sortField,direction:fields.direction}};
      if(fields.intent==='preview')return {workspaceListPreview:await send<WorkspaceListPreview>('/api/buoy/workspace/lists/preview',view)};
      if(fields.intent!=='save')throw new ApiError('Choose preview or save.');
      const saved=await send<{id:string}>('/api/buoy/workspace/views',{view,...(fields.viewId?{id:fields.viewId,revision:fields.revision}:{})});return {redirect:path+'?view='+encodeURIComponent(saved.id),message:'View saved.',saved:'workspace-view'};
    }
    if(action==='workspace-view-delete'){await send('/api/buoy/workspace/views/'+encodeURIComponent(fields.viewId),{revision:fields.revision},'DELETE');return {redirect:path,message:'Saved view deleted.'}}
    if(action==='workspace-bulk-preview'){
      const input={operationKey:fields.operationKey,kind:fields.kind,recordIds:Object.keys(fields).filter(k=>k.startsWith('record:')&&fields[k]==='on').map(k=>k.slice(7)),action:fields.bulkAction,...(fields.bulkAction==='assign'?{ownerId:fields.ownerId,note:fields.note}:fields.bulkAction==='enroll'?(fields.playbookId?{playbookId:fields.playbookId}:{title:fields.title,dueDate:fields.dueDate}):fields.bulkAction==='segment'?{segmentId:fields.segmentId}:{})};return {workspaceBulkPreview:await send<WorkspaceBulkPreview>('/api/buoy/workspace/bulk/preview',input)};
    }
    if(action==='workspace-bulk-apply'){await send('/api/buoy/workspace/bulk/apply',{...parse(fields.input),fingerprint:fields.fingerprint});return {redirect:path,message:'Reviewed bulk change applied.',saved:'workspace-selection'}}
    throw new ApiError('This workspace action is unavailable.');
  }
  if(path==='/app/expansions'){
    if(action!=='expansion-edit'||!fields.expansionId)throw new ApiError('Choose an expansion opportunity to edit.');
    const amount=fields.expectedArrMinor?.trim()??'';
    if(amount&&!/^\d+$/.test(amount))throw new ApiError('Enter a nonnegative whole amount in minor units, or leave it unestimated.');
    await send('/api/buoy/expansions/'+encodeURIComponent(fields.expansionId),{
      revision:fields.revision,stage:fields.stage,
      ...(Object.hasOwn(fields,'expectedArrMinor')?{expectedArrMinor:amount===''?null:Number(amount)}:{}),
    },'PUT');
    return {redirect:expansionLink(fields.expansionId),message:'Expansion opportunity saved.',saved:'expansion-edit-'+fields.expansionId};
  }
  if(path==='/app/renewals'){
    const record='/api/buoy/renewals/'+encodeURIComponent(fields.renewalId??'');
    const target=path+(fields.renewalId?'?renewal='+encodeURIComponent(fields.renewalId):'');
    if(action==='outreach-mail'){
      const templates=Object.fromEntries(['check-in','review'].map(name=>[name,{subject:fields[name+'-subject'],body:fields[name+'-body']}] as const).filter(([,text])=>text.subject?.trim()||text.body?.trim()));
      await send('/api/buoy/outreach',{renewals:fields.renewals==='on',playbooks:fields.playbooks==='on',templates},'PUT');
      return {redirect:path+'#customer-messages',message:'Customer message settings saved.',saved:action};
    }
    if(action==='outreach-lift'){
      const {optedOutHere}=await send<{optedOutHere:boolean}>('/api/buoy/outreach/lift',{email:fields.email,confirmed:fields.confirmed==='on'});
      return {redirect:path+'#customer-messages',message:optedOutHere?'The earlier request is lifted. This person also opted out here, and that stays.':'The earlier request is lifted. A message still needs this person’s recorded permission.'};
    }
    if(action==='outreach-answer'){await send('/api/buoy/outreach/'+encodeURIComponent(fields.deliveryId)+'/answer',{response:fields.response});return {redirect:path+'#customer-messages',message:'Customer answer recorded.'}}
    if(action==='renewal-as-offered'){
      const enabled=fields.enabled==='yes';
      await send('/api/buoy/renewals/as-offered',{enabled},'PUT');
      return {redirect:path+'#renewals-as-offered',message:enabled?'Renewals signed exactly as offered are now recorded without asking you.':'Your company policy decides again who is asked.'};
    }
    if(action==='renewal-settings'){await send('/api/buoy/renewals/settings',{revision:fields.revision,leadDays:Number(fields.leadDays),stages:fields.stages.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)},'PUT');return {redirect:path,message:'Renewal configuration saved.',saved:'renewal-settings'}}
    if(action==='renewal-edit'){await send(record,{revision:fields.revision,stage:fields.stage,forecast:fields.forecast,ownerId:fields.ownerId||null,riskReasons:fields.riskReasons.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)},'PUT');return {redirect:target,message:'Renewal pipeline saved.',saved:'renewal-edit'}}
    if(action==='renewal-permission'){
      if(fields.person&&(fields.name?.trim()||fields.email?.trim()))throw new ApiError('Choose a person or name someone else, not both.');
      const {name}=await send<{name:string}>(record+'/permission',permissionInput(fields));
      return {redirect:target+'#renewal-permission',message:`Recorded. ${name} may get one message about this renewal. Nothing is sent yet.`};
    }
    if(action==='renewal-paperwork'){
      const {revision,item,value,reference,documentUrl,signedOn}=fields;
      const input: {revision:string;item:string;value:unknown;reference?:string}={revision,item,value,reference};
      if(item==='noticeDays'&&value?.trim())input.value=Number(value);
      if(item==='autoRenew'&&(value==='yes'||value==='no'))input.value=value==='yes';
      if(item==='signature'){input.value={documentUrl,signedOn};delete input.reference;}
      if(item==='offerSent'){
        await send(record+'/paperwork',{...input,value:fields.sentOn},'PUT');
        return {redirect:target+'#renewal-offer',message:'Recorded that the offer was sent.'};
      }
      if(item==='offer'){
        const whole=(text?:string)=>text?.trim()?Number(text):undefined;
        const amountMinor=typedAmount(fields.amount??'',fields.currency??'');
        if(fields.decision==='offer'&&amountMinor===undefined)throw new ApiError('Enter the offered price as an amount, such as 420 or 1,260.50.');
        const quantities=typedQuantities(fields.quantities??'');
        if(!quantities)throw new ApiError('Write each offered product on its own line with its quantity first, such as 10 x Workspace.');
        input.value=fields.decision==='offer'?{decision:'offer',amountMinor,frequency:fields.frequency,months:whole(fields.months),...(fields.firstDay?{firstDay:fields.firstDay}:{}),...(quantities.length?{quantities}:{})}:{decision:fields.decision};
        await send(record+'/paperwork',input,'PUT');
        return {redirect:target+'#renewal-offer',message:'Offer decision saved.'};
      }
      await send(record+'/paperwork',input,'PUT');
      return {redirect:target+'#renewal-paperwork',message:'Renewal paperwork saved.'};
    }
    if(action==='renewal-outcome'){await send('/api/buoy/proposals',{accountId:fields.accountId,kind:'renewal',payload:{renewalId:fields.renewalId,outcome:fields.outcome,resultArrMinor:Number(fields.resultArrMinor),reason:fields.reason,evidence:fields.evidence}});return {redirect:target,message:'Renewal outcome prepared.',saved:'renewal-outcome'}}
    if(action==='renewal-approve'){await send('/api/buoy/proposals/'+encodeURIComponent(fields.proposalId)+'/approve',{});return {redirect:target,message:'Renewal outcome approved.'}}
    if(action==='renewal-field'){
      let definition:unknown;try{definition=JSON.parse(fields.definition)}catch{throw new ApiError('Enter a valid JSON field definition.')}
      if(fields.intent==='preview')return {renewalFieldPreview:await send<RenewalPreview>('/api/buoy/renewal-fields/preview',definition)};
      if(fields.intent!=='save')throw new ApiError('Choose preview or save.');
      await send('/api/buoy/renewal-fields',definition);return {redirect:target,message:'Renewal field saved.',saved:'renewal-field'};
    }
    if(action==='renewal-values'){let values:unknown;try{values=JSON.parse(fields.values)}catch{throw new ApiError('Enter valid JSON renewal values.')}await send(record+'/fields',{revision:fields.revision,values,source:fields.source},'PUT');return {redirect:target,message:'Renewal field values saved.',saved:'renewal-values'}}
    throw new ApiError('This renewal action is unavailable.');
  }
  if(path==='/app/inapp')return mutateInapp(api,request,fields);
  if(path==='/app/connections'){
    if(action==='connection-add')await send('/api/buoy/connections',{name:fields.name,key:fields.key});
    else if(action==='connection-key')await send('/api/buoy/connections/'+encodeURIComponent(fields.id)+'/credential',{key:fields.key},'PUT');
    else if(action==='connection-sync')await send('/api/buoy/connections/'+encodeURIComponent(fields.id)+'/sync',{});
    else if(action==='connection-disconnect')await send('/api/buoy/connections/'+encodeURIComponent(fields.id),{},'DELETE');
    else throw new ApiError('This connection action is not available.');
    return {redirect:path,message:action==='connection-sync'?'Sync attempt recorded. Check its result below.':'Connection updated.'};
  }
  if(path==='/app/adoption') {
    if(action==='adoption-definition')await send('/api/buoy/adoption/definitions',{kind:fields.kind,key:fields.key,name:fields.name,events:fields.events.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)});
    else if(action==='adoption-person-license'){
      if(!['','true','false'].includes(fields.licensed))throw new ApiError('Choose a recorded individual license status.');
      await send('/api/buoy/adoption/person-licenses',{accountId:fields.licenseAccountId,personId:fields.licensePersonId,licensed:fields.licensed===''?null:fields.licensed==='true',...(fields.licensed!==''?{reference:fields.licenseReference,observedAt:fields.licenseObservedAt,staleDays:Number(fields.licenseStaleDays)}:{})},'PUT');
    }
    else if(action==='adoption-consumer'){
      if(![fields.consumerHealth,fields.consumerAlert,fields.consumerEnabled].every(v=>['true','false'].includes(v)))throw new ApiError('Choose measure effects and enabled status.');
      await send('/api/buoy/adoption/consumers',{...(fields.consumerId?{id:fields.consumerId,revision:fields.revision}:{}),name:fields.consumerName,scope:fields.consumerScope,...(fields.consumerScope==='segment'?{segmentId:fields.consumerSegment}:{}),metric:fields.consumerMetric,op:fields.consumerOp,value:fields.consumerValue===''?null:Number(fields.consumerValue),health:fields.consumerHealth==='true',alert:fields.consumerAlert==='true',enabled:fields.consumerEnabled==='true'});
    }
    else if(action==='adoption-seats')await send('/api/buoy/adoption/seats',{accountId:fields.accountId,seats:fields.seats===''?null:Number(fields.seats),...(fields.seats!==''?{reference:fields.reference,observedAt:fields.observedAt,staleDays:Number(fields.staleDays)}:{})},'PUT');
    else throw new ApiError('This adoption action is not available.');
    return {redirect:path,message:'Adoption configuration saved.',saved:action==='adoption-consumer'?(fields.consumerId?'adoption-consumer-form-'+fields.consumerId:'adoption-consumer-new'):action};
  }
  if(path==='/app/customer-people'&&['privacy-holders','privacy-export','privacy-erase','privacy-preview','privacy-hold'].includes(action)){
    const base='/api/buoy/customer-people/'+encodeURIComponent(fields.personId)+'/privacy/';
    if(action==='privacy-holders'){
      let holders:unknown;try{holders=JSON.parse(fields.holders)}catch{throw new ApiError('Enter a valid JSON array of external holders.')}
      await send(base+'holders',{revision:fields.revision,holders},'PUT');
      return {redirect:path+'?person='+encodeURIComponent(fields.personId),message:'External holders recorded.'};
    }
    if(action==='privacy-hold'){
      await send(base+'hold',{revision:fields.revision,confirmation:fields.confirmation,operation:fields.operation,reason:fields.reason});
      return {redirect:path+'?person='+encodeURIComponent(fields.personId),message:'Customer hold '+(fields.operation==='release'?'released':'set')+'.'};
    }
    const emails=(fields.emails??'').split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
    if(action==='privacy-preview')return {privacyPreview:await send<PrivacyPreview>(base+'preview',{revision:fields.revision,emails})};
    const result=await send<{receipt:PrivacyReceipt}>(base+(action==='privacy-export'?'export':'erase'),{revision:fields.revision,confirmation:fields.confirmation,request:{verificationMethod:fields.verificationMethod,receivedDate:fields.receivedDate,requesterReference:fields.requesterReference},...(action==='privacy-erase'?{emails,fingerprint:fields.fingerprint,redactions:Object.keys(fields).filter(k=>k.startsWith('redact:')&&fields[k]==='on').map(k=>k.slice(7))}:{})});
    return action==='privacy-export'?{privacyExport:result}:{redirect:path+'#privacy-receipts',message:result.receipt.outcome==='held'?'Customer retained under hold. Review the receipt.':'Customer erased. Review the privacy receipt.'};
  }
  if(path==='/app/customer-people')return mutateCustomerPeople(api,request,fields);
  if(path==='/app/usage')return mutateUsage(api,request,fields);
  if(path==='/app/fields') {
    const parse=(value:string)=>{try{return JSON.parse(value)}catch{throw new ApiError('Enter valid JSON.')}};
    if(action==='field-preview')return {fieldPreview:await send('/api/buoy/fields/preview',parse(fields.definition))};
    if(action==='field-definition'){
      await send('/api/buoy/fields',{key:fields.key,label:fields.label,type:fields.type,...(['picklist','multi-select'].includes(fields.type)?{options:fields.options.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)}:{}),...(fields.type==='formula'?{formula:fields.formula}:{})});
      return {redirect:path,message:'Field saved.',saved:'field-definition'};
    }
    if(action==='field-values'){
      await send(`/api/buoy/accounts/${encodeURIComponent(fields.accountId)}/fields`,{values:parse(fields.values),revision:fields.revision,source:fields.source},'PUT');
      return {redirect:`${path}?account=${encodeURIComponent(fields.accountId)}`,message:'Field values saved.',saved:`field-values-${fields.accountId}`};
    }
  }
  if(path==='/app/audit') {
    if(action==='health-webhook-subscribe'){
      const accountIds=Object.keys(fields).filter(key=>key.startsWith('webhookAccount:')&&fields[key]==='on').map(key=>key.slice('webhookAccount:'.length));
      await send(webhookPath,{label:fields.label,endpoint:fields.endpoint,signingSecret:fields.signingSecret,accountIds});
      return {redirect:path+'#health-webhooks',message:'Health webhook subscribed.'};
    }
    if(action==='health-webhook-stop'){
      await send(webhookPath+'/'+encodeURIComponent(fields.id),{},'DELETE');
      return {redirect:path+'#health-webhooks',message:'Health webhook stopped.'};
    }
    if(action==='health-webhook-dispatch'){
      await send(webhookPath+'/dispatch',{});
      return {redirect:path+'#health-webhooks',message:'Due webhook deliveries processed.'};
    }
    if(action==='trust-scan'){await send('/api/buoy/trust/scan',{});return {redirect:path+'?trust=review#data-trust',message:'Data trust findings prepared for review.',saved:'trust-scan'};}
    if(action==='trust-mapping'||action==='trust-segment'){
      let {sourceId,groupId}=fields
      if(action==='trust-segment'){
        let group:unknown
        try{group=JSON.parse(fields.segmentGroup)}catch{throw new ApiError('Choose a Segment group.')}
        if(!Array.isArray(group)||group.length!==2||!group.every(value=>typeof value==='string'))throw new ApiError('Choose a Segment group.')
        sourceId=group[0]
        groupId=group[1]
      }
      await send('/api/buoy/trust/mappings',{sourceId,groupId,userId:fields.userId||null,personId:fields.personId||null,accountId:fields.accountId,reason:fields.reason})
      return {redirect:path+'?trust=review#trust-proposals',message:'Segment link prepared for review.',saved:action}
    }
    if(action==='trust-stripe'){await send('/api/buoy/trust/stripe',{connectionId:fields.connectionId,customerId:fields.customerId,eventId:fields.eventId,accountId:fields.accountId});return {redirect:path+'?trust=review#trust-proposals',message:'Stripe link prepared for review.',saved:'trust-stripe-'+fields.connectionId+'-'+fields.eventId};}
    if(action==='trust-review'){await send('/api/buoy/trust/'+encodeURIComponent(fields.id)+'/review',{decision:fields.decision,reason:fields.reason,...(fields.ownerId?{ownerId:fields.ownerId,dueDate:fields.dueDate}:{})});return {redirect:path+'?trust=review#data-trust',message:'Data trust decision recorded.',saved:'trust-review-'+fields.id};}
    if(action==='trust-undo'){await send('/api/buoy/trust/'+encodeURIComponent(fields.id)+'/undo',{reason:fields.reason});return {redirect:path+'?trust=review#trust-'+encodeURIComponent(fields.id),message:'Identity link undone.',saved:'trust-undo-'+fields.id};}
    if(action==='agent-issue') {
      const scopes=[['scopeList','renewals.list'],['scopePlaybook','playbook.prepare'],['scopeRenewal','renewal.prepare'],['scopeStopsRead','stops:read'],['scopeStopsTake','stops:write']].filter(([name])=>fields[name]==='on').map(([,value])=>value);
      const dataClasses=[['classAccount','account'],['classBilling','billing'],['classSupport','support'],['classSentiment','sentiment']].filter(([name])=>fields[name]==='on').map(([,value])=>value);
      return {agentCredential:await send<AgentCredential>('/api/buoy/agent-tokens',{label:fields.label,scopes,dataClasses,expiresDays:Number(fields.expiresDays),requestsPerMinute:Number(fields.requestsPerMinute),budgetMinor:Number(fields.budgetMinor)})};
    }
    if(action==='agent-switch'){await send('/api/buoy/agents/settings',{disabled:fields.disabled==='on'},'PUT');return {redirect:path,message:'Agent switch saved.',saved:action};}
    if(action==='agent-revoke'){await send(`/api/buoy/agent-tokens/${encodeURIComponent(fields.id)}`,{},'DELETE');return {redirect:path,message:'Agent credential revoked.'};}
  }
  if(path==='/app/outcomes'&&action==='outcome-start'){
    await send('/api/buoy/outcomes',{name:fields.name,segmentId:fields.segmentId,kind:fields.kind,windowDays:Number(fields.windowDays),taskIds:fields.taskIds.split(',').map(s=>s.trim()).filter(Boolean),operationKey:fields.operationKey});
    return {redirect:path,message:'Outcome tracking started.',saved:'outcome-start-form'};
  }
  if (path === '/app/segments') {
    if(action==='segment-tiers'){await send('/api/buoy/segments/tiers',{tiers:fields.tiers.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)},'PUT');return {redirect:path,message:'Tier names saved.',saved:action}}
    if(action==='segment-save') {
      let conditions:unknown;try{conditions=JSON.parse(fields.conditions)}catch{throw new ApiError('Enter a valid JSON array of rule conditions.')}
      await send('/api/buoy/segments',{...(fields.segmentId?{id:fields.segmentId,revision:fields.revision}:{}),name:fields.name,mode:fields.mode,rules:{match:fields.match,conditions},accountIds:fields.accountIds.split(',').map(s=>s.trim()).filter(Boolean),tier:fields.tier||null,stage:fields.stage||null,playbook:fields.playbookTitle?{title:fields.playbookTitle,dueDays:Number(fields.dueDays)}:null});
      return {redirect:path,message:'Segment saved.',saved:fields.segmentId?`segment-edit-${fields.segmentId}`:'segment-create'};
    }
    if(action==='segment-classify') {
      await send(`/api/buoy/accounts/${encodeURIComponent(fields.accountId)}/classification`,{tier:fields.tier||null,stage:fields.stage||null},'PUT');
      return {redirect:path,message:'Account classification saved.',saved:action};
    }
  }
  if (path === '/app/team') return mutateTeam(api,request,fields);
  if (path === '/app/notifications') {
    if (action === 'notification-dismiss') {
      await send(`/api/buoy/notifications/${encodeURIComponent(fields.noticeId)}/dismiss`, {reason:fields.reason,until:fields.until});
      return {redirect:path,message:'Signal dismissed until your chosen UTC instant.',saved:'dismiss-'+fields.noticeId};
    }
    if (action === 'notification-preferences') {
      await send('/api/buoy/notifications/preferences', {frequency: fields.frequency, modes: {mention:fields.mention,assignment:fields.assignment,signal:fields.signal,approval:fields.approval}}, 'PUT');
      return {redirect:path,message:'Your notification preferences saved.',saved:action};
    }
    if (action === 'notification-read') {
      await send(`/api/buoy/notifications/${encodeURIComponent(fields.id)}/read`, {});
      return {redirect:path,message:'Notification marked read.'};
    }
    if (action === 'mention') {
      await send(`/api/buoy/accounts/${encodeURIComponent(fields.accountId)}/mentions`, {personId:fields.personId,note:fields.note});
      return {redirect:path,message:'Mention sent to their inbox.',saved:action};
    }
  }
  if (path === '/app' && action === 'account-create') {
    const account = await send<{ id: string }>('/api/buoy/accounts', accountBody(fields));
    return { redirect: `/app/accounts/${encodeURIComponent(account.id)}`, message: 'Account created.', saved: 'account-create' };
  }
  if (path === '/app' && action === 'staleness') {
    await send('/api/buoy/settings/staleness', { billingDays: Number(fields.billingDays), supportDays: Number(fields.supportDays) }, 'PUT');
    return { redirect: '/app', message: 'Freshness thresholds saved.', saved: 'staleness' };
  }
  if (path === '/app' && action === 'task-timing') {
    await send('/api/buoy/settings/tasks', { remindDaysBefore: Number(fields.remindDaysBefore), escalateAfterDays: Number(fields.escalateAfterDays), timeZone: fields.timeZone || null }, 'PUT');
    return { redirect: '/app', message: 'Reminder timing saved.', saved: 'task-timing' };
  }
  if (path === '/app' && action === 'manager') {
    await send(`/api/buoy/people/${encodeURIComponent(fields.personId)}/manager`, { managerId: fields.managerId || null }, 'PUT');
    return { redirect: '/app', message: 'Manager saved.', saved: 'manager' };
  }
  if (path === '/app' && action === 'away') {
    await send(`/api/buoy/people/${encodeURIComponent(fields.personId)}/away`, { coverId: fields.coverId, startsOn: fields.startsOn, endsOn: fields.endsOn });
    return { redirect: '/app', message: 'Away period and cover saved.', saved: 'away' };
  }
  if (accountId) {
    if (action === 'risk-open') {
      const tasks = RISK_TEAMS.map((_, index) => ({ title: fields[`riskTitle${index}`], ownerId: fields[`riskOwner${index}`], dueDate: fields[`riskDue${index}`] }));
      await send(`${accountPath}/risks`, { planId: fields.planId, sourceId: fields.sourceId, eventName: fields.eventName, target: Number(fields.target), tasks });
      return { redirect: path + '#risk-checklist', message: 'Risk opened. Review and approve the assigned remedy.', saved: action };
    }
    if (action === 'risk-approve') {
      await send(`${accountPath}/risks/${encodeURIComponent(fields.id)}/approve`, { revision: fields.revision, reviewChangedEvidence: fields.reviewChangedEvidence === 'yes' });
      return { redirect: path + '#risk-checklist', message: 'Remedy approved and tasks assigned.', saved: action };
    }
    if (action === 'risk-discard') {
      await send(`${accountPath}/risks/${encodeURIComponent(fields.id)}/discard`, {});
      return { redirect: path + '#risk-checklist', message: 'Unapproved risk draft discarded.', saved: action };
    }
    if (action === 'risk-complete') {
      await send(`/api/buoy/tasks/${encodeURIComponent(fields.id)}/complete`, { outcome: fields.outcome, evidence: fields.evidence });
      return { redirect: path + '#risk-checklist', message: 'Remedy task completed.', saved: `risk-complete-${fields.id}` };
    }
    if (action === 'account-update') {
      await send(accountPath, accountBody(fields, accountId), 'PUT');
      return { redirect: path, message: 'Account source refresh saved.', saved: 'account-update' };
    }
    if (action === 'playbook' || action === 'renewal') {
      const payload = action === 'playbook' ? { title: fields.title, dueDate: fields.dueDate, priority: fields.priority, type: fields.type, ...(fields.ownerId ? { ownerId: fields.ownerId } : {}) } : { outcome: fields.outcome, reason: fields.reason, evidence: fields.evidence };
      await send('/api/buoy/proposals', { accountId, kind: action === 'playbook' ? 'playbook' : 'renewal', payload });
      return { redirect: path, message: 'Proposal prepared and awaiting approval.', saved: action };
    }
    if (action === noMailAction) {
      const {name} = await send<{name:string}>(`${accountPath}/no-mail`, { name: fields.name, email: fields.email });
      return { redirect: path, message: `Recorded. Buoy writes no mail to ${name}. Mail you write yourself is not stopped.` };
    }
    if (action === 'sentiment') {
      await send(`${accountPath}/sentiment`, { rating: fields.rating, reason: fields.reason, days: Number(fields.days) });
      return { redirect: path, message: 'CSM sentiment recorded.', saved: 'sentiment' };
    }
    if (action === 'link-issue') {
      const issue = await send<{id:string}>(`${accountPath}/issues`, { url: fields.url });
      return { redirect: `${path}#issue-${encodeURIComponent(issue.id)}`, message: 'Issue linked.', saved: 'link-issue' };
    }
    if (action === 'release-issue') {
      await send(`${accountPath}/issues/${encodeURIComponent(fields.id)}/release`, { shippedOn: fields.shippedOn });
      return { redirect: `${path}#issue-${encodeURIComponent(fields.id)}`, message: 'Release recorded.' };
    }
    if (action === 'approve') {
      await send(`/api/buoy/proposals/${encodeURIComponent(fields.id)}/approve`, {});
      return { redirect: path, message: 'Proposal approved. Review the recorded work or decision below.', saved: `approve-${fields.id}` };
    }
    if (action === 'complete') {
      await send(`/api/buoy/tasks/${encodeURIComponent(fields.id)}/complete`, { outcome: fields.outcome, evidence: fields.evidence });
      return { redirect: path, message: 'Task completion recorded with evidence.', saved: `complete-${fields.id}` };
    }
    if (action === 'account-owner') {
      await send(`${accountPath}/owner`, { ownerId: fields.ownerId, ...(fields.note ? {note:fields.note} : {}) }, 'PUT');
      return { redirect: path, message: 'Account owner saved. Open tasks moved to them.', saved: 'account-owner' };
    }
    if (action === 'delete') {
      await send(accountPath, { confirmation: fields.confirmation }, 'DELETE');
      return { redirect: '/app', message: 'Account deleted.', saved: 'delete' };
    }
  }
  if (path === '/app/imports') {
    if (action === 'import-undo') {
      const job = await send<Job>(`/api/buoy/imports/${encodeURIComponent(fields.id)}/undo`, {});
      return { redirect: path, message: job.state === 'undone' ? 'Import undone.' : 'Undo request recorded. Check its current state in the journal below.', saved: `undo-${fields.id}` };
    }
  }
  throw new ApiError('This form action is not available on this page.', 400);
}
