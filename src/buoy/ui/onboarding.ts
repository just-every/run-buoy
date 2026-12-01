import type {OnboardingState} from '../onboarding'
import {button, date, escape, field, form, hidden, pathId, section} from './html'
import type {Fields} from './types'

export const onboardingMessages = {
 start:'Onboarding project started.',
 reschedule:'Onboarding dates updated.',
 complete:'Internal onboarding task completed.',
 share:'Onboarding tasks shared with the customer.',
 revoke:'Customer onboarding access revoked.',
 'assign-customer':'Customer task owner assigned.',
 'assign-staff':'Internal task owner assigned.',
 invite:'Customer invitation requested.',
}

function select(name: string, label: string, options: {id:string;name:string}[], value = '') {
 return '<label>'+escape(label)+'<select name="'+escape(name)+'" required><option value="">Choose '+escape(label.toLowerCase())+'</option>'+
  options.map(option => '<option value="'+escape(option.id)+'"'+(option.id === value ? ' selected' : '')+'>'+escape(option.name)+'</option>').join('')+'</select></label>'
}

export function onboardingPanel(data: OnboardingState, accountId: string, isOwner: boolean, fields?: Fields) {
 const path = '/app/accounts/'+pathId(accountId)+'#onboarding'
 const contactSelect = (value?: string) => select('customerOwnerId', 'Customer task owner', data.contacts, value)
 const startValues = fields?.action === 'onboarding-start' ? fields : undefined
 const start = data.contacts.length ? form('onboarding-start', path,
  hidden('action','onboarding-start')+hidden('operationKey', startValues?.operationKey || crypto.randomUUID())+
  select('templateId','Template',data.templates,startValues?.templateId)+
  field('name','Project name shown to the customer',startValues?.name ?? '','text',true,'maxlength="120"')+
  field('targetOn','Target go-live',startValues?.targetOn ?? '','date')+
  select('staffOwnerId','Internal task owner',data.staff,startValues?.staffOwnerId)+contactSelect(startValues?.customerOwnerId)+
  button('Start onboarding project'))
  : '<p><a href="/app/customer-people">Add a contact to this account</a> to start an onboarding project.</p>'

 const projects = data.projects.map(project => {
  const base = hidden('projectId',project.id)+hidden('revision',project.revision)
  const action = (name: string) => base+hidden('action','onboarding-'+name)
  const staff = data.staff.find(person => person.id === project.staffOwnerId)?.name ?? 'Former staff owner'
  const contact = data.contacts.find(person => person.id === project.customerOwnerId)?.name ?? 'Unassigned'
  const state = project.status === 'complete' ? 'Complete' : project.status === 'at-risk' ? 'Go-live at risk' : 'On track'
  const reasons = [
   ...project.overdueCustomerTasks.map(title => 'Overdue customer task: '+title),
   ...(project.missedTarget ? ['The go-live target has passed with open tasks.'] : []),
   ...(project.beyondTarget ? ['An open task is scheduled after the go-live target.'] : []),
  ]
  const tasks = project.tasks.map(task => {
   const taskForm = hidden('taskId',task.id)
   const formId = project.id+'-'+task.id
   const values = fields?.projectId === project.id && fields.taskId === task.id ? fields : undefined
   const scheduleForm = task.completedAt ? '' : form('onboarding-reschedule-'+formId, path,
    action('reschedule')+taskForm+field('dueOn','New due date for '+task.title,values?.dueOn ?? task.dueOn,'date')+button('Change due date'))
   const completeForm = task.side === 'internal' && !task.completedAt && !task.blocked
    ? form('onboarding-complete-'+formId,path,action('complete')+taskForm+button('Complete internal task')) : ''
   const dependencies = task.dependsOn.map(key => project.tasks.find(item => item.id === key)!.title)
   return '<li class="record"><h4>'+escape(task.title)+'</h4><p>'+escape(task.phase)+' · '+escape(task.side === 'internal' ? 'Internal · '+staff : 'Customer · '+contact)+' · Due '+date(task.dueOn)+'</p>'+
    '<p>'+(task.completedAt ? 'Completed '+date(task.completedAt) : task.blocked ? 'Waiting on prerequisites' : 'Open')+
    (task.overdue ? ' · Overdue' : '')+'</p>'+
    (dependencies.length ? '<p>Depends on '+escape(dependencies.join(', '))+'</p>' : '')+scheduleForm+completeForm+'</li>'
  }).join('')
  const staffOpen = project.tasks.some(task => task.side === 'internal' && !task.completedAt)
  const customerOpen = project.tasks.some(task => task.side === 'customer' && !task.completedAt)
  const staffChoices = data.staff.filter(person => person.id !== project.staffOwnerId)
  const contactChoices = data.contacts.filter(person => person.id !== project.customerOwnerId)
  const staffAssignment = staffOpen && staffChoices.length
   ? form('onboarding-staff-'+project.id,path,action('assign-staff')+
    select('staffOwnerId','New internal task owner',staffChoices)+button('Change internal task owner')) : ''
  const customerAssignment = customerOpen && contactChoices.length
   ? form('onboarding-assign-'+project.id,path,action('assign-customer')+
    select('customerOwnerId','New customer task owner',contactChoices)+button('Assign customer task owner')) : ''
  const invitation = isOwner && project.customerOwnerId && customerOpen && !project.grant?.active
   ? '<details'+(fields?.action === 'onboarding-invite' && fields.projectId === project.id ? ' open' : '')+
     '><summary>Invite '+escape(contact)+' to the portal</summary>'+
     form('onboarding-invite-'+project.id,path,action('invite')+hidden('displayName',contact.slice(0,100))+
      field('email','Email for '+contact,fields?.action === 'onboarding-invite' && fields.projectId === project.id ? fields.email : '','email')+
      button('Email customer invitation'))+'</details>' : ''
  const share = isOwner && project.customerOwnerId && customerOpen && !project.grant?.active
   ? '<p>Share after '+escape(contact)+' accepts this invitation or already has a shared plan on this account.</p>'+
     form('onboarding-share-'+project.id,path,action('share')+
      field('email','Confirmed customer email',fields?.action === 'onboarding-share' && fields.projectId === project.id ? fields.email : '','email')+
      field('days','Access days',30,'number',true,'min="1" max="365"')+button('Share assigned customer tasks')) : ''
  const grant = project.grant
   ? '<p>Customer access for '+escape(project.grant.email)+' · '+(project.grant.active ? 'Active until '+date(new Date(project.grant.expiresAt).toISOString()) : 'Inactive')+'</p>'+
     form('onboarding-revoke-'+project.id,path,action('revoke')+hidden('grantId',project.grant.id)+button('Revoke onboarding access')) : ''
  return '<article class="record"><h3>'+escape(project.name)+'</h3><p>'+escape(project.templateName)+' · Target go-live '+date(project.targetOn)+'</p>'+
   '<p><strong>'+state+'</strong> · '+project.percentComplete+'% complete ('+project.completed+' of '+project.tasks.length+' tasks)</p>'+
   (reasons.length ? '<ul class="reasons">'+reasons.map(reason => '<li>'+escape(reason)+'</li>').join('')+'</ul>' : '')+
   '<ul class="records">'+tasks+'</ul>'+staffAssignment+customerAssignment+grant+invitation+share+'</article>'
 }).join('')

 return section('Onboarding projects',
  (projects || '<p>No onboarding projects for this account yet.</p>')+
  '<details'+(!projects || startValues ? ' open' : '')+'><summary>Start from a template</summary>'+start+'</details>', 'onboarding')
}
