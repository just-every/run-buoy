import type {Meeting,accountMeetings} from '../meetings'
import {button,date,escape,field,form,healthLabel,hidden,pathId,personSelect,section,valueOf} from './html'
import type {Fields,State} from './types'

const accountPath=(id:string)=>'/app/accounts/'+pathId(id)
const meetingPath=(meeting:Meeting)=>accountPath(meeting.accountId)+'?meeting='+pathId(meeting.id)+'#meeting-brief'

function meetingTime(meeting:Meeting,timeZone:string) {
 const local=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone}).format(new Date(meeting.startsAt))
 return '<time datetime="'+escape(meeting.startsAt)+'">'+escape(local)+'</time> · '+escape(timeZone)
}

function prepSources(meeting:Meeting,state:State) {
 const account=state.accounts.find(item=>item.id===meeting.accountId)
 if(!account)return '<p>Account evidence is unavailable.</p>'
 const base=accountPath(account.id),open=state.tasks.filter(task=>task.accountId===account.id&&!task.completedAt).length
 return '<ul><li><a href="'+base+'#health">Current health</a> · '+escape(healthLabel(account.health.status))
  +'</li><li><a href="'+base+'#tasks">Open tasks</a> · '+open
  +'</li><li><a href="'+base+'#evidence">Renewal evidence</a> · '+date(account.renewalDate)+'</li></ul>'
}

export function meetingHome(data:{records:Meeting[];timeZone:string},state:State) {
 if(!data.records.length)return '<p>No customer meetings scheduled today.</p>'
 return '<ul class="journal">'+data.records.map(meeting=>'<li class="record"><h4>'+escape(meeting.title)+'</h4>'
  +'<p>'+escape(meeting.accountName)+' · '+escape(meeting.contactName)+' · '+meetingTime(meeting,data.timeZone)+'</p>'
  +'<details><summary>Open prep brief<span class="sr-only"> for '+escape(meeting.title)+'</span></summary>'
  +prepSources(meeting,state)+'<p><a href="'+meetingPath(meeting)+'">Open meeting record</a></p></details></li>').join('')+'</ul>'
}

export function meetingsPanel(data:Awaited<ReturnType<typeof accountMeetings>>,state:State,accountId:string,selected:string|null,fields?:Fields) {
 const base=accountPath(accountId),meeting=data.records.find(row=>row.id===selected)
 if(meeting){
  const log=data.canWrite&&!meeting.loggedAt&&meeting.startsAt<=new Date().toISOString()
   ?form('meeting-log',base,hidden('action','meeting-log')+hidden('meetingId',meeting.id)+button('Mark meeting as logged')):''
  return section('Meeting brief','<h3>'+escape(meeting.title)+'</h3><p>'+escape(meeting.contactName)+' · '+meetingTime(meeting,data.timeZone)
   +'</p><p>'+(meeting.loggedAt?'Logged':'Scheduled')+'</p>'+prepSources(meeting,state)+log
   +'<p><a href="'+base+'#customer-meetings">All customer meetings</a></p>','meeting-brief')
 }
 const draft=fields?.action==='meeting-create'?fields:undefined
 const create=data.canWrite?(data.contacts.length?form('meeting-create',base,hidden('action','meeting-create')
  +hidden('operationKey',valueOf(draft,'operationKey',crypto.randomUUID()))
  +field('title','Meeting title',valueOf(draft,'title'),'text',true,'maxlength="160"')
  +personSelect('contactId','Account contact',data.contacts.map(contact=>({id:contact.id,displayName:contact.name})),valueOf(draft,'contactId'),'Choose a contact')
  +field('startsAt','Meeting start (UTC)',valueOf(draft,'startsAt'),'datetime-local')
  +'<label>Meeting status<select name="status"><option value="scheduled">Scheduled</option><option value="logged"'
  +(draft?.status==='logged'?' selected':'')+'>Already held</option></select></label>'+button('Save customer meeting'))
  :'<p><a href="/app/customer-people">Add a contact to this account</a> to schedule or log a customer meeting.</p>'):''
 const list=data.records.length?'<ul class="journal">'+data.records.map(row=>'<li class="record"><h3><a href="'+meetingPath(row)+'">'+escape(row.title)
  +'</a></h3><p>'+escape(row.contactName)+' · '+meetingTime(row,data.timeZone)+' · '+(row.loggedAt?'Logged':'Scheduled')+'</p></li>').join('')+'</ul>'
  :'<p>No customer meetings recorded for this account.</p>'
 return section('Customer meetings',create+list,'customer-meetings')
}
