import type {accountMeetings,HomeMeeting,Meeting} from '../meetings'
import type {accountActivity} from '../activity'
import type {ProjectedAccount} from '../roles'
import {button,date,disclosure,escape,field,form,hidden,pathId,pill,section,textarea} from './html'
import type {Account,Fields,State} from './types'

export type MeetingPage = Awaited<ReturnType<typeof accountMeetings>>
const accountPath = (accountId:string)=>'/app/accounts/'+pathId(accountId)
const meetingUrl = (meeting:Pick<Meeting,'accountId'|'id'>)=>accountPath(meeting.accountId)+'?meeting='+pathId(meeting.id)+'#meeting-brief'
const timeLabel = (startsAt:string,timeZone='UTC')=>new Intl.DateTimeFormat('en-US',{
 timeZone,hour:'numeric',minute:'2-digit',timeZoneName:'short',
}).format(new Date(startsAt))

export function todayMeetings(meetings:HomeMeeting[],timeZone:string){
 const records=meetings.length?'<ul class="journal">'+meetings.map(meeting=>
  '<li class="record"><h4>'+escape(meeting.title)+'</h4><p>'+escape(meeting.accountName)+' · '+escape(meeting.contactName)
  +' · '+escape(timeLabel(meeting.startsAt,timeZone))+(meeting.status==='logged'?' · Logged':'')
  +'</p><a href="'+meetingUrl(meeting)+'">'+(meeting.status==='logged'?'Open meeting record':'Open prep brief')
  +'<span class="sr-only"> for '+escape(meeting.title)+'</span></a></li>').join('')+'</ul>'
  :'<p>No native customer meetings scheduled or logged for today in this book.</p>'
 return records+'<p>Calendar sync is unavailable.</p>'
}

type BriefAccount=Pick<Account,'id'|'renewalDate'>&{health:{status:string};renewalEvidence:string|null}
type BriefTask=Pick<State['tasks'][number],'title'|'dueDate'>
const openTasks=(tasks:BriefTask[])=>tasks.length?'<ul>'+tasks.map(task=>'<li>'+escape(task.title)+' · '+date(task.dueDate)+'</li>').join('')+'</ul>'
 :'<p>No open tasks recorded for this account.</p>'
const renewalEvidence=(account:Pick<BriefAccount,'renewalDate'|'renewalEvidence'>)=>'<p>'+date(account.renewalDate)
 +(account.renewalEvidence?' · '+escape(account.renewalEvidence):'')+'</p>'

export function meetingsPanel(data:MeetingPage,account:BriefAccount,tasks:BriefTask[],fields?:Fields){
 const path=accountPath(account.id),draft=fields?.action==='meeting-create'?fields:undefined
 const list=data.records.length?'<ul class="journal">'+data.records.map(meeting=>
  '<li class="record"><h3><a href="'+meetingUrl(meeting)+'">'+escape(meeting.title)+'</a></h3><p>'
  +escape(meeting.contactName)+' · '+date(meeting.startsAt.slice(0,10))+' · '+escape(timeLabel(meeting.startsAt))
  +(meeting.status==='logged'?' · Logged':' · Scheduled')+'</p></li>').join('')+'</ul>'
  :'<p>No customer meetings recorded for this account.</p>'
 let body=section('Customer meetings',list,'customer-meetings')
 if(data.canManage){
  if(data.contacts.length){
   const contact='<label>Customer contact<select name="contactId" required><option value="">Choose a contact</option>'
    +data.contacts.map(person=>'<option value="'+pathId(person.id)+'"'+(draft?.contactId===person.id?' selected':'')+'>'+escape(person.name)+'</option>').join('')+'</select></label>'
   const mode='<label>Meeting action<select name="status"><option value="scheduled">Schedule a meeting</option><option value="logged"'+(draft?.status==='logged'?' selected':'')+'>Log a past meeting</option></select></label>'
   body+=disclosure('Schedule or log a meeting','Record a customer meeting in Buoy.',form('meeting-create',path,
    hidden('action','meeting-create')+hidden('operationKey',draft?.operationKey??crypto.randomUUID())+mode
    +field('title','Meeting title',draft?.title,'text',true,'maxlength="160"')+contact
    +field('startsAt','Meeting start (UTC)',draft?.startsAt,'datetime-local')
    +textarea('notes','Meeting notes (optional)',draft?.notes,false,'maxlength="2000"')+button('Save meeting')),
    'meeting-create-panel',!!draft)
  }else body+=section('Schedule or log a meeting','<p><a href="/app/customer-people">Link a customer contact to this account</a> to record a meeting.</p>')
 }
 const meeting=data.selected
 if(!meeting)return body

 const source=data.brief?path+'?meeting='+pathId(meeting.id):path
 const logDraft=fields?.action==='meeting-log'?fields:undefined
 const log=data.canManage&&meeting.status==='scheduled'&&meeting.startsAt<=new Date().toISOString()
  ?'<div id="meeting-log">'+form('meeting-log-'+meeting.id,meetingUrl(meeting),hidden('action','meeting-log')+hidden('meetingId',meeting.id)
    +textarea('notes','Meeting notes (optional)',logDraft?.notes??meeting.notes,false,'maxlength="2000"')+button('Log meeting'))+'</div>':''
 return body+section(meeting.status==='scheduled'?'Meeting prep brief':'Logged meeting',
  '<h3>'+escape(meeting.title)+'</h3><p>'+escape(meeting.contactName)+' · '+date(meeting.startsAt.slice(0,10))
  +' · '+escape(timeLabel(meeting.startsAt))+'</p>'+(meeting.notes?'<p>'+escape(meeting.notes)+'</p>':'')
  +'<h3><a href="'+path+(data.brief?'#scoped-account':'#health')+'">Current health</a></h3><p>'+pill(account.health.status)+'</p>'
  +'<h3><a href="'+source+'#tasks">Open tasks</a></h3>'+openTasks(tasks)
  +'<h3><a href="'+source+'#evidence">Renewal evidence</a></h3>'+renewalEvidence(account)+log,'meeting-brief')
}

export function scopedMeetingPanels(data:MeetingPage,activity:Awaited<ReturnType<typeof accountActivity>>,account:ProjectedAccount,fields?:Fields){
 const renewal=data.brief?.renewal??{renewalDate:account.renewalDate,renewalEvidence:null},tasks=data.brief?.tasks??[]
 return meetingsPanel(data,{...account,...renewal},tasks,fields)
  +(data.brief?section('Open account tasks',openTasks(tasks),'tasks')+section('Current renewal evidence',renewalEvidence(renewal),'evidence'):'')
  +section('Current record activity',activity.records.length?'<ol class="journal">'+activity.records.map(record=>
   '<li class="record"><h3><a href="'+escape(record.href)+'">'+escape(record.title)+'</a></h3><p>'+date(record.occurredAt.slice(0,10))+'</p></li>').join('')+'</ol>'
   +(activity.nextCursor?'<p><a href="'+accountPath(account.id)+'?activityCursor='+encodeURIComponent(activity.nextCursor)+'#record-activity">Earlier meetings</a></p>':'')
   :'<p>No logged customer meetings.</p>','record-activity')
}
