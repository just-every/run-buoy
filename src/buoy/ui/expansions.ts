import type { ExpansionState } from '../expansions'
import { button, date, disclosure, escape, field, form, hidden, money, section, valueOf } from './html'
import { personName, type Fields, type State } from './types'

const path = '/app/expansions'
const labels = {identified: 'Identified', qualified: 'Qualified', proposal: 'Proposal', won: 'Won', lost: 'Lost'}
export const expansionLink = (id: string) => path + '?opportunity=' + encodeURIComponent(id) + '#expansion-record'

export function expansionsPage(data: ExpansionState, state: State, fields?: Fields, selectedId?: string) {
 const selected = selectedId ? data.records.find(record => record.id === selectedId) : data.records[0]
 let body = section('Seat expansion opportunities',
  '<p><a href="/app/renewals">Renewal pipeline</a> · <a href="/app/adoption#adoption-consumers">Configure seat-utilization alerts</a></p>'
  + (data.records.length ? '<ul class="journal">' + data.records.map(record =>
   `<li class="record"><h3><a href="${expansionLink(record.id)}">${escape(record.accountName)} seat expansion</a></h3>
   <p>${labels[record.stage]} · ${record.expectedArrMinor === null ? 'ARR unestimated' : money(record.expectedArrMinor, record.currency) + ' ' + escape(record.currency) + ' expected ARR'}</p>
   <p>CS-sourced · Owner ${escape(personName(state, record.ownerId))}</p></li>`).join('') + '</ul>'
   : '<p>No seat expansion opportunities. A matching account seat-utilization alert opens one for the account owner.</p>'),
  'expansion-list')
 if (!selected) return body

 const mine = fields?.action === 'expansion-edit' && fields.expansionId === selected.id ? fields : undefined
 const edit = form('expansion-edit-' + selected.id, path + '?opportunity=' + encodeURIComponent(selected.id),
  hidden('action', 'expansion-edit') + hidden('expansionId', selected.id) + hidden('revision', valueOf(mine, 'revision', selected.revision))
  + '<label>Stage<select name="stage" aria-label="Stage" required>' + data.stages.map(stage =>
   `<option value="${stage}"${valueOf(mine, 'stage', selected.stage) === stage ? ' selected' : ''}>${labels[stage]}</option>`).join('') + '</select></label>'
  + field('expectedArrMinor', 'Expected ARR (' + selected.currency + ' minor units)', valueOf(mine, 'expectedArrMinor', selected.expectedArrMinor), 'number', false, 'min="0" step="1"')
  + '<p>Leave the amount blank until estimated.</p>' + button('Save opportunity'))
 body += section(selected.accountName + ' seat expansion',
  '<p><a href="/app/accounts/' + encodeURIComponent(selected.accountId) + '">Open account</a> · <a href="#expansion-signal">Read signal evidence</a></p>'
  + disclosure('Edit opportunity', 'Stage and expected ARR', edit, 'expansion-edit-panel', !!mine),
  'expansion-record')
 body += section('Seat-utilization signal evidence',
  '<h3>' + escape(selected.signalName) + '</h3><p>Alert opened ' + date(selected.createdAt) + ' UTC.</p>'
  + selected.signalEvidence.split('\n').map(line => '<p>' + escape(line) + '</p>').join('')
  + (state.operator.id === selected.ownerId ? '<p><a href="/app/notifications#notice-' + encodeURIComponent(selected.noticeId) + '">Open original notification</a></p>' : ''),
  'expansion-signal')
 return body
}
