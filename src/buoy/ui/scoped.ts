import {inboxItems,type InboxPage} from './notifications'
import {plansPanel,type PlansPage} from './plans'
import {playbookDraftsPanel,type PlaybookDrafts} from './playbooks'
import type {State} from './types'
import {riskPanel} from './account'
import type {riskChecklist} from '../risk-evidence'
import {retainedReviewsPage} from './scoped-plan-reviews'
import {readReportsPage} from './reports'
import {forecastPage,type ForecastPage} from './forecast'
import {expansionsPage,scopedExpansionInbox} from './expansions'
import type {ExpansionState} from '../expansions'
import {mutate} from './actions'
import {scopedRenewalApprovalPage} from './scoped-renewal-approval'
import type {ScopedRenewalApprovals} from '../roles/renewal-approval'
import {scopedReportsPage} from './scoped-reports'
import type {ScopedRetentionReport} from '../roles/reports'
import type {ScopedWorkspaceHome} from '../roles/workspace'
import {scopedWorkspacePage} from './scoped-workspace'
import {scopedMeetingPanels,type MeetingPage} from './meetings'
import type {accountActivity} from '../activity'
import type {ProjectedState} from '../roles'
import {ApiError,apiCall} from './actions'
import {date,escape,pathId,section} from './html'
import type {departureEvidence,departureInbox} from '../notify'
import {departureInboxPage} from './notifications'
import {contactAnswered,contactAnsweredMessage,contactRequestsNotice,contactRequestsPanel,readContactRequests} from './contact-requests'
import type {Fields} from './types'
import {scopedAccountsPage,showForecast} from './roles'
import {searchPage,type SearchPage} from './search'
import {shell} from './shell'
import type {Api} from './types'
import {noticeDaysPanel} from './notice-days'
import type {LinkedIssue} from '../issues'
import {linkedIssuesPanel,linkedIssuesStyle} from './linked-issues'
import type {AccountCustomObjects} from '../custom-objects'
import {customObjectPanel} from './custom-objects'

export async function scopedPage(request:Request,api:Api,state:ProjectedState,company:string){
 const url=new URL(request.url),path=url.pathname
 let title='Accounts',status=200,body:string,error:string|undefined,fields:Fields|undefined
 let accountId='';try{if(/^\/app\/accounts\/[^/]+$/.test(path))accountId=decodeURIComponent(path.slice('/app/accounts/'.length))}catch{}
 const selected=state.accounts.find(a=>a.id===accountId)
 const canReviewDrafts=selected?.ownerId===state.operator.id&&state.roleAccess.permissions.playbooks==='draft'
 const readDrafts=()=>apiCall<PlaybookDrafts>(api,request,'/api/buoy/accounts/'+encodeURIComponent(accountId)+'/playbook-email-drafts')
 if(path==='/app/reviews')return retainedReviewsPage(request,api,state)
 if(path==='/app/expansions'){
  const title='Expansion pipeline'
  if(request.method==='POST'){
   try{
    if(Number(request.headers.get('content-length')??0)>1_048_576)throw new ApiError('This form is too large.',413)
    fields=Object.fromEntries([...await request.formData()].map(([key,value])=>[key,typeof value==='string'?value:'']))
    const result=await mutate(api,request,path,fields)
    const target=new URL(result.redirect!,request.url)
    target.searchParams.set('success','1')
    if(result.saved)target.searchParams.set('saved',path+'|'+result.saved)
    return new Response(null,{status:303,headers:{location:target.pathname+target.search+target.hash,'cache-control':'no-store'}})
   }catch(caught){
    status=caught instanceof ApiError?caught.status:400
    error=caught instanceof Error?caught.message:'The update could not be saved.'
   }
  }else if(!['GET','HEAD'].includes(request.method)){
   return shell({title,body:section('Action unavailable','<p>This action is unavailable to your assigned profile.</p>'),state,current:path,status:403})
  }
  try{
   const data=await apiCall<ExpansionState>(api,request,'/api/buoy/expansions')
   const id=fields?.expansionId??url.searchParams.get('opportunity')??undefined
   if(status===200&&id&&!data.records.some(record=>record.id===id))status=404
   body=expansionsPage(data,true,fields,id)
  }catch(caught){
   status=caught instanceof ApiError?caught.status:503
   body=section('Expansion access unavailable','<p>'+escape(caught instanceof Error?caught.message:'Reload and try again.')+'</p>')
  }
  const response=await shell({title,body,state,current:path,status,error,success:url.searchParams.get('success')==='1'?'Expansion opportunity saved.':undefined})
  return request.method==='HEAD'?new Response(null,{status:response.status,headers:response.headers}):response
 }
 if(path==='/app/notifications'){
  let fields:Fields|undefined
  try{
   if(request.method==='POST'){
    fields=Object.fromEntries([...await request.formData()].map(([key,value])=>[key,typeof value==='string'?value:'']))
    if(!['notification-dismiss','notification-read',contactAnswered].includes(fields.action))throw new ApiError('This alert action is unavailable.',403)
    const result=await mutate(api,request,path,fields)
    return new Response(null,{status:303,headers:{location:(result.redirect??path)+(fields.action===contactAnswered?'?success='+encodeURIComponent(contactAnsweredMessage):''),'cache-control':'no-store'}})
   }
   if(!['GET','HEAD'].includes(request.method))throw new ApiError('This alert action is unavailable.',403)
  }catch(caught){status=caught instanceof ApiError?caught.status:400;error=caught instanceof Error?caught.message:'The alert could not be dismissed.'}
  try{
   type Departure=Awaited<ReturnType<typeof departureInbox>>['items'][number]
   const {items}=await apiCall<{items:(InboxPage['items'][number]|Departure)[]}>(api,request,'/api/buoy/notifications')
   body=departureInboxPage({items:items.filter((item):item is Departure=>!!item.departureId)},fields)
   const onboarding=items.filter((item):item is InboxPage['items'][number]=>!item.departureId)
   if(onboarding.length)body+=inboxItems(onboarding,fields)
  }
  catch(caught){status=caught instanceof ApiError?caught.status:503;body=section('Departure alerts unavailable','<p>Reload the inbox to try again.</p>')}
  try{body=contactRequestsPanel(await readContactRequests(api,request),path,fields)+body}
  catch(caught){status=caught instanceof ApiError?caught.status:503;body=section('Requests for contact unavailable','<p>Reload the inbox to try again.</p>')+body}
  if(state.accounts.some(account=>account.commercialAccess==='full')){
   try{body+=scopedExpansionInbox(await apiCall<ExpansionState>(api,request,'/api/buoy/expansions'))}
   catch(caught){if(!(caught instanceof ApiError&&caught.status===403))body+=section('Expansion alerts unavailable','<p>Reload the inbox to try again.</p>')}
  }
  const response=await shell({title:'Inbox',body,state,current:path,status,error,success:url.searchParams.get('success')===contactAnsweredMessage?contactAnsweredMessage:undefined})
  return request.method==='HEAD'?new Response(null,{status:response.status,headers:response.headers}):response
 }
 const accountForm=request.method==='POST'&&selected?await request.clone().formData().catch(()=>null):null
 if(selected&&accountForm?.get('action')==='play-email-draft'){
  if(!canReviewDrafts)return shell({title:selected.name,body:scopedAccountsPage(state,accountId),state,current:'/app',status:403,error:'Email draft review requires access to your own account.'})
  try{
   const result=await mutate(api,request,path,Object.fromEntries([...accountForm].map(([key,value])=>[key,String(value)])),accountId)
   return new Response(null,{status:303,headers:{location:result.redirect??path,'cache-control':'no-store'}})
  }catch(caught){
   const drafts=await readDrafts().catch(()=>undefined)
   return shell({title:selected.name,body:scopedAccountsPage(state,accountId)+(drafts?playbookDraftsPanel(drafts,accountId):''),state,current:'/app',status:caught instanceof ApiError?caught.status:400,error:caught instanceof Error?caught.message:'The email draft could not be reviewed.',playbookCopy:drafts?.drafts.some(draft=>draft.content!==null)})
  }
 }
 const customRecordPost=accountForm?.get('action')==='custom-object-save'
 if(customRecordPost){
  try{
   fields=Object.fromEntries([...accountForm!].map(([key,value])=>[key,typeof value==='string'?value:'']))
   const result=await mutate(api,request,path,fields,accountId)
   const target=new URL(result.redirect??path,request.url)
   if(result.saved)target.searchParams.set('saved',path+'|'+result.saved)
   return new Response(null,{status:303,headers:{location:target.pathname+target.search+target.hash,'cache-control':'no-store'}})
  }catch(caught){status=caught instanceof ApiError?caught.status:400;error=caught instanceof Error?caught.message:'The custom object record could not be saved.'}
 }
 const action=accountForm?.get('action'),meetingAction=action==='meeting-create'||action==='meeting-log'
 if(meetingAction&&accountForm){
  try{
   fields=Object.fromEntries([...accountForm].map(([key,value])=>[key,typeof value==='string'?value:'']))
   const result=await mutate(api,request,path,fields,accountId)
   if(result.redirect){
    const target=new URL(result.redirect,request.url)
    if(result.saved)target.searchParams.set('saved',path+'|'+result.saved)
    if(result.message)target.searchParams.set('success',result.message)
    return new Response(null,{status:303,headers:{location:target.pathname+target.search+target.hash,'cache-control':'no-store'}})
   }
  }catch(caught){status=caught instanceof ApiError?caught.status:400;error=caught instanceof Error?caught.message:'The meeting could not be saved.'}
 }
 if(selected&&['plan-save','onboarding-approve'].includes(String(accountForm?.get('action')))){
  let draft:Fields|undefined,message:string|undefined,code=200
  try{draft=Object.fromEntries([...await request.formData()].map(([k,v])=>[k,String(v)]));const result=await mutate(api,request,path,draft,accountId);return new Response(null,{status:303,headers:{location:result.redirect??path,'cache-control':'no-store'}})}catch(caught){code=caught instanceof ApiError?caught.status:400;message=caught instanceof Error?caught.message:'Plan could not be saved.'}
  const plans=await apiCall<PlansPage>(api,request,'/api/buoy/accounts/'+encodeURIComponent(accountId)+'/plans')
  return shell({title:selected.name,body:scopedAccountsPage(state,accountId)+plansPanel(plans,state as unknown as State,accountId,[],draft),state,current:'/app',status:code,error:message})
 }
 if(request.method==='POST'&&path==='/app/reports'){
  try{
   if(request.headers.get('origin')!==url.origin)throw new ApiError('Submit this form from this installation.',403)
   fields=Object.fromEntries([...await request.formData()].map(([key,value])=>[key,typeof value==='string'?value:'']))
   const result=await mutate(api,request,path,fields)
   if(result.redirect){const target=new URL(result.redirect,request.url);if(result.saved)target.searchParams.set('saved',path+'|'+result.saved);return new Response(null,{status:303,headers:{location:target.pathname+target.search,'cache-control':'no-store'}})}
  }catch(caught){status=caught instanceof ApiError?caught.status:503;error=caught instanceof Error?caught.message:'The report definition could not be saved.'}
 }
 if(request.method==='POST'&&path==='/app/forecast'){
  try{fields=Object.fromEntries([...await request.formData()].map(([key,value])=>[key,typeof value==='string'?value:'']));const result=await mutate(api,request,path,fields);if(result.redirect)return new Response(null,{status:303,headers:{location:result.redirect,'cache-control':'no-store'}})}catch(caught){status=caught instanceof ApiError?caught.status:503;error=caught instanceof Error?caught.message:'Forecast override could not be recorded.'}
 }
 if(request.method==='POST'&&path==='/app/approvals'){
  try{
   if(request.headers.get('origin')!==url.origin)throw new ApiError('Submit this form from this installation.',403)
   fields=Object.fromEntries([...await request.formData()].map(([key,value])=>[key,typeof value==='string'?value:'']))
   if(fields.action!=='scoped-renewal-approve'||!fields.proposalId)throw new ApiError('This approval action is unavailable.',403)
   await apiCall(api,request,'/api/buoy/proposals/'+encodeURIComponent(fields.proposalId)+'/approve','POST',{revision:fields.revision,sourceRevision:fields.sourceRevision||null})
   return new Response(null,{status:303,headers:{location:'/app/approvals?recorded=1#scoped-renewal-approvals','cache-control':'no-store'}})
  }catch(caught){status=caught instanceof ApiError?caught.status:503;error=caught instanceof Error?caught.message:'The renewal outcome could not be approved.'}
 }
 if(request.method==='POST'&&selected?.canEdit&&!customRecordPost&&!meetingAction){
  try{
   if(request.headers.get('origin')!==url.origin)throw new ApiError('Submit this form from this installation.',403)
   fields=Object.fromEntries([...await request.formData()].map(([key,value])=>[key,typeof value==='string'?value:'']))
   if(fields.action==='link-issue'||fields.action==='release-issue'||fields.action===contactAnswered){
    const result=await mutate(api,request,path,fields,accountId)
    const target=new URL(result.redirect??path,request.url)
    if(result.message)target.searchParams.set('success',result.message)
    return new Response(null,{status:303,headers:{location:target.pathname+target.search+target.hash,'cache-control':'no-store'}})
   }
   if(['risk-open','risk-approve','risk-discard','risk-complete'].includes(fields.action)){
    const result=await mutate(api,request,path,fields,accountId)
    const target=new URL(result.redirect??path,url);if(result.saved)target.searchParams.set('saved',path+'|'+result.saved)
    return new Response(null,{status:303,headers:{location:target.pathname+target.search+target.hash,'cache-control':'no-store'}})
   }
   if(fields.action!=='scoped-account-edit')throw new ApiError('This action is unavailable.',403)
   await apiCall(api,request,'/api/buoy/accounts/'+encodeURIComponent(accountId),'PATCH',{revision:fields.revision,name:fields.name,renewalDate:fields.renewalDate,...(fields.noticeDays?.trim()?{noticeDays:/^\d+$/.test(fields.noticeDays.trim())?Number(fields.noticeDays):fields.noticeDays}:{}),renewalEvidence:fields.renewalEvidence})
   return new Response(null,{status:303,headers:{location:path+'?saved='+encodeURIComponent(path+'|scoped-account-edit')+'#scoped-account','cache-control':'no-store'}})
  }catch(caught){status=caught instanceof ApiError?caught.status:503;error=caught instanceof Error?caught.message:'The account could not be changed.'}
 }
 if(path==='/app/reports'){title='Reports and dashboards';try{body=await readReportsPage(api,request,fields)}catch(caught){status=caught instanceof ApiError?caught.status:503;body=section('Reports unavailable','<p>Your current profile cannot read this report selection.</p>')}}else if(path==='/app/forecast'){title='Renewal forecast';const query=fields?.returnQuery?new URLSearchParams(fields.returnQuery):url.searchParams;try{body=forecastPage(query,await apiCall<ForecastPage>(api,request,'/api/buoy/renewals/forecast?'+query),fields,true)}catch(caught){status=caught instanceof ApiError?caught.status:503;body=section('Forecast unavailable','<p>Your current profile cannot read this selection.</p>')}}else if(path==='/app/approvals'&&(['GET','HEAD'].includes(request.method)||fields?.action==='scoped-renewal-approve')){
  title='Renewal reviews'
  try{body=scopedRenewalApprovalPage(await apiCall<ScopedRenewalApprovals>(api,request,'/api/buoy/renewals/approvals'),fields)}
  catch(caught){status=caught instanceof ApiError?caught.status:503;body=section('Review unavailable','<p>Your current profile cannot review renewal decisions.</p>')}
 }else if(request.method==='POST'&&selected&&(selected.canEdit||customRecordPost||meetingAction)){title=selected.name;body=scopedAccountsPage(state,accountId,fields)}else if(!['GET','HEAD'].includes(request.method)){
  status=403;body=section('Action unavailable','<p>This action is not available to your assigned profile.</p>')
 }else if(path==='/app/revenue'){
  title='Retention'
  try{body=scopedReportsPage(url.searchParams,await apiCall<ScopedRetentionReport>(api,request,'/api/buoy/revenue/retention?'+url.searchParams),undefined,showForecast(state))}
  catch(caught){status=caught instanceof ApiError?caught.status:503;body=scopedReportsPage(url.searchParams,undefined,caught instanceof Error?caught.message:'The report is unavailable.')}
 }else if(path==='/app/workspace'){
  title='Your workspace'
  try{body=await noticeDaysPanel(api,request)+scopedWorkspacePage(await apiCall<ScopedWorkspaceHome>(api,request,'/api/buoy/workspace/home'+(url.searchParams.has('person')?'?person='+encodeURIComponent(url.searchParams.get('person')!):'')))}
  catch(error){status=error instanceof ApiError?error.status:503;body=section('Workspace unavailable','<p>Your current profile cannot open this home.</p><p><a href="/app/workspace">Open your own workspace</a></p>')}
 }else if(path==='/app/search'){
  title='Search'
  try{body=searchPage(url.searchParams,url.searchParams.has('q')?await apiCall<SearchPage>(api,request,'/api/buoy/search?'+url.searchParams):undefined,undefined,true)}
  catch(error){status=error instanceof ApiError?error.status:503;body=searchPage(url.searchParams,undefined,error instanceof Error?error.message:'Search is unavailable. Try again.',true)}
 }else if(path==='/app'){
  body=contactRequestsNotice(await readContactRequests(api,request))+company+await noticeDaysPanel(api,request)+scopedAccountsPage(state)
  if(state.accounts.some(account=>account.commercialAccess==='full'))body+=section('Expansion','<p><a href="/app/expansions">Open the seat expansion pipeline</a> · <a href="/app/notifications">Open your seat expansion alerts</a></p>')
 }
 else if(/^\/app\/accounts\/[^/]+$/.test(path)){
  const account=state.accounts.find(a=>a.id===accountId);title=account?.name??'Account unavailable';status=account?200:404;body=scopedAccountsPage(state,accountId)
 }else{status=403;title='Access unavailable';body=section(title,'<p>This page is not available to your assigned profile.</p><p><a href="/app">Open accounts in your scope</a></p>')}
 let playbookCopy=false
 if(selected&&(['GET','HEAD'].includes(request.method)||fields?.action===contactAnswered))body=contactRequestsPanel(await readContactRequests(api,request,accountId),path,fields,true)+body
 if(selected&&['all','team','own'].includes(state.roleAccess.permissions.edit)&&(['GET','HEAD'].includes(request.method)||fields?.action==='link-issue'||fields?.action==='release-issue')){
  try{
   const issues=await apiCall<LinkedIssue[]>(api,request,'/api/buoy/accounts/'+encodeURIComponent(accountId)+'/issues')
   body+=linkedIssuesPanel(path,issues,fields,selected.canEdit,undefined,true)
  }catch(caught){if(!(caught instanceof ApiError)||caught.status!==403)throw caught}
 }
 if(selected?.canEdit&&selected.commercialAccess==='full'){
  try{
   const risks=await apiCall<Awaited<ReturnType<typeof riskChecklist>>>(api,request,'/api/buoy/accounts/'+encodeURIComponent(accountId)+'/risks')
   body+=riskPanel(selected,risks,fields,path)
  }catch(caught){if(!(caught instanceof ApiError)||caught.status!==403)throw caught}
 }
 if(selected&&['GET','HEAD'].includes(request.method)){
  const departureId=url.searchParams.get('departure')
  if(departureId){
   try{
    const record=await apiCall<Awaited<ReturnType<typeof departureEvidence>>>(api,request,'/api/buoy/accounts/'+pathId(accountId)+'/champion-departures/'+pathId(departureId))
    body+=section('Champion departure confirmed','<p>Recorded '+date(record.recordedAt)+'</p>'+(record.evidence?'<p>Evidence: '+escape(record.evidence)+'</p>':''),'champion-departure-'+record.id)
   }catch(caught){
    status=caught instanceof ApiError?caught.status:503
    body+=section('Departure evidence unavailable','<p>This confirmation is unavailable in your current account scope.</p>')
   }
  }
  try{const plans=await apiCall<PlansPage>(api,request,'/api/buoy/accounts/'+encodeURIComponent(accountId)+'/plans');body+=plansPanel(plans,state as unknown as State,accountId,[])}catch(caught){if(!(caught instanceof ApiError)||caught.status!==403)throw caught}
  if(canReviewDrafts){
   try{const drafts=await readDrafts();body+=playbookDraftsPanel(drafts,accountId);playbookCopy=drafts.drafts.some(draft=>draft.content!==null)}catch(caught){if(!(caught instanceof ApiError)||caught.status!==403)throw caught}
  }
 }
 if(selected&&(['GET','HEAD'].includes(request.method)||customRecordPost)){
  try{
   const records=await apiCall<AccountCustomObjects>(api,request,'/api/buoy/accounts/'+encodeURIComponent(accountId)+'/custom-objects')
   body+=customObjectPanel(accountId,records,false,fields)
  }catch(caught){
   status=caught instanceof ApiError?caught.status:503
   body+=section('Custom objects unavailable','<p>Reload the account to read its custom objects.</p>')
  }
 }
 if(selected&&(['GET','HEAD'].includes(request.method)||meetingAction)){
  const meetingId=url.searchParams.get('meeting'),base='/api/buoy/accounts/'+encodeURIComponent(accountId)
  try{
   const meetings=await apiCall<MeetingPage>(api,request,base+'/meetings'+(meetingId?'?meeting='+encodeURIComponent(meetingId):''))
   const query=new URLSearchParams({kind:'meeting'}),cursor=url.searchParams.get('activityCursor')
   if(cursor)query.set('cursor',cursor)
   const activity=await apiCall<Awaited<ReturnType<typeof accountActivity>>>(api,request,base+'/activity?'+query)
   body+=scopedMeetingPanels(meetings,activity,selected,fields)
  }catch(caught){
   if(!(caught instanceof ApiError))throw caught
   if(meetingId||caught.status!==403){status=caught.status;body+=section('Meeting unavailable','<p>'+escape(caught.message)+'</p>','meeting-brief')}
  }
 }
 const saved=url.searchParams.get('saved')
 const issueSuccess=url.searchParams.get('success')
 const success=path==='/app/approvals'&&url.searchParams.get('recorded')==='1'?'Renewal outcome recorded.':
  selected&&saved?.startsWith(path+'|custom-object-save-')?'Custom object record saved.':
  selected&&(issueSuccess==='Issue linked.'||issueSuccess==='Release recorded.'||issueSuccess===contactAnsweredMessage)?issueSuccess:
  selected&&status===200&&(issueSuccess==='Meeting scheduled.'||issueSuccess==='Meeting logged.')?issueSuccess:undefined
 const response=await shell({title,body,state,style:selected?linkedIssuesStyle:undefined,current:['/app/reports','/app/search','/app/workspace','/app/revenue','/app/approvals','/app/forecast'].includes(path)?path:'/app',status,error,success,playbookCopy,backToAccounts:path.startsWith('/app/accounts/')})
 return request.method==='HEAD'?new Response(null,{status:response.status,headers:response.headers}):response
}
