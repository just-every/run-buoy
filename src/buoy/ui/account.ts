import {scorecardBreakdown} from './scorecards';
import type {accountActivity} from '../activity';
import {healthHistoryPanel, type HealthHistory} from './health-history';
import {importedJourneys} from './imported-journeys';
import {importedHealth} from './imported-health';
import {linkedIssuesPanel,linkedIssuesStyle} from './linked-issues';
import {localTime} from '../settings';
import {outcomeName} from '../renewals/outcome-names';
import {conflicting} from '../renewals/decisions';
import type {LinkedIssue} from '../issues';
import type {AccountCustomObjects} from '../custom-objects';
import {customObjectPanel} from './custom-objects';
import { accountForm } from './account-form';
import { accountDecision, actorName, approvalParts } from './band';
import { button, date, day, details, disclosure, escape, field, form, hidden, money, pathId, personSelect, pill, section, textarea, titleLine, valueOf } from './html';
import { noMailPanel } from './no-mail';
import { runway } from './runway';
import { awaitsApproval, canManage, personName, type Account, type Fields, type State, type Task } from './types';
import type { View } from './work';
import type { MoveInRecord } from '../migrate/carried';
import { RISK_TEAMS, type riskChecklist } from '../risk-evidence';

type RiskChecklist = Awaited<ReturnType<typeof riskChecklist>>;

export function riskPanel(account: {health: {status: string}}, checklist: RiskChecklist, values: Fields | undefined, base: string) {
  const showSetup = checklist.canApprove && account.health.status === 'at-risk' && checklist.risks.every(risk => risk.closedAt);
  if (!showSetup && !checklist.risks.length) return '';
  const path = base + '#risk-checklist';
  const support = (entry: NonNullable<Account['support']>) =>
    `${escape(entry.reference)} · ${date(entry.observedAt)} · ${entry.openTickets} open and ${entry.urgentTickets} urgent tickets reported`;
  const cards = checklist.risks.map(risk => {
    const status = risk.closedAt ? 'Resolved' : 'Unresolved';
    const progress = risk.closedAt ? `Resolved on ${date(risk.closedAt)}`
      : !risk.approvedAt ? (risk.needsReview ? 'Account evidence changed. Review the current evidence before approving.' : 'Awaiting CSM approval')
      : risk.tasks.length !== RISK_TEAMS.length || risk.tasks.some(task => !task.completedAt) ? 'Awaiting remedy task completion'
      : (risk.usage?.count ?? 0) < risk.target ? 'Awaiting fresh feature usage'
      : 'Awaiting customer confirmation';
    const usage = risk.usage
      ? `Latest observed ${date(risk.usage.observedAt)} · ${escape(risk.usage.sourceSystem)} · ${escape(risk.usage.sourceReference)}`
      : `No qualifying observations recorded in this window. Source reference ${escape(risk.sourceReference)}.`;
    const tasks = risk.tasks.map((task, index) => {
      const status = task.completedAt ? 'Completed' : !task.taskId ? 'Proposed' : task.dueDate < checklist.taskDay ? 'Overdue' : 'Open';
      const draft = values?.action === 'risk-complete' && values.id === task.taskId ? values : undefined;
      const complete = task.taskId && !task.completedAt && task.canComplete ? disclosure('Record completion', task.title,
        form('risk-complete-' + task.taskId, path, hidden('action', 'risk-complete') + hidden('id', task.taskId)
          + textarea('outcome', 'Outcome reason', valueOf(draft, 'outcome')) + textarea('evidence', 'Completion evidence', valueOf(draft, 'evidence'))
          + button('Record completion')), 'complete-remedy-' + task.taskId, !!draft) : '';
      return `<li><strong>${RISK_TEAMS[index]}</strong> · ${escape(task.title)} · ${escape(task.ownerName ?? 'A former team member')} · Due ${date(task.dueDate)} · ${status}${complete}</li>`;
    }).join('');
    const confirmation = risk.confirmation
      ? `<p>Customer confirmed on ${date(risk.confirmation.recordedAt)} through ${escape(risk.planName)}.</p><blockquote>${escape(risk.confirmation.statement)}</blockquote>`
      : risk.closedAt ? '<p>The customer confirmation record is unavailable.</p>'
      : `<p>The installation owner can request customer confirmation by selecting this risk in <a href="#success-plan-${escape(risk.planId)}">${escape(risk.planName)}</a>’s sharing settings after approval.</p>`;
    const approve = !risk.approvedAt && checklist.canApprove
      ? form('risk-approve', path, hidden('action', 'risk-approve') + hidden('id', risk.id) + hidden('revision', checklist.revision)
        + (risk.needsReview ? hidden('reviewChangedEvidence', 'yes') : '')
        + button(risk.needsReview ? 'Approve remedy using current evidence' : 'Approve and assign remedy'))
        + form('risk-discard', path, hidden('action', 'risk-discard') + hidden('id', risk.id) + button('Discard unapproved checklist', true))
      : '';
    return `<article class="record"><h3>${escape(risk.eventName)} · ${status}</h3><p>${progress}</p><dl><dt>Support at opening</dt><dd>${support(risk.support)}</dd>`
      + (!risk.closedAt ? `<dt>Current support snapshot</dt><dd>${checklist.support ? support(checklist.support) : 'No current support snapshot recorded.'}</dd>` : '')
      + `<dt>Feature usage from ${escape(risk.sourceName)}</dt><dd>${risk.usage?.count ?? 0} of ${risk.target} fresh observations since ${risk.approvedAt ? 'approval' : 'opening'}. ${usage}</dd></dl>`
      + `<h4>Remedy</h4><ul>${tasks}</ul>${approve}${confirmation}</article>`;
  }).join('');
  let setup = '';
  if (showSetup) {
    if (!checklist.support || !checklist.sources.length || !checklist.plans.length || checklist.owners.length < RISK_TEAMS.length) {
      setup = '<p>To open a risk, record support evidence, configure a usage source, create a success plan with an account contact, and make sure three staff members are available.</p>';
    } else {
      const draft = values?.action === 'risk-open' ? values : undefined;
      const v = (key: string, fallback = '') => valueOf(draft, key, fallback);
      const choice = (key: string, label: string, options: {id:string;name:string}[]) =>
        `<label>${label}<select name="${key}" required><option value="">Choose one</option>${options.map(option =>
          `<option value="${escape(option.id)}"${v(key) === option.id ? ' selected' : ''}>${escape(option.name)}</option>`).join('')}</select></label>`;
      const remedy = RISK_TEAMS.map((team, i) => `<fieldset><legend>${team}</legend>`
        + field(`riskTitle${i}`, `${team} task`, v(`riskTitle${i}`), 'text', true, 'maxlength="500"')
        + choice(`riskOwner${i}`, `${team} owner`, checklist.owners)
        + field(`riskDue${i}`, `${team} due date`, v(`riskDue${i}`), 'date') + '</fieldset>').join('');
      setup = disclosure('Open a risk checklist', 'Use the event that records successful use of the affected feature.', form('risk-open', path,
        hidden('action', 'risk-open') + choice('sourceId', 'Usage source', checklist.sources)
        + field('eventName', 'Exact recovery event name', v('eventName'), 'text', true, 'maxlength="200"')
        + field('target', 'Minimum fresh observations after approval', v('target', '1'), 'number', true, 'min="1" max="10000" step="1"')
        + choice('planId', 'Success plan for customer confirmation', checklist.plans) + remedy + button('Open risk checklist')), 'open-risk', !!draft);
    }
  }
  return section('Verified risk checklist', cards + setup, 'risk-checklist');
}

const capital = (value: string) => value[0].toUpperCase() + value.slice(1);
const select = (name: string, label: string, options: string[], chosen: string, prompt: string) => `<label>${escape(label)}<select name="${name}" required><option value="">${escape(prompt)}</option>${options.map(option => `<option value="${option}"${chosen === option ? ' selected' : ''}>${capital(option)}</option>`).join('')}</select></label>`;

export function accountActivityPanel(activity: Awaited<ReturnType<typeof accountActivity>>, people: {id: string; name: string}[], query: URLSearchParams) {
  const base = `/app/accounts/${pathId(activity.accountId)}`;
  const filter = (key: string, label: string, choices: {id: string; name: string}[]) =>
    `<label>${escape(label)}<select aria-label="${escape(label)}" name="${escape(key)}"><option value="">All</option>${choices.map(choice => `<option value="${escape(choice.id)}"${query.get(key) === choice.id ? ' selected' : ''}>${escape(choice.name)}</option>`).join('')}</select></label>`;
  const {kinds, sources} = activity.filters;
  const filters = `<form method="get" action="${base}#record-activity">${filter('activityKind', 'Activity kind', kinds)}${filter('activityPerson', 'Customer person', people)}${filter('activitySource', 'Activity source', sources)}${button('Filter record activity')}</form>`;
  const entries = activity.records.map(record => `<li class="record"><h3><a href="${escape(record.href)}">${escape(record.title)}</a></h3><p>${escape(kinds.find(kind => kind.id === record.kind)?.name ?? record.kind)} · ${escape(record.occurredAt)}${record.occurredAt.length === 10 ? '' : ' UTC'}</p><p>Source: ${escape(sources.find(source => source.id === record.source)?.name ?? 'Earlier product source')} · Reference: ${escape(record.reference)}</p></li>`).join('');
  const nextQuery = new URLSearchParams(query);
  if (activity.nextCursor) nextQuery.set('activityCursor', activity.nextCursor);
  const earlier = activity.nextCursor ? `<p><a href="${base}?${escape(nextQuery.toString())}#record-activity">Earlier record activity</a></p>` : '';
  const support = activity.supportObservation;
  const evidence = support ? section('Retained support observation', `<dl><dt>Observed (UTC)</dt><dd>${escape(support.observedAt)}</dd><dt>Reference</dt><dd>${escape(support.reference)}</dd><dt>Open tickets</dt><dd>${escape(support.openTickets)}</dd><dt>Urgent tickets</dt><dd>${escape(support.urgentTickets)}</dd></dl><p><a href="${base}#record-activity">Back to account activity</a></p>`, 'retained-support-observation') : '';
  return evidence + section('Account activity timeline', `<p>${escape(activity.interpretation)}</p>${filters}<p role="status">Showing ${activity.records.length} matching activity ${activity.records.length === 1 ? 'entry' : 'entries'}.</p><ol class="journal">${entries}</ol>${earlier}`, 'record-activity');
}

const sourceNames: Record<string, string> = { gainsight: 'Gainsight', planhat: 'Planhat', churnzero: 'ChurnZero', totango: 'Totango', vitally: 'Vitally', velaris: 'Velaris', csv: 'CSV' };
/** The old product's own words about this customer, read-only. */
function movedIn(record: MoveInRecord | undefined): string {
  if (!record) return '';
  const list = (rows: string[]) => {
    const items = (part: string[]) => `<ul>${part.map(row => `<li>${row}</li>`).join('')}</ul>`;
    return items(rows.slice(0, 5)) + (rows.length > 5 ? `<details><summary>Show ${rows.length - 5} more</summary>${items(rows.slice(5))}</details>` : '');
  };
  const group = (title: string, rows: string[]) => rows.length ? `<h4>${title} (${rows.length})</h4>${list(rows)}` : '';
  const steps = (label: string, names: string[]) => `<br>${label}: ${names.length ? names.map(escape).join(', ') : 'None'}`;
  const { owner, contract } = record;
  return `<div id="moved-in"><h3>From ${escape(sourceNames[record.source] ?? record.source)}</h3><dl><dt>Owner there</dt><dd>${owner ? escape([owner.name, owner.email].filter(Boolean).join(' · ')) : 'Not in the export'}</dd><dt>Health score there</dt><dd>${record.healthScore === null ? 'Not in the export' : escape(record.healthScore)}</dd><dt>Contract amount</dt><dd>${contract.amount === null ? 'Not in the export' : `${escape(contract.amount)} ${contract.currency === null ? '(currency not in the export)' : escape(contract.currency)}`}</dd><dt>Contract start</dt><dd>${contract.startDate ? date(contract.startDate) : 'Not in the export'}</dd></dl>${
    group('Contacts', record.contacts.map(contact => `${escape(contact.name)} · ${contact.email ? escape(contact.email) : 'No email'}${contact.mail === 'stopped' ? ' · <strong>Asked for no mail</strong>' : ''}${contact.surveys === 'stopped' ? ' · <strong>Asked for no surveys</strong>' : ''}`))}${
    record.contacts.length ? '<p>To erase one of them, the owner first records them under <a href="/app/customer-people">Customer people</a> with the name shown here, and erases them there. The customer stays.</p>' : ''}${
    group('Open work', record.openWork.map(work => `<strong>${escape(work.title)}</strong> · ${work.dueDate ? `Due ${date(work.dueDate)}` : 'No due date'} · ${work.assignee || work.assigneeEmail ? `Assigned to ${escape([work.assignee, work.assigneeEmail].filter(Boolean).join(' · '))}` : 'No assignee'}${work.playbook ? ` · Playbook: ${escape(work.playbook)}` : ''}${work.detail ? `<br>${escape(work.detail)}` : ''}`))}${
    group('Halfway playbooks', record.playbooks.map(playbook => `<strong>${escape(playbook.name)}</strong>${playbook.startedOn ? ` · Started ${date(playbook.startedOn)}` : ''}${steps('Done', playbook.done)}${steps('Remaining', playbook.remaining)}`))}${
    group('Notes', record.notes.map(note => `${note.on ? date(note.on) : 'No date'}${note.sentiment ? ` · ${escape(note.sentiment)}` : ''}<br>${escape(note.text)}`))}<p>Read-only, as the old product stated it. Amounts here are not confirmed terms.</p></div>`;
}

const billingWords = { confirmed: 'the new term is shown', awaiting: 'the new term is not shown yet', contradicted: 'a cancellation is shown, not a new term', 'not-reported': 'no subscription evidence recorded' };
export function accountPage(state: State, account: Account, values: Fields | undefined, open: string | null | undefined, today: string, issues: LinkedIssue[], risks: RiskChecklist, customObjects: AccountCustomObjects,
  history: { data?: HealthHistory; before: string | null; selection: string | null }): View {
  const base = `/app/accounts/${pathId(account.id)}`;
  const v = (name: string, fallback: unknown = '') => valueOf(values, name, fallback);
  const mine = (action: string) => values?.action === action;
  const billing = account.billing, support = account.support, subscription = account.subscription;
  const decisions = state.decisions.filter(d => d.accountId === account.id);
  const { term, decision: final, decided } = accountDecision(state, account);
  const draft = mine('renewal') && (!decided || values?.outcome === 'deferred');
  const provenance = (kind: 'billing' | 'support') => {
    const item = account.health.evidence.find(entry => entry.kind === kind);
    return item && !item.missing ? `<dt>Source system</dt><dd>Manual snapshot</dd><dt>Freshness</dt><dd>${item.stale ? `<strong>Stale</strong>: older than ${escape(item.staleAfterDays)} days` : `Current (stale after ${escape(item.staleAfterDays)} days)`}</dd>` : '';
  };
  const strong = billing ? [0] : [], facts = [billing ? `${money(billing.totalMinor, billing.currency)} invoiced` : 'No invoice recorded', `${decided ? 'renewal' : account.renewalDate < today ? 'ended' : 'renews'} ${day(account.renewalDate)}`, account.noticeDate ? `notice ${day(account.noticeDate)}` : 'notice period not confirmed'];
  const head = titleLine(escape(account.name), facts, strong, pill(account.health.status), 'account-title');
  const view = runway(state, [account], today, open === undefined ? account.id : open, base);

  const issuePanel = linkedIssuesPanel(base, issues, values, true, localTime(state.settings.tasks.timeZone).date);

  const evidence = section('Recorded evidence', `<p>Service tier: ${escape(account.tier??'Unset')} · Lifecycle stage: ${escape(account.stage??'Unset')}</p><p>Segments: ${account.segments.map(s=>`<a href="/app/segments#segment-${escape(s.id)}">${escape(s.name)}</a>`).join(', ')||'None'}</p><p><a href="/app/fields?account=${pathId(account.id)}#account-field-values">Custom field values</a></p><div class="evidence-grid"><div><h3>Renewal</h3><dl><dt>Renewal date</dt><dd>${date(account.renewalDate)}</dd><dt>Notice deadline</dt><dd>${account.noticeDate ? date(account.noticeDate) : 'Unknown; may be earlier than the renewal date'}</dd><dt>Notice period</dt><dd>${account.noticeDays === null ? 'Notice period not confirmed' : `${escape(account.noticeDays)} days`}</dd><dt>Reference</dt><dd>${escape(account.renewalEvidence)}</dd></dl></div><div><h3>Billing</h3>${billing ? `<dl><dt>Observed</dt><dd>${date(billing.observedAt)}</dd><dt>Reference</dt><dd>${escape(billing.reference)}</dd><dt>Total</dt><dd>${money(billing.totalMinor, billing.currency)}</dd><dt>Credits</dt><dd>${money(billing.creditsMinor, billing.currency)}</dd><dt>Allocated payments</dt><dd>${money(billing.allocatedMinor, billing.currency)}</dd><dt>Due</dt><dd>${date(billing.dueDate)}</dd>${billing.failedPayment ? `<dt>Failed payment</dt><dd>${date(billing.failedPayment.on)} · ${escape(billing.failedPayment.reason)}</dd>` : ''}${provenance('billing')}</dl>` : '<p>No billing observation recorded.</p>'}${subscription ? `<h4>Subscription</h4><dl><dt>Observed</dt><dd>${date(subscription.observedAt)}</dd><dt>Reference</dt><dd>${escape(subscription.reference)}</dd><dt>Annual recurring amount</dt><dd>${money(subscription.arrMinor, subscription.currency)}</dd><dt>Term</dt><dd>${date(subscription.termStart)} to ${date(subscription.termEnd)}</dd>${subscription.change ? `<dt>Changed</dt><dd>${date(subscription.change.on)}, from ${money(subscription.change.fromArrMinor, subscription.currency)}</dd>` : ''}${subscription.endsOn ? `<dt>Cancelled, ends</dt><dd>${date(subscription.endsOn)}</dd>` : ''}</dl>` : ''}</div><div><h3>Support</h3>${support ? `<dl><dt>Observed</dt><dd>${date(support.observedAt)}</dd><dt>Reference</dt><dd>${escape(support.reference)}</dd><dt>Open tickets</dt><dd>${escape(support.openTickets)}</dd><dt>Urgent tickets</dt><dd>${escape(support.urgentTickets)}</dd>${support.defectIds?.length ? `<dt>Active defect IDs</dt><dd>${escape(support.defectIds.join(', '))}</dd>` : ''}${provenance('support')}</dl>` : '<p>No support observation recorded.</p>'}</div></div>${importedHealth(account.migrationHealth)}${importedJourneys(account.migrationJourneys)}${movedIn(account.moveIn)}${details('account-source-details', 'Account source details', account)}`, 'evidence');

  const sentiment = account.health.sentiment;
  const judgment = sentiment ? `<div class="judgment"><h3>CSM sentiment</h3><p>A person’s judgment, not source data. ${sentiment.expired ? `Expired after ${date(sentiment.expiresOn)}; the measure is missing.` : `Counts through ${date(sentiment.expiresOn)}.`}</p><dl><dt>Rating</dt><dd>${escape(capital(sentiment.rating))}</dd><dt>Reason</dt><dd>${escape(sentiment.reason)}</dd><dt>Recorded by</dt><dd>${escape(sentiment.by)} on ${date(sentiment.recordedAt)}</dd></dl></div>` : '';
  const health = section('Health', `<p>${escape(account.health.interpretation)}</p><p>${pill(account.health.status)}</p><ul class="reasons">${account.health.reasons.map(reason => `<li>${escape(reason)}</li>`).join('')}</ul>${judgment}${account.health.communication&&canManage(state)?`<h3>Communication sentiment</h3><p>${account.health.communication.score} of 100 · ${escape(account.health.communication.band)}</p><ul>${account.health.communication.citations.map(c=>`<li><a href="${escape(c.citation)}">Source message</a></li>`).join('')}</ul>`:''}${account.health.scorecard?scorecardBreakdown(account.health.scorecard):''}<p><a href="/app#health-scorecard">Weighted health configuration and history</a></p>`, 'health');

  const accountProposals = state.proposals.filter(p => p.accountId === account.id);
  const journeyTasks = new Set(accountProposals.filter(p => p.preparedBy === 'automation:inapp-journey').map(p => p.id));
  const proposals = accountProposals.filter(proposal => !proposal.payload.delegatedTask && !proposal.payload.issueId && !proposal.payload.riskId && !journeyTasks.has(proposal.id));
  const riskProposalIds = new Set(state.proposals.filter(p => p.accountId === account.id && p.payload.riskId).map(p => p.id));
  const delegatedIds = new Set(accountProposals.filter(({payload}) => payload.delegatedTask && !payload.openWorkId && !payload.renewalId).map(p => p.id));
  const proposalList = proposals.length ? proposals.map(proposal => {
    const stale = proposal.status === 'prepared' && !awaitsApproval(proposal, account), yes = state.decisions.find(d => d.proposalId === proposal.id)?.approvedBy;
    const action = proposal.approvedAt ? `<p>${yes ? `Approved by ${escape(yes.name)} on ${date(yes.at)}, recorded by agent` : proposal.approvedBy?.startsWith('agent:') ? 'Recorded under company policy by agent' : 'Approved by'} ${actorName(proposal.approvedBy)} on ${date(proposal.approvedAt)}</p>`
      : stale && decided && proposal.kind === 'renewal' && (!proposal.payload.renewalId || proposal.payload.renewalId === term?.renewalId) ? '<p>This proposal can no longer be approved. <a href="#decisions">Review the recorded decision</a>.</p>'
      : stale ? '<p>The account or its renewal changed after this proposal was prepared, so it can no longer be approved. Prepare a new proposal below.</p>'
      : canManage(state) ? approvalParts(proposal) + form(`approve-${proposal.id}`, base, hidden('action', 'approve') + hidden('id', proposal.id) + '<p>Approval records this proposal against the current account evidence. A source refresh may require a newly prepared proposal.</p>' + button(proposal.kind === 'playbook' ? 'Approve and create task' : 'Approve renewal decision'))
      : '<p>Awaiting owner or administrator approval.</p>';
    return `<article class="record ${escape(proposal.status)}${stale ? ' stale' : ''}"><div class="record-head"><h3>${proposal.kind === 'playbook' ? escape(proposal.payload.title) : `Renewal decision: ${escape(outcomeName(proposal.payload.outcome))}`}</h3><span class="status ${escape(proposal.status)}">${escape(stale ? 'Stale' : capital(proposal.status))}</span></div><p class="record-meta">Prepared by ${actorName(proposal.preparedBy)}${proposal.kind === 'playbook' ? ` · Due ${date(proposal.payload.dueDate ?? null)}` : ''}</p>${proposal.kind === 'renewal' ? `<p>${escape(proposal.payload.reason)}</p><p>Evidence: ${escape(proposal.payload.evidence)}</p>` : ''}${action}${details(`proposal-${proposal.id}`, 'Proposal audit', proposal)}</article>`;
  }).join('') : '<p class="empty-line">No prepared proposals yet. Prepare a playbook or renewal decision below.</p>';
  const tasks = state.tasks.filter(t => t.accountId === account.id);
  // PLAY-002: owner, today's handler (the cover while the owner is away), priority and type; completion records an outcome reason and evidence.
  const handling = (task: Task) => task.handlerId && task.handlerId !== task.ownerId ? ` · Covered today by ${escape(personName(state, task.handlerId))}` : '';
  const completion = (task: Task) => task.completedAt ? `<p>Outcome: ${escape(task.outcome ?? 'Not recorded (completed before outcomes were recorded)')}</p><p>Completion evidence: ${escape(task.evidence)}</p>`
    : riskProposalIds.has(task.proposalId) ? '<p><a href="#risk-checklist">Record completion in the risk checklist</a></p>'
    : canManage(state) || (task.handlerId ?? task.ownerId) === state.operator.id && !delegatedIds.has(task.proposalId) ? form(`complete-${task.id}`, base, hidden('action', 'complete') + hidden('id', task.id) + textarea('outcome', 'Outcome reason', mine('complete') && values?.id === task.id ? v('outcome') : '') + textarea('evidence', 'Completion evidence', mine('complete') && values?.id === task.id ? v('evidence') : '') + button('Record completion')) : delegatedIds.has(task.proposalId) ? '<p>An owner or administrator can record completion.</p>' : `<p>${escape(personName(state, task.handlerId ?? task.ownerId))} can record completion, or an owner or administrator.</p>`;
  const taskList = tasks.length ? tasks.map(task => {
    const source = accountProposals.find(proposal => proposal.id === task.proposalId);
    const attribution = task.createdBy ? `<p>Created by ${actorName(task.createdBy)} · Private task${delegatedIds.has(task.proposalId) ? ', no notifications' : ''}</p>` : '';
    const issueId = source?.payload.issueId;
    const issue = issueId ? `<p><a href="#issue-${pathId(issueId)}">View linked issue</a></p>` : '';
    return `<article class="record ${task.completedAt ? 'completed' : 'open'}"><div class="record-head"><h3>${escape(task.title)}</h3><span class="status ${task.completedAt ? 'completed' : 'open'}">${task.completedAt ? 'Completed' : 'Open'}</span></div><p class="record-meta">Due ${date(task.dueDate)} · ${escape(capital(task.priority))} priority · ${escape(capital(task.type))} · Owner ${escape(personName(state, task.ownerId))}${handling(task)}${task.completedAt ? ` · Completed ${date(task.completedAt)}` : ''}</p>${issue}${attribution}${task.completedBy ? `<p>Completed by ${actorName(task.completedBy)}</p>` : ''}${journeyTasks.has(task.proposalId) ? '<p>Assigned by a published lifecycle journey.</p>' : ''}${completion(task)}${details(`task-${task.id}`, 'Task audit', task)}</article>`;
  }).join('') : '<p class="empty-line">No follow-up tasks yet. Approve a prepared playbook or delegate a private task through Business.</p>';
  const conflicts = state.decisionConflicts.filter(t => t.accountId === account.id)
    .map(t => `<p><strong>Conflicting decisions for ${date(t.renewalDate)}.</strong> Compare the original approvals below with the signed terms and the account owner. The result is unknown.</p>`).join('');
  const answer = term?.ambiguous ? '<p>The date alone does not identify one agreement. Review each named renewal separately.</p>'
    : term && term.accountOutcomes.length > 1 ? `<p>More than one final account decision was recorded for ${date(account.renewalDate)}. Review the evidence below.</p>`
    : decided && final ? `<p>Final ${final.renewalId ? 'renewal' : 'account'} decision for ${date(account.renewalDate)}: <strong>${escape(capital(outcomeName(final.outcome)))}</strong> by ${actorName(final.recordedBy)}.</p>` : '';
  const named = term?.renewalId ? `<p><a href="/app/renewals?renewal=${pathId(term.renewalId)}#renewal-record">Review the named renewal</a>${!term.namedOutcome && !conflicting(term) ? ' to confirm this answer and record the amount' : ''}.</p>` : '';
  const decisionList = decisions.length ? decisions.map(decision => `<article class="record approved"><div class="record-head"><h3>${escape(capital(outcomeName(decision.outcome)))}</h3>${decision.decisionConflict ? '<span class="status">Conflicting decisions</span>' : '<span class="status approved">Recorded</span>'}</div>${decision.sourceGap ? '<p>Yearly change unresolved. Compare the named renewal with <a href="#contract-history">Recurring contract history</a>.</p>' : ''}<p>${escape(decision.reason)}</p><p>Evidence: ${escape(decision.evidence)}</p>${decision.billing ? `<p>Billing: ${escape(billingWords[decision.billing.status])}${decision.billing.reference ? ` (${escape(decision.billing.reference)}, observed ${date(decision.billing.observedAt!)})` : ''}</p>` : ''}<p class="record-meta">${decision.renewalId ? `<a href="/app/renewals?renewal=${pathId(decision.renewalId)}#renewal-record">Named renewal</a>` : 'Account renewal'} ${date(decision.renewalDate)} · ${decision.approvedBy ? `Approved by ${escape(decision.approvedBy.name)} on ${date(decision.approvedBy.at)}, recorded` : 'Recorded'} by ${actorName(decision.recordedBy)} on ${date(decision.recordedAt)}</p>${details(`decision-${decision.id}`, 'Renewal decision audit', decision)}</article>`).join('') : '<p class="empty-line">No approved renewal decisions recorded.</p>';

  const handovers = account.handovers?.length ? section('Account handovers', `<ul class="journal">${account.handovers.map(h=>`<li class="record"><strong>${escape(personName(state,h.fromId))} → ${escape(personName(state,h.toId))}</strong><p>${escape(h.note)}</p><p class="record-meta">${escape(personName(state,h.actorId))} · ${date(h.recordedAt)}</p></li>`).join('')}</ul>`, 'handovers') : '';
  const actions = [
    disclosure('Record CSM sentiment', 'Your red, amber or green judgment, with a reason and an end date.', form('sentiment', base, hidden('action', 'sentiment') + select('rating', 'Rating', ['red', 'amber', 'green'], mine('sentiment') ? String(v('rating')) : '', 'Choose rating') + textarea('reason', 'Sentiment reason', mine('sentiment') ? v('reason') : '') + field('days', 'Counts for (days, 1 to 90)', mine('sentiment') ? v('days') : '30', 'number', true, 'min="1" max="90" step="1"') + '<p>Red sentiment makes the account At risk until it expires. Amber and green are shown as your judgment. A new rating replaces the current one.</p>' + button('Record sentiment')), 'record-sentiment', mine('sentiment')),
    noMailPanel(base, values),
    disclosure('Prepare a playbook', 'A task for an at-risk account, approved before it is created.', form('playbook', base, hidden('action', 'playbook') + field('title', 'Task title', mine('playbook') ? v('title') : '') + field('dueDate', 'Task due date', mine('playbook') ? v('dueDate') : '', 'date') + select('priority', 'Priority', ['low', 'medium', 'high', 'urgent'], mine('playbook') ? String(v('priority')) : 'medium', 'Choose priority') + select('type', 'Task type', ['risk', 'onboarding', 'adoption', 'renewal', 'expansion', 'general'], mine('playbook') ? String(v('type')) : 'risk', 'Choose type') + personSelect('ownerId', 'Task owner', state.people, mine('playbook') ? v('ownerId') : '', 'The account owner', false) + '<p>Preparation saves a proposal. An owner or administrator approves it before a task is created.</p>' + button('Prepare playbook')), 'prepare-playbook', mine('playbook')),
    disclosure(decided ? 'Prepare a deferral' : 'Prepare a renewal decision',
      decided ? 'A deferral leaves the final answer for this date in place.' : 'Renewed, churned or deferred, with its reason and evidence.',
      form('renewal', base, hidden('action', 'renewal') + select('outcome', 'Outcome', decided ? ['deferred'] : ['renewed', 'churned', 'deferred'], String(v('outcome')), 'Choose outcome')
        + textarea('reason', 'Decision reason', draft ? v('reason') : '') + textarea('evidence', 'Decision evidence reference', draft ? v('evidence') : '')
        + '<p>Approval records the decision. Preparing it alone does not change the account’s renewal outcome.</p>' + button(decided ? 'Prepare deferral' : 'Prepare decision'), account.renewalDate), 'prepare-decision', mine('renewal')),
    canManage(state) ? disclosure('Account owner', `Owned by ${personName(state, account.ownerId)}. A new owner takes over the open tasks the previous owner held here.`, form('account-owner', base, hidden('action', 'account-owner') + personSelect('ownerId', 'Account owner', state.people, mine('account-owner') ? v('ownerId') : account.ownerId ?? '', 'Choose a person') + textarea('note','Handover note (optional)',mine('account-owner') ? v('note') : '',false,'maxlength="2000"') + button('Save account owner')), 'account-owner', mine('account-owner')) : '',
    canManage(state) ? disclosure('Refresh account sources', 'New billing and support observations, with their dates and references.', accountForm(account, mine('account-update') ? values : undefined), 'source-refresh', mine('account-update'), 'wide') : '',
    state.operator.role === 'owner' ? disclosure('Delete account', 'Removes this account’s domain records.', `<p>Deleting this account removes its domain records. Export a backup first if they need to be retained.</p>${form('delete', base, hidden('action', 'delete') + field('confirmation', `Type ${account.name} to confirm deletion`, mine('delete') ? v('confirmation') : '', 'text', true, 'autocomplete="off"') + button('Delete account', true))}`, 'delete-account', mine('delete'), 'danger') : '',
  ].join('');

  const historyPanel = healthHistoryPanel(base, history.data, history.before, history.selection);
  const body = `${view.html}${issuePanel}<div class="workbench"><div class="work-records">${riskPanel(account, risks, values, base)}${section('Proposals awaiting review and approval history', proposalList, 'proposals')}${section('Follow-up tasks', taskList, 'tasks')}${handovers}${section('Renewal decisions', conflicts + answer + named + decisionList, 'decisions')}</div><div class="work-facts">${health}${historyPanel}${evidence}</div></div><section class="actions-area" aria-labelledby="actions-heading"><h2 id="actions-heading">Work on this account</h2><div class="actions-grid">${actions}</div></section>`;
  return { head, body:body+customObjectPanel(account.id,customObjects,canManage(state),values), style: `${view.css}\nhtml.rer-themed .buoy-app .workbench button.details-button { min-height: 44px; min-width: 44px; }\n${linkedIssuesStyle}` };
}
