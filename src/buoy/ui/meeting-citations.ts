import type {MeetingCitation} from '../reviews/citations'
import {button, date, disclosure, escape, field, form, hidden, textarea} from './html'
import type {Fields} from './types'

export function citationForm(accountId: string, reviewId: string, meetingId: string, fields?: Fields) {
 const draft = fields?.action === 'meeting-cite' && fields.meetingId === meetingId ? fields : undefined
 const content = hidden('action', 'meeting-cite') + hidden('accountId', accountId) + hidden('id', reviewId) +
  hidden('meetingId', meetingId) + hidden('operationKey', draft?.operationKey ?? crypto.randomUUID()) +
  field('source', 'Source name or reference', draft?.source, 'text', true, 'maxlength="300"') +
  textarea('excerpt', 'Paste meeting excerpt', draft?.excerpt, true, 'maxlength="20000"') +
  field('lineNumbers', 'Line numbers to cite, separated by commas (first line is 1)', draft?.lineNumbers) +
  field('title', 'Proposed task title', draft?.title, 'text', true, 'maxlength="500"') +
  field('dueDate', 'Task due date', draft?.dueDate, 'date') +
  '<label><input type="checkbox" name="consent" value="confirmed" required> I confirm consent to retain the selected lines for this follow-up.</label>' +
  button('Attach lines and propose follow-up')
 // The full paste and consent must never be restored from browser storage.
 const editor = form('cite-'+meetingId, '/app/reviews', content).replace('data-draft', 'data-meeting-citation')
 return disclosure('Attach a cited follow-up', 'Only the selected lines are saved.', editor, 'cite-panel-'+meetingId, Boolean(draft))
}

export function citedFollowup(c: MeetingCitation, accountId: string) {
 const timeline = '/app/accounts/'+encodeURIComponent(accountId)+'?activityEntry='+encodeURIComponent('meeting-citation:'+c.id)+'#record-activity'
 return '<li id="citation-'+escape(c.id)+'"><h4>'+escape(c.title)+'</h4><p>'+escape(c.source)+
  ' · Consent confirmed · Due '+date(c.dueDate)+'</p><ol aria-label="Cited lines">'+
  c.lines.map(line => '<li value="'+line.number+'"><span class="meeting-quote">'+escape(line.text)+'</span></li>').join('')+
  '</ol><a href="'+escape(timeline)+'">'+(c.taskId?'View approved follow-up':'Review follow-up on account timeline')+'</a></li>'
}

export function citationDecision(accountId: string, accountRevision: string, citationId: string, canApprove: boolean) {
 return form('decide-'+citationId, '/app/accounts/'+encodeURIComponent(accountId),
  hidden('action','meeting-follow-up') + hidden('citationId',citationId) + hidden('accountRevision',accountRevision) +
  (canApprove ? '<button type="submit" name="decision" value="approve">Approve follow-up</button> ' : '') +
  '<button type="submit" name="decision" value="discard">Discard follow-up</button>').replace(' data-draft','')
}
