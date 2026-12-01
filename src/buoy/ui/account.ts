import {scorecardBreakdown} from './scorecards';
import {importedJourneys} from './imported-journeys';
import {importedHealth} from './imported-health';
import {majorAmount} from '../currencies';
import type {LinkedIssue} from '../issues';
import { accountForm } from './account-form';
import { actorName } from './band';
import { button, date, day, details, disclosure, escape, field, form, hidden, money, pathId, personSelect, pill, section, textarea, titleLine, valueOf } from './html';
import { runway } from './runway';
import { canManage, personName, type Account, type Fields, type State, type Task } from './types';
import type { View } from './work';

const capital = (value: string) => value[0].toUpperCase() + value.slice(1);
const select = (name: string, label: string, options: string[], chosen: string, prompt: string) => `<label>${escape(label)}<select name="${name}" required><option value="">${escape(prompt)}</option>${options.map(option => `<option value="${option}"${chosen === option ? ' selected' : ''}>${capital(option)}</option>`).join('')}</select></label>`;

export function accountPage(state: State, account: Account, values: Fields | undefined, open: string | null | undefined, today: string, issues: LinkedIssue[]): View {
  const base = `/app/accounts/${pathId(account.id)}`;
  const v = (name: string, fallback: unknown = '') => valueOf(values, name, fallback);
  const mine = (action: string) => values?.action === action;
  const billing = account.billing, support = account.support;
  const provenance = (kind: 'billing' | 'support') => {
    const item = account.health.evidence.find(entry => entry.kind === kind);
    return item && !item.missing ? `<dt>Source system</dt><dd>Manual snapshot</dd><dt>Freshness</dt><dd>${item.stale ? `<strong>Stale</strong>: older than ${escape(item.staleAfterDays)} days` : `Current (stale after ${escape(item.staleAfterDays)} days)`}</dd>` : '';
  };
  const strong = billing ? [0] : [], facts = [billing ? `${money(billing.totalMinor, billing.currency)} invoiced` : 'No invoice recorded', `renews ${day(account.renewalDate)}`, `notice ${day(account.noticeDate)}`];
  const head = titleLine(escape(account.name), facts, strong, pill(account.health.status), 'account-title');
  const view = runway(state, [account], today, open === undefined ? account.id : open, base);

  const issuePanel = section('Linked issues', form('link-issue', base,
    hidden('action', 'link-issue') + field('url', 'Issue URL', mine('link-issue') ? v('url') : '', 'url', true, 'maxlength="2000"') + button('Link issue'))
    + (issues.length ? issues.map(issue => {
      const totals = issue.totals.map(({currency, arrMinor}) => `${escape(currency)} ${escape(majorAmount(BigInt(arrMinor), currency))}`).join(' · ');
      const accounts = issue.accounts.map(link => `<li><a href="/app/accounts/${pathId(link.accountId)}#issue-${pathId(issue.id)}">${escape(link.name)}</a> · Renews ${date(link.renewalDate)}</li>`).join('');
      const release = issue.shippedOn ? `<p>Shipped ${date(issue.shippedOn)}</p>` : form(`release-issue-${issue.id}`, base,
        hidden('action', 'release-issue') + hidden('id', issue.id)
        + field('shippedOn', 'Release date', mine('release-issue') && values?.id === issue.id ? v('shippedOn') : today, 'date', true, `max="${today}"`)
        + button('Record release'));
      return `<article class="record" id="issue-${pathId(issue.id)}"><h3><a class="linked-issue-url" href="${escape(issue.url)}" rel="noreferrer">${escape(issue.url)}</a></h3>
        <p>Combined ARR · ${totals || 'Unavailable'}${issue.missingArrCount && totals ? ` · ARR unavailable for ${issue.missingArrCount} linked ${issue.missingArrCount === 1 ? 'account' : 'accounts'}` : ''}</p>
        <ul>${accounts}</ul>${release}</article>`;
    }).join('') : '<p>No issues linked yet.</p>'), 'linked-issues');

  const evidence = section('Recorded evidence', `<p>Service tier: ${escape(account.tier??'Unset')} · Lifecycle stage: ${escape(account.stage??'Unset')}</p><p>Segments: ${account.segments.map(s=>`<a href="/app/segments#segment-${escape(s.id)}">${escape(s.name)}</a>`).join(', ')||'None'}</p><div class="evidence-grid"><div><h3>Renewal</h3><dl><dt>Renewal date</dt><dd>${date(account.renewalDate)}</dd><dt>Notice deadline</dt><dd>${date(account.noticeDate)}</dd><dt>Notice period</dt><dd>${escape(account.noticeDays)} days</dd><dt>Reference</dt><dd>${escape(account.renewalEvidence)}</dd></dl></div><div><h3>Billing</h3>${billing ? `<dl><dt>Observed</dt><dd>${date(billing.observedAt)}</dd><dt>Reference</dt><dd>${escape(billing.reference)}</dd><dt>Total</dt><dd>${money(billing.totalMinor, billing.currency)}</dd><dt>Credits</dt><dd>${money(billing.creditsMinor, billing.currency)}</dd><dt>Allocated payments</dt><dd>${money(billing.allocatedMinor, billing.currency)}</dd><dt>Due</dt><dd>${date(billing.dueDate)}</dd>${provenance('billing')}</dl>` : '<p>No billing observation recorded.</p>'}</div><div><h3>Support</h3>${support ? `<dl><dt>Observed</dt><dd>${date(support.observedAt)}</dd><dt>Reference</dt><dd>${escape(support.reference)}</dd><dt>Open tickets</dt><dd>${escape(support.openTickets)}</dd><dt>Urgent tickets</dt><dd>${escape(support.urgentTickets)}</dd>${provenance('support')}</dl>` : '<p>No support observation recorded.</p>'}</div></div>${importedHealth(account.migrationHealth)}${importedJourneys(account.migrationJourneys)}${details('account-source-details', 'Account source details', account)}`, 'evidence');

  const sentiment = account.health.sentiment;
  const judgment = sentiment ? `<div class="judgment"><h3>CSM sentiment</h3><p>A person’s judgment, not source data. ${sentiment.expired ? `Expired after ${date(sentiment.expiresOn)}; the measure is missing.` : `Counts through ${date(sentiment.expiresOn)}.`}</p><dl><dt>Rating</dt><dd>${escape(capital(sentiment.rating))}</dd><dt>Reason</dt><dd>${escape(sentiment.reason)}</dd><dt>Recorded by</dt><dd>${escape(sentiment.by)} on ${date(sentiment.recordedAt)}</dd></dl></div>` : '';
  const health = section('Health', `<p>${escape(account.health.interpretation)}</p><p>${pill(account.health.status)}</p><ul class="reasons">${account.health.reasons.map(reason => `<li>${escape(reason)}</li>`).join('')}</ul>${judgment}${account.health.communication&&canManage(state)?`<h3>Communication sentiment</h3><p>${account.health.communication.score} of 100 · ${escape(account.health.communication.band)}</p><ul>${account.health.communication.citations.map(c=>`<li><a href="${escape(c.citation)}">Source message</a></li>`).join('')}</ul>`:''}${account.health.scorecard?scorecardBreakdown(account.health.scorecard):''}<p><a href="/app#health-scorecard">Weighted health configuration and history</a></p>`, 'health');

  const proposals = state.proposals.filter(p => p.accountId === account.id);
  const proposalList = proposals.length ? proposals.map(proposal => {
    const stale = proposal.status === 'prepared' && proposal.accountRevision !== account.revision;
    const action = proposal.approvedAt ? `<p>Approved by ${actorName(proposal.approvedBy)} on ${date(proposal.approvedAt)}</p>`
      : stale ? '<p>The account changed after this proposal was prepared. Prepare a new proposal below.</p>'
      : canManage(state) ? form(`approve-${proposal.id}`, base, hidden('action', 'approve') + hidden('id', proposal.id) + '<p>Approval records this proposal against the current account evidence. A source refresh may require a newly prepared proposal.</p>' + button(proposal.kind === 'playbook' ? 'Approve and create task' : 'Approve renewal decision'))
      : '<p>Awaiting owner or administrator approval.</p>';
    return `<article class="record ${escape(proposal.status)}${stale ? ' stale' : ''}"><div class="record-head"><h3>${proposal.kind === 'playbook' ? escape(proposal.payload.title) : `Renewal decision: ${escape(proposal.payload.outcome)}`}</h3><span class="status ${escape(proposal.status)}">${escape(stale ? 'Stale' : capital(proposal.status))}</span></div><p class="record-meta">Prepared by ${actorName(proposal.preparedBy)}${proposal.kind === 'playbook' ? ` · Due ${date(proposal.payload.dueDate ?? null)}` : ''}</p>${proposal.kind === 'renewal' ? `<p>${escape(proposal.payload.reason)}</p><p>Evidence: ${escape(proposal.payload.evidence)}</p>` : ''}${action}${details(`proposal-${proposal.id}`, 'Proposal audit', proposal)}</article>`;
  }).join('') : '<p class="empty-line">No prepared proposals yet. Prepare a playbook or renewal decision below.</p>';
  const tasks = state.tasks.filter(t => t.accountId === account.id);
  // PLAY-002: owner, today's handler (the cover while the owner is away), priority and type; completion records an outcome reason and evidence.
  const handling = (task: Task) => task.handlerId && task.handlerId !== task.ownerId ? ` · Covered today by ${escape(personName(state, task.handlerId))}` : '';
  const completion = (task: Task) => task.completedAt ? `<p>Outcome: ${escape(task.outcome ?? 'Not recorded (completed before outcomes were recorded)')}</p><p>Completion evidence: ${escape(task.evidence)}</p>`
    : canManage(state) ? form(`complete-${task.id}`, base, hidden('action', 'complete') + hidden('id', task.id) + textarea('outcome', 'Outcome reason', mine('complete') && values?.id === task.id ? v('outcome') : '') + textarea('evidence', 'Completion evidence', mine('complete') && values?.id === task.id ? v('evidence') : '') + button('Record completion')) : '<p>An owner or administrator can record completion.</p>';
  const taskList = tasks.length ? tasks.map(task => {
    const issueId = proposals.find(proposal => proposal.id === task.proposalId)?.payload.issueId;
    const issue = issueId ? `<p><a href="#issue-${pathId(issueId)}">View linked issue</a></p>` : '';
    return `<article class="record ${task.completedAt ? 'completed' : 'open'}"><div class="record-head"><h3>${escape(task.title)}</h3><span class="status ${task.completedAt ? 'completed' : 'open'}">${task.completedAt ? 'Completed' : 'Open'}</span></div><p class="record-meta">Due ${date(task.dueDate)} · ${escape(capital(task.priority))} priority · ${escape(capital(task.type))} · Owner ${escape(personName(state, task.ownerId))}${handling(task)}${task.completedAt ? ` · Completed ${date(task.completedAt)}` : ''}</p>${issue}${completion(task)}${details(`task-${task.id}`, 'Task audit', task)}</article>`;
  }).join('') : '<p class="empty-line">No approved tasks yet. Approving a prepared playbook creates its task.</p>';
  const decisions = state.decisions.filter(d => d.accountId === account.id);
  const decisionList = decisions.length ? decisions.map(decision => `<article class="record approved"><div class="record-head"><h3>${escape(capital(decision.outcome))}</h3><span class="status approved">Recorded</span></div><p>${escape(decision.reason)}</p><p>Evidence: ${escape(decision.evidence)}</p><p class="record-meta">Renewal ${date(decision.renewalDate)} · Recorded by ${actorName(decision.recordedBy)} on ${date(decision.recordedAt)}</p>${details(`decision-${decision.id}`, 'Renewal decision audit', decision)}</article>`).join('') : '<p class="empty-line">No approved renewal decisions recorded.</p>';

  const handovers = account.handovers?.length ? section('Account handovers', `<ul class="journal">${account.handovers.map(h=>`<li class="record"><strong>${escape(personName(state,h.fromId))} → ${escape(personName(state,h.toId))}</strong><p>${escape(h.note)}</p><p class="record-meta">${escape(personName(state,h.actorId))} · ${date(h.recordedAt)}</p></li>`).join('')}</ul>`, 'handovers') : '';
  const actions = [
    disclosure('Record CSM sentiment', 'Your red, amber or green judgment, with a reason and an end date.', form('sentiment', base, hidden('action', 'sentiment') + select('rating', 'Rating', ['red', 'amber', 'green'], mine('sentiment') ? String(v('rating')) : '', 'Choose rating') + textarea('reason', 'Sentiment reason', mine('sentiment') ? v('reason') : '') + field('days', 'Counts for (days, 1 to 90)', mine('sentiment') ? v('days') : '30', 'number', true, 'min="1" max="90" step="1"') + '<p>Red sentiment makes the account At risk until it expires. Amber and green are shown as your judgment. A new rating replaces the current one.</p>' + button('Record sentiment')), 'record-sentiment', mine('sentiment')),
    disclosure('Prepare a playbook', 'A task for an at-risk account, approved before it is created.', form('playbook', base, hidden('action', 'playbook') + field('title', 'Task title', mine('playbook') ? v('title') : '') + field('dueDate', 'Task due date', mine('playbook') ? v('dueDate') : '', 'date') + select('priority', 'Priority', ['low', 'medium', 'high', 'urgent'], mine('playbook') ? String(v('priority')) : 'medium', 'Choose priority') + select('type', 'Task type', ['risk', 'onboarding', 'adoption', 'renewal', 'expansion', 'general'], mine('playbook') ? String(v('type')) : 'risk', 'Choose type') + personSelect('ownerId', 'Task owner', state.people, mine('playbook') ? v('ownerId') : '', 'The account owner', false) + '<p>Preparation saves a proposal. An owner or administrator approves it before a task is created.</p>' + button('Prepare playbook')), 'prepare-playbook', mine('playbook')),
    disclosure('Prepare a renewal decision', 'Renewed, churned or deferred, with its reason and evidence.', form('renewal', base, hidden('action', 'renewal') + select('outcome', 'Outcome', ['renewed', 'churned', 'deferred'], String(v('outcome')), 'Choose outcome') + textarea('reason', 'Decision reason', mine('renewal') ? v('reason') : '') + textarea('evidence', 'Decision evidence reference', mine('renewal') ? v('evidence') : '') + '<p>Approval records the decision. Preparing it alone does not change the account’s renewal outcome.</p>' + button('Prepare decision')), 'prepare-decision', mine('renewal')),
    canManage(state) ? disclosure('Account owner', `Owned by ${personName(state, account.ownerId)}. A new owner takes over the open tasks the previous owner held here.`, form('account-owner', base, hidden('action', 'account-owner') + personSelect('ownerId', 'Account owner', state.people, mine('account-owner') ? v('ownerId') : account.ownerId ?? '', 'Choose a person') + textarea('note','Handover note (optional)',mine('account-owner') ? v('note') : '',false,'maxlength="2000"') + button('Save account owner')), 'account-owner', mine('account-owner')) : '',
    canManage(state) ? disclosure('Refresh account sources', 'New billing and support observations, with their dates and references.', accountForm(account, mine('account-update') ? values : undefined), 'source-refresh', mine('account-update'), 'wide') : '',
    state.operator.role === 'owner' ? disclosure('Delete account', 'Removes this account’s domain records.', `<p>Deleting this account removes its domain records. Export a backup first if they need to be retained.</p>${form('delete', base, hidden('action', 'delete') + field('confirmation', `Type ${account.name} to confirm deletion`, mine('delete') ? v('confirmation') : '', 'text', true, 'autocomplete="off"') + button('Delete account', true))}`, 'delete-account', mine('delete'), 'danger') : '',
  ].join('');

  const body = `${view.html}${issuePanel}<div class="workbench"><div class="work-records">${section('Proposals awaiting review and approval history', proposalList, 'proposals')}${section('Approved tasks', taskList, 'tasks')}${handovers}${section('Renewal decisions', decisionList, 'decisions')}</div><div class="work-facts">${health}${evidence}</div></div><section class="actions-area" aria-labelledby="actions-heading"><h2 id="actions-heading">Work on this account</h2><div class="actions-grid">${actions}</div></section>`;
  return { head, body, style: `${view.css}\nhtml.rer-themed .buoy-app .workbench button.details-button { min-height: 44px; min-width: 44px; }\n.linked-issue-url { overflow-wrap: anywhere; }` };
}
