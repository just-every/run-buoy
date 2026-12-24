// 12 MOVE IN · TUE SEP 1 (page-12): the review Buoy shows before a Gainsight Company export is applied (its column
// mappings, the columns it does not map and every rejected row with its reason), the one-line start in a small terminal
// and the chip strip of what the export brings. The terminal shows only the start line and a plain comment, never rer
// output or local addresses.
import { at, check, copy, cursor, links, sep, spark, stage } from '../parts'
import { npxLine, startLine } from '../records'

// Words stay whole when a line wraps, and the installer's `install.sh | sh` stays together.
const words = (line: string) => line.split(/(\S*install\.sh \| sh|\S+)/).map(part => {
  const pipe = /^(.*\/)(install\.sh \| sh)$/.exec(part)
  return pipe ? `<span class="nowrap">${pipe[1]}</span><wbr><span class="nowrap">${pipe[2]}</span>` : part.trim() ? `<span class="nowrap">${part}</span>` : part
}).join('')

// The columns src/buoy/migrate/gainsight-company.ts reads, with Cascade's values.
const fields: [string, string, string][] = [
  ['GS ID', 'Source company ID', '1P02CASCADE7Q'],
  ['Name', 'Account name', 'Cascade Freight'],
  ['Renewal Date', 'Renewal date', '2026-12-31'],
  ['Notice Days', 'Notice period (days)', '31'],
  ['Renewal Evidence', 'Renewal evidence reference', 'Order form §4.2'],
]
const rejected = ['CSV row 88. Renewal Date is required.', 'CSV rows 204 and 311. Duplicate GS ID. Every occurrence is rejected.']
const brought = ['450 companies', 'renewal dates', 'notice periods, where the export has them']

export function cutover(): string {
  const body = copy('Move in · Tue Sep 1', 'Your Gainsight accounts,', 'now kept in Buoy.', 'Upload the Company export, review the mapping and every rejected row, then approve. Nothing changes before you do.', at(75, 62, 840), 'narrow-lede')
    + `<figure class="terminal place" style="${at(936, 70, 540, 2.4)}"><span class="lights" aria-hidden="true"><i></i><i></i><i></i></span><pre aria-label="Start Buoy on your computer"><code><span class="prompt" aria-hidden="true">$ </span>${words(startLine)}\n<span class="comment"># ${words(`Already have Node 22 or later? ${npxLine}`)}</span></code></pre></figure>`
    + `<p class="also place" style="${at(980, 290, 470, 2.4)}">Accounts also move in from ChurnZero, Totango, Planhat, Vitally and Velaris, with your agent's help.</p>`
    + `<article class="card cutover-plan place" style="${at(205, 368, 1262, -1.4)}"><h3 class="plan-title">Review your import</h3><p class="card-sub">Gainsight Company export ${sep} uploaded by Maya ${sep} 450 companies to add ${sep} 3 rows rejected</p>`
    + `<table class="fields"><thead><tr><th scope="col">Gainsight column</th><th scope="col">Arrives as</th><th scope="col">Cascade's value</th></tr></thead><tbody>${fields.map(([column, field, value]) => `<tr><th scope="row">${column}</th><td><span class="by-buoy">${field}</span></td><td class="mapping">${value}</td></tr>`).join('')}</tbody></table>`
    + `<p class="unmapped">Not mapped, so not brought over: Health Score, CSM, Lifecycle Stage</p>`
    + `<ul class="rejections" aria-label="Rejected rows">${rejected.map(reason => `<li>${reason}</li>`).join('')}</ul>`
    + `<div class="apply-row"><span class="apply">Apply reviewed import</span><p>Up to 500 accounts in one installation.</p></div></article>`
    + cursor('Maya', at(548, 884))
    + `<div class="brought place" style="${at(52, 966, 1432)}"><p>Brought over from Gainsight ${sep}</p><ul>${brought.map(item => `<li>${item} ${check}</li>`).join('')}</ul></div>`
    + spark(at(1404, 44, 44, 20)) + spark(at(136, 452, 44, -70))
    + links('cutover', 1536, 1040, ['M962 214C952 280 900 320 850 362'])
  return stage('cutover', 1040, 'Your Gainsight accounts, now kept in Buoy.', body)
}
