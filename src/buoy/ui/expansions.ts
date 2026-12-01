import type { ExpansionState } from '../expansions'
import { button, date, disclosure, escape, field, form, hidden, money, section, valueOf } from './html'
import type { Fields } from './types'

const path = '/app/expansions'
const labels = {identified: 'Identified', qualified: 'Qualified', proposal: 'Proposal', won: 'Won', lost: 'Lost'}
export const expansionLink = (id: string) => path + '?opportunity=' + encodeURIComponent(id) + '#expansion-record'

export function expansionsPage(data: ExpansionState, restricted: boolean, fields?: Fields, selectedId?: string) {
 const selected = selectedId ? data.records.find(record => record.id === selectedId) : data.records[0]
 let body = section('Seat expansion opportunities',
  (restricted ? '<p><a href="/app/notifications">Open your seat expansion alerts</a></p>' :
   '<p><a href="/app/renewals">Renewal pipeline</a> · <a href="/app/adoption#adoption-consumers">Configure seat-utilization alerts</a></p>')
  + (data.records.length ? '<ul class="journal">' + data.records.map(record =>
   `<li class="record"><h3><a href="${expansionLink(record.id)}">${escape(record.accountName)} seat expansion</a></h3>
   <p>${labels[record.stage]} · ${record.expectedArrMinor === null ? 'ARR unestimated' : money(record.expectedArrMinor, record.currency) + ' ' + escape(record.currency) + ' expected ARR'}</p>
   <p>CS-sourced · Owner ${escape(record.ownerName ?? 'Unassigned')}</p></li>`).join('') + '</ul>'
   : '<p>No seat expansion opportunities. A matching account seat-utilization alert opens one for the account owner.</p>'),
  'expansion-list')
 if (!selected) return selectedId ? body + section('Opportunity unavailable', '<p>This expansion opportunity could not be found.</p>') : body

 const mine = fields?.action === 'expansion-edit' && fields.expansionId === selected.id ? fields : undefined
 const edit = form('expansion-edit-' + selected.id, path + '?opportunity=' + encodeURIComponent(selected.id),
  hidden('action', 'expansion-edit') + hidden('expansionId', selected.id) + hidden('revision', valueOf(mine, 'revision', selected.revision))
  + (selected.canEditStage ? '<label>Stage<select name="stage" required>' + data.stages.map(stage =>
   `<option value="${stage}"${valueOf(mine, 'stage', selected.stage) === stage ? ' selected' : ''}>${labels[stage]}</option>`).join('') + '</select></label>' : '')
  + (selected.canEditArr
   ? field('expectedArrMinor', 'Expected ARR (' + selected.currency + ' minor units)', valueOf(mine, 'expectedArrMinor', selected.expectedArrMinor), 'number', false, 'min="0" step="1"')
     + '<p>Leave the amount blank until estimated.</p>'
   : '') + button('Save opportunity'))
 body += section(selected.accountName + ' seat expansion',
  '<p><a href="/app/accounts/' + encodeURIComponent(selected.accountId) + '">Open account</a> · <a href="#expansion-signal">Read signal evidence</a></p>'
  + (selected.canEditStage || selected.canEditArr ? disclosure('Edit opportunity', 'Update the pipeline', edit, 'expansion-edit-panel', !!mine) : ''),
  'expansion-record')
 body += section('Seat-utilization signal evidence',
  '<h3>' + escape(selected.signalName) + '</h3><p>Alert opened ' + date(selected.createdAt) + ' UTC.</p>'
  + selected.signalEvidence.split('\n').map(line => '<p>' + escape(line) + '</p>').join('')
  + (selected.originalNotice ? '<p><a href="/app/notifications#notice-' + encodeURIComponent(selected.noticeId) + '">Open original notification</a></p>' : ''),
  'expansion-signal')
 return body
}

export function scopedExpansionInbox(data: ExpansionState) {
 const alerts = data.records.filter(record => record.originalNotice)
 return section('Your seat expansion alerts', alerts.length ? '<ul class="journal">' + alerts.map(record =>
  `<li class="record" id="notice-${escape(record.noticeId)}"><h3>${escape(record.signalName)}</h3>
  <p>${escape(record.accountName)} · ${date(record.createdAt)}</p>
  <p><a href="${expansionLink(record.id)}">Open seat expansion opportunity</a></p></li>`).join('') + '</ul>'
  : '<p>No seat expansion alerts in your current scope.</p>')
}
