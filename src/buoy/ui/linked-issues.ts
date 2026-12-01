import {majorAmount} from '../currencies'
import type {LinkedIssue} from '../issues'
import {button,date,escape,field,form,hidden,pathId,section} from './html'
import type {Fields} from './types'

export const linkedIssuesStyle='#linked-issues h3 a { overflow-wrap: anywhere; }'

export function linkedIssuesPanel(base:string,issues:LinkedIssue[],values:Fields|undefined,canEdit:boolean,today?:string,scoped=false){
  const mine=(action:string)=>values?.action===action
  return section('Linked issues', (canEdit ? form('link-issue', base,
    hidden('action', 'link-issue') + field('url', 'Issue URL', mine('link-issue') ? values?.url ?? '' : '', 'url', true, 'maxlength="2000"') + button('Link issue')) : '')
    + (issues.length ? issues.map(issue => {
      const totals = issue.totals.map(({currency, arrMinor}) => `${escape(currency)} ${escape(majorAmount(BigInt(arrMinor), currency))}`).join(' · ');
      const reporting = issue.reporting;
      const usd = reporting ? `<p>Reporting ARR${issue.missingArrCount ? ' for available accounts' : ''} · ${reporting.arrMinor === null ? 'USD unavailable (missing rates)' : 'USD ' + escape(majorAmount(BigInt(reporting.arrMinor), 'USD'))} · ${escape(reporting.rateTable)} on ${date(reporting.on)}</p>` : '';
      const accounts = issue.accounts.map(link => `<li><a href="/app/accounts/${pathId(link.accountId)}#issue-${pathId(issue.id)}">${escape(link.name)}</a> · Renews ${date(link.renewalDate)}</li>`).join('');
      const release = issue.shippedOn ? `<p>Shipped ${date(issue.shippedOn)}</p>` : !canEdit ? '' : form(`release-issue-${issue.id}`, base,
        hidden('action', 'release-issue') + hidden('id', issue.id)
        + field('shippedOn', 'Release date', mine('release-issue') && values?.id === issue.id ? values.shippedOn : today ?? '', 'date', true, today ? `max="${today}"` : '')
        + button('Record release'));
      return `<article class="record" id="issue-${pathId(issue.id)}"><h3><a href="${escape(issue.url)}" rel="noreferrer">${escape(issue.url)}</a></h3>
        <p>${scoped ? 'Combined ARR in your scope' : 'Combined ARR'} · ${totals || 'Unavailable'}${issue.missingArrCount && totals ? ` · ARR unavailable for ${issue.missingArrCount} linked ${issue.missingArrCount === 1 ? 'account' : 'accounts'}` : ''}</p>
        ${usd}<ul>${accounts}</ul>${release}</article>`;
    }).join('') : '<p>No issues linked yet.</p>'), 'linked-issues');
}
