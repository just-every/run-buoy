import {apiCall, ApiError} from './actions'
import {button, date, escape, form, hidden, pathId, section} from './html'
import {shell} from './shell'
import type {Api} from './types'

export interface PortalProjects {
 projects: {id:string; name:string; targetOn:string}[]
}

interface PortalProject {
 name: string
 targetOn: string
 revision: string
 tasks: {id:string; title:string; dueOn:string; completedAt:string|null; blocked:boolean; overdue:boolean}[]
}

export function portalProjects(data: PortalProjects) {
 const list = data.projects.map(project => '<li><a href="/portal/onboarding/'+pathId(project.id)+'">'+escape(project.name)+
  '</a> · Target go-live '+date(project.targetOn)+'</li>').join('')
 return section('Your onboarding projects',list ? '<ul>'+list+'</ul>' : '<p>No onboarding tasks are shared with you.</p>')
}

export async function portalOnboardingPage(request: Request, api: Api, grantId: string) {
 const url = new URL(request.url), path = url.pathname
 const endpoint = '/api/buoy/portal/onboarding/'+pathId(grantId)
 const back = '<p><a href="/portal">Your customer portal</a></p>'
 try {
  let error: string|undefined, status = 200
  if (request.method === 'POST') {
   try {
    if (request.headers.get('origin') !== url.origin) throw new ApiError('Submit the task from your customer portal.',403)
    if (Number(request.headers.get('content-length') ?? 0) > 16000) throw new ApiError('The task form is too large.',413)
    const data = await request.formData()
    await apiCall(api,request,endpoint+'/complete','POST',{revision:data.get('revision'),taskId:data.get('taskId')})
    return new Response(null,{status:303,headers:{location:path,'cache-control':'no-store'}})
   } catch (caught) {
    error = caught instanceof Error ? caught.message : 'Unable to complete this task.'
    status = caught instanceof ApiError ? caught.status : 400
   }
  }
  const project = await apiCall<PortalProject>(api,request,endpoint)
  const tasks = project.tasks.map(task => {
   const completion = task.completedAt ? '<p>Completed '+date(task.completedAt)+'</p>'
    : task.blocked ? '<p>Waiting for a prerequisite</p>'
    : form('onboarding-complete-'+task.id,path,hidden('revision',project.revision)+hidden('taskId',task.id)+button('Complete onboarding task'))
   return '<li class="record"><h3>'+escape(task.title)+'</h3><p>Due '+date(task.dueOn)+(task.overdue ? ' · Overdue' : '')+'</p>'+completion+'</li>'
  }).join('')
  return shell({title:project.name,portal:true,state:null,current:path,error,status,
   body:back+'<p>Target go-live '+date(project.targetOn)+'</p>'+section('Your onboarding tasks','<ul class="records">'+tasks+'</ul>')})
 } catch (error) {
  if (error instanceof ApiError && error.status === 401) return new Response(null,{status:303,headers:{location:'/signin?returnTo='+encodeURIComponent(path),'cache-control':'no-store'}})
  return shell({title:'Onboarding tasks unavailable',portal:true,state:null,current:path,status:error instanceof ApiError ? error.status : 503,
   body:section('Access unavailable','<p>Ask your account owner to review your onboarding access.</p>'+back)})
 }
}
