import type {portalState} from '../portal'
import {apiCall,ApiError} from './actions'
import {escape,section,form,hidden,textarea,button} from './html'
import {shell} from './shell'
import {portalOnboardingPage, portalProjects, type PortalProjects} from './portal-onboarding'
import type {Api} from './types'
type Portal=Awaited<ReturnType<typeof portalState>>
export async function portalPage(request:Request,api:Api){
 const url=new URL(request.url),match=url.pathname.match(/^\/portal\/([^/]+)$/),path=url.pathname
 const onboarding=path.match(/^\/portal\/onboarding\/([^/]+)$/)
 try{
  if(onboarding)return await portalOnboardingPage(request,api,decodeURIComponent(onboarding[1]))
  if(path==='/portal'){
   const [data,projects]=await Promise.all([
    apiCall<{plans:{id:string;name:string}[]}>(api,request,'/api/buoy/portal/home'),
    apiCall<PortalProjects>(api,request,'/api/buoy/portal/onboarding'),
   ])
   const plans=data.plans.length?'<ul>'+data.plans.map(p=>'<li><a href="/portal/'+escape(p.id)+'">'+escape(p.name)+'</a></li>').join('')+'</ul>':'<p>No current shared plans. Ask your account owner to review access.</p>'
   return shell({title:'Your customer portal',portal:true,current:'/portal',state:null,body:portalProjects(projects)+section('Current plans',plans)})
  }
  if(!match)throw new ApiError('This portal page is unavailable.',404)
  const grantId=decodeURIComponent(match[1]),endpoint='/api/buoy/portal/'+encodeURIComponent(grantId)
  let error:string|undefined,status=200,fields:Record<string,string>={}
  if(request.method==='POST')try{
   if(request.headers.get('origin')!==url.origin)throw new ApiError('Submit this form from your shared plan.',403)
   if(Number(request.headers.get('content-length')??0)>16000)throw new ApiError('Reduce the size of your comment.',413)
   for(const [k,v] of await request.formData()){if(typeof v!=='string')throw new ApiError('Only text is accepted.');fields[k]=v}
   await apiCall(api,request,endpoint+'/action','POST',fields)
   return new Response(null,{status:303,headers:{location:path,'cache-control':'no-store'}})
  }catch(e){error=e instanceof Error?e.message:'Unable to save.';status=e instanceof ApiError?e.status:400}
  const data=await apiCall<Portal>(api,request,endpoint),base=hidden('revision',data.revision)
  const objectives=data.objectives.map(o=>'<li class="record"><h3>'+escape(o.title)+'</h3><p>'+escape(o.status==='achieved'?(o.kind==='customer-statement'?'Confirmed by customer':'Achieved from data'):o.status==='awaiting-customer-confirmation'?'Awaiting your confirmation':o.status==='unavailable'?'Metric evidence unavailable':'In progress')+' · Due '+escape(o.dueOn)+'</p>'+(o.kind==='customer-statement'&&o.status!=='achieved'?form('confirm-'+o.id,path,base+hidden('action','confirm')+hidden('objectiveId',o.id)+textarea('statement','Your confirmation statement',fields.objectiveId===o.id?fields.statement:'')+button('Confirm outcome')):'')+'</li>').join('')
  const reminders=new Map(data.reminders.map(r=>[r.taskId,r]))
  const tasks=data.tasks.map(t=>'<li class="record"><h3>'+escape(t.title)+'</h3>'+(reminders.has(t.id)?'<p><strong>Overdue onboarding task</strong> · Due '+escape(reminders.get(t.id)!.dueDate)+'</p>':t.completedAt?'':'<p>Due '+escape(t.dueDate)+'</p>')+(t.completedAt?'<p>Completed by customer or staff</p>':form('task-'+t.id,path,base+hidden('action','complete-task')+hidden('taskId',t.id)+textarea('evidence','Completion evidence',fields.taskId===t.id?fields.evidence:'')+button('Complete customer task')))+'</li>').join('')
  const risks = data.risks.map(risk => {
   const progress = risk.closed ? '<p>Confirmed</p>' : risk.ready
    ? form('confirm-risk-'+risk.id,path,base+hidden('action','confirm-risk')+hidden('riskId',risk.id)
      +textarea('statement','Tell us what is working again',fields.riskId===risk.id?fields.statement:'')+button('Confirm feature recovery'))
    : '<p>Awaiting verified recovery and completed remedy work.</p>'
   return '<li class="record"><h3>'+escape(risk.eventName)+'</h3>'+progress+'</li>'
  }).join('')
  return shell({title:data.name,portal:true,state:null,current:path,error,status,body:'<p><a href="/portal">Your customer portal</a></p>'+section('Agreed objectives','<ul class="records">'+objectives+'</ul>')+section('Milestones','<ul>'+data.milestones.map(m=>'<li>'+escape(m.title)+'</li>').join('')+'</ul>')+(risks?section('Feature recovery','<ul class="records">'+risks+'</ul>'):'')+section('Your tasks','<ul class="records">'+tasks+'</ul>')+section('Plan comments','<ul>'+data.comments.map(c=>'<li class="record"><p>'+escape(c.body)+'</p><p>'+escape(c.recordedAt)+'</p></li>').join('')+'</ul>'+form('portal-comment',path,base+hidden('action','comment')+textarea('comment','Comment',fields.comment??'')+button('Post comment')))})
 }catch(error){
  if(error instanceof ApiError&&error.status===401)return new Response(null,{status:303,headers:{location:'/signin?returnTo='+encodeURIComponent(path),'cache-control':'no-store'}})
  return shell({title:'Shared plan unavailable',portal:true,state:null,current:path,status:error instanceof ApiError?error.status:503,body:section('Access unavailable','<p>This plan is unavailable or your access has stopped. Ask the account owner to review access.</p><p><a href="/portal">Your customer portal</a></p>')})
 }
}
