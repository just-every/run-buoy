import {plansPanel,type PlansPage} from './plans'
import type {State} from './types'
import {retainedReviewsPage} from './scoped-plan-reviews'
import {reportsPage,type ReportsPage,type ReportResult} from './reports'
import {forecastPage,type ForecastPage} from './forecast'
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
import {escape,section} from './html'
import type {Fields} from './types'
import {scopedAccountsPage} from './roles'
import {searchPage,type SearchPage} from './search'
import {shell} from './shell'
import type {Api} from './types'

export async function scopedPage(request:Request,api:Api,state:ProjectedState){
 const url=new URL(request.url),path=url.pathname
 let title='Accounts',status=200,body:string,error:string|undefined,fields:Fields|undefined
 let accountId='';try{if(/^\/app\/accounts\/[^/]+$/.test(path))accountId=decodeURIComponent(path.slice('/app/accounts/'.length))}catch{}
 const selected=state.accounts.find(a=>a.id===accountId)
 if(path==='/app/reviews')return retainedReviewsPage(request,api,state)
 const accountForm=request.method==='POST'&&selected?await request.clone().formData():null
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
 if(action==='plan-save'&&selected){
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
 if(request.method==='POST'&&selected?.canEdit&&!meetingAction){
  try{
   if(request.headers.get('origin')!==url.origin)throw new ApiError('Submit this form from this installation.',403)
   fields=Object.fromEntries([...await request.formData()].map(([key,value])=>[key,typeof value==='string'?value:'']))
   if(fields.action!=='scoped-account-edit')throw new ApiError('This action is unavailable.',403)
   await apiCall(api,request,'/api/buoy/accounts/'+encodeURIComponent(accountId),'PATCH',{revision:fields.revision,name:fields.name,renewalDate:fields.renewalDate,noticeDays:fields.noticeDays?Number(fields.noticeDays):null,renewalEvidence:fields.renewalEvidence})
   return new Response(null,{status:303,headers:{location:path+'?saved='+encodeURIComponent(path+'|scoped-account-edit')+'#scoped-account','cache-control':'no-store'}})
  }catch(caught){status=caught instanceof ApiError?caught.status:503;error=caught instanceof Error?caught.message:'The account could not be changed.'}
 }
 if(path==='/app/reports'){title='Reports and dashboards';try{const data=await apiCall<ReportsPage>(api,request,'/api/buoy/reports'),selected=data.dashboards.find(d=>d.id===url.searchParams.get('dashboard')),ids=selected?selected.reportIds:url.searchParams.get('report')?[url.searchParams.get('report')!]:[];const results:ReportResult[]=[];for(const id of ids)results.push(await apiCall<ReportResult>(api,request,'/api/buoy/reports/'+encodeURIComponent(id)));body=reportsPage(data,results,fields)}catch(caught){status=caught instanceof ApiError?caught.status:503;body=section('Reports unavailable','<p>Your current profile cannot read this report selection.</p>')}}else if(path==='/app/forecast'){title='Renewal forecast';const query=fields?.returnQuery?new URLSearchParams(fields.returnQuery):url.searchParams;try{body=forecastPage(query,await apiCall<ForecastPage>(api,request,'/api/buoy/renewals/forecast?'+query),fields)}catch(caught){status=caught instanceof ApiError?caught.status:503;body=section('Forecast unavailable','<p>Your current profile cannot read this selection.</p>')}}else if(path==='/app/approvals'&&(['GET','HEAD'].includes(request.method)||fields?.action==='scoped-renewal-approve')){
  title='Renewal reviews'
  try{body=scopedRenewalApprovalPage(await apiCall<ScopedRenewalApprovals>(api,request,'/api/buoy/renewals/approvals'),fields)}
  catch(caught){status=caught instanceof ApiError?caught.status:503;body=section('Review unavailable','<p>Your current profile cannot review renewal decisions.</p>')}
 }else if(request.method==='POST'&&selected&&(selected.canEdit||meetingAction)){title=selected.name;body=scopedAccountsPage(state,accountId,fields)}else if(!['GET','HEAD'].includes(request.method)){
  status=403;body=section('Action unavailable','<p>This action is not available to your assigned profile.</p>')
 }else if(path==='/app/revenue'){
  title='Retention'
  try{body=scopedReportsPage(url.searchParams,await apiCall<ScopedRetentionReport>(api,request,'/api/buoy/revenue/retention?'+url.searchParams))}
  catch(caught){status=caught instanceof ApiError?caught.status:503;body=scopedReportsPage(url.searchParams,undefined,caught instanceof Error?caught.message:'The report is unavailable.')}
 }else if(path==='/app/workspace'){
  title='Your workspace'
  try{body=scopedWorkspacePage(await apiCall<ScopedWorkspaceHome>(api,request,'/api/buoy/workspace/home'+(url.searchParams.has('person')?'?person='+encodeURIComponent(url.searchParams.get('person')!):'')))}
  catch(error){status=error instanceof ApiError?error.status:503;body=section('Workspace unavailable','<p>Your current profile cannot open this home.</p><p><a href="/app/workspace">Open your own workspace</a></p>')}
 }else if(path==='/app/search'){
  title='Search'
  try{body=searchPage(url.searchParams,url.searchParams.has('q')?await apiCall<SearchPage>(api,request,'/api/buoy/search?'+url.searchParams):undefined,undefined,true)}
  catch(error){status=error instanceof ApiError?error.status:503;body=searchPage(url.searchParams,undefined,error instanceof Error?error.message:'Search is unavailable. Try again.',true)}
 }else if(path==='/app')body=scopedAccountsPage(state)
 else if(/^\/app\/accounts\/[^/]+$/.test(path)){
  const account=state.accounts.find(a=>a.id===accountId);title=account?.name??'Account unavailable';status=account?200:404;body=scopedAccountsPage(state,accountId)
 }else{status=403;title='Access unavailable';body=section(title,'<p>This page is not available to your assigned profile.</p><p><a href="/app">Open accounts in your scope</a></p>')}
 if(selected&&['GET','HEAD'].includes(request.method)){
  try{const plans=await apiCall<PlansPage>(api,request,'/api/buoy/accounts/'+encodeURIComponent(accountId)+'/plans');body+=plansPanel(plans,state as unknown as State,accountId,[])}catch(caught){if(!(caught instanceof ApiError)||caught.status!==403)throw caught}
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
 const notice=url.searchParams.get('success')
 const success=selected&&status===200&&(notice==='Meeting scheduled.'||notice==='Meeting logged.')?notice:
  path==='/app/approvals'&&url.searchParams.get('recorded')==='1'?'Renewal outcome recorded.':undefined
 const response=await shell({title,body,state,current:['/app/reports','/app/search','/app/workspace','/app/revenue','/app/approvals','/app/forecast'].includes(path)?path:'/app',status,error,success,backToAccounts:path.startsWith('/app/accounts/')})
 return request.method==='HEAD'?new Response(null,{status:response.status,headers:response.headers}):response
}
