// 11 RENEWALS AND RETENTION · MON OCT 19 – TUE NOV 17 (page-11): the signed renewal as a person recorded it,
// overlapping the Q3 retention statement built from confirmed terms.
import { at, check, copy, cursor, dot, links, sep, stage, sticky } from '../parts'

const ledger: [string, string, string][] = [
  ['Starting ARR', '435 accounts active Oct 1, 2025', '$31,406,218.40'],
  ['+ Expansion', '56 accounts', '$5,654,270.00'],
  ['− Contraction', '12 accounts', '$622,463.20'],
  ['− Churn', '9 accounts', '$1,262,480.00'],
]

export function renewals(): string {
  const body = copy('Renewals and retention · Mon Oct 19 – Tue Nov 17', 'Signed on Nov 17.', 'Every figure explained.', 'Linda Park signed, and Maya recorded the renewal with the signing date and a link to the signed document. Every retention figure opens the confirmed terms behind it, and an account without them is listed as an exception.', at(113, 42, 1340), 'wide-lede')
    + `<article class="card doc renewal place" style="${at(113, 334, 677)}"><h3 class="card-title">Renewal ${sep} Cascade Freight ${sep} $148,000</h3><p class="card-sub">term ends Thu Dec 31 ${sep} notice Mon Nov 30 (§4.2, confirmed terms)</p>`
    + `<section class="doc-part"><h4>Readiness <span>${sep} Mon Oct 19</span></h4><ul class="ready"><li>Champion recorded: Rob Tanaka ${check}</li><li>Risk resolved Wed Oct 14 ${check}</li><li>Success-plan goals 2 of 2 achieved ${check}</li><li>Economic buyer contact recorded: Linda Park ${check}</li></ul></section>`
    + `<section class="doc-part"><h4>Forecast</h4><p class="forecast"><span class="pill red">At risk <span>Mon Oct 5</span></span><span class="arrow" aria-hidden="true">→</span><span class="pill amber">Likely <span>Thu Oct 15</span></span><span class="arrow" aria-hidden="true">→</span><span class="pill green">Commit <span>Mon Oct 26</span></span></p><p class="by">by Maya Okafor</p></section>`
    + `<section class="doc-part"><h4>Records</h4><ol class="records"><li>Thu Oct 29 ${sep} renewal offer $148,000 recorded for Fri Jan 1 – Fri Dec 31, 2027 ${check}</li><li>Tue Nov 17 ${sep} signed by Linda Park, CFO ${sep} document linked ${check}</li><li class="grey">From Fri Jan 1, 2027 ${sep} billing evidence can confirm the new term has started</li></ol></section>`
    + `<p class="renewed-row">${dot('green')}<span><b>Renewed</b> ${sep} recorded by Maya Okafor ${check}</span></p></article>`
    + `<article class="card doc retention place" style="${at(782, 356, 640)}"><h3 class="card-title">Q3 2026 ${sep} trailing 12 months</h3><p class="card-sub">Oct 1, 2025 – Sep 30, 2026 ${sep} source: confirmed terms</p>`
    + `<table class="ledger"><tbody>${ledger.map(([what, who, amount]) => `<tr><th scope="row">${what} <span>${sep} ${who}</span></th><td>${amount}</td></tr>`).join('')}<tr class="end"><th scope="row">= Ending ARR of the cohort</th><td>$35,175,545.20</td></tr></tbody></table>`
    + `<div class="rates"><p><span>NRR</span><b>112.0%</b></p><p><span>GRR</span><b>94.0%</b></p></div><p class="new-logos">New logos excluded ${sep} 46 accounts ${sep} $2,614,300.00</p>`
    + `<p class="match">${dot('green')}<span>Every row from confirmed terms ${sep} 0 source exceptions ${check}</span></p>`
    + `<p class="drill">${dot('plum')}<span><b>Cascade Freight</b> ${sep} $132,000.00 → +$16,000.00 expansion, Thu Mar 12, 2026 (2 depots added) → $148,000.00 ${sep} <span class="u">confirmed terms</span></span></p></article>`
    + sticky('Board deck done by 10!', at(1324, 648, 156, -8), 'board-sticky')
    + cursor('Maya', at(1430, 752))
    + links('renewals', 1536, 992, ['M808 892C784 900 764 894 744 880'])
  return stage('renewals', 992, 'Signed on Nov 17. Every figure explained.', body)
}
