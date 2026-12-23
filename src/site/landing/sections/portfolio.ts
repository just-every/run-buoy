// 08 PORTFOLIO · MON OCT 19, 8:05 AM (page-08): Maya's plain-English question, Buoy's answer with the accounts,
// cited sources (numbered chips link to them) and what it couldn't judge, beside a fanned stack of the records
// behind each of the six.
import { at, copy, cursor, dot, links, sep, spark, stage } from '../parts'

const answer: [string, string][] = [
  ['Kestrel Cold Chain', 'Tue Dec 15'],
  ['Pinecrest Lumber Supply', 'Mon Nov 30'],
  ['Bluegate Imports', 'Thu Dec 31'],
  ['Halvorsen Dairy', 'Mon Nov 16'],
  ['Ozark Valley Feed', 'Tue Dec 1'],
  ['Tri-County Movers', 'Fri Oct 30'],
]
const sources: [string, string][] = [['Renewal dates', 'on each account'], ['Stakeholder roles', 'recorded in Buoy']]
const cite = (k: number) => `<a class="cite" href="#q4-source-${k}" aria-label="Source ${k}: ${sources[k - 1][0]}">${k}</a>`

export function portfolio(): string {
  const tabs = ['Tri-County Movers', 'Ozark Valley Feed', 'Halvorsen Dairy', 'Bluegate Imports', 'Pinecrest Lumber Supply']
  const body = `<article class="card ask place" style="${at(100, 78, 562)}"><h3 class="ask-title">Ask Buoy</h3><p class="question">Which Q4 renewals have no executive contact?</p>`
    + `<div class="answer"><p class="answer-head">6 renewals:</p><ul>${answer.map(([name, date]) => `<li>${dot('amber')}<p><b>${name}</b> ${sep} <span class="nowrap">${date}</span></p><span class="cites">${[1, 2].map(cite).join('')}</span></li>`).join('')}</ul>`
    + `<p class="unseen">Couldn't judge 2 more: Summit Cold Storage and Fairline Freight have no stakeholder roles recorded.</p></div>`
    + `<ol class="sources-row">${sources.map(([what, how], i) => `<li id="q4-source-${i + 1}"><span class="cite">${i + 1}</span><p>${what} ${sep}<br>${how}</p></li>`).join('')}</ol></article>`
    + cursor('Maya', at(618, 206))
    + copy('Portfolio · Mon Oct 19, 8:05 am', 'Six Q4 renewals.', 'No executive yet.', "Maya asked in plain English. Buoy answered with the accounts, the records it read and what it couldn't see. AI is off until you turn it on.", at(718, 52, 770))
    + `<div class="records-behind" role="group" aria-label="The records behind each of the six answers">${tabs.map((tab, i) => `<p class="record-tab place" style="${at(805 + i * 4, 370 + i * 32, 497 + i * 6, i % 2 ? 0.6 : -0.6)}">${dot('amber')}<span>${tab} ${sep} no sponsor recorded</span></p>`).join('')}`
    + `<article class="card evidence place" style="${at(815, 532, 615, -1.4)}"><p class="eyebrow">Behind the answer ${sep} 1 of 6</p><h3>Kestrel Cold Chain</h3>`
    + `<dl><div><dt>Renewal date</dt><dd>Tue Dec 15</dd><dd>${cite(1)}</dd></div><div><dt>Executive sponsor</dt><dd><b>None recorded</b></dd><dd>${cite(2)}</dd></div><div><dt>Other stakeholder roles</dt><dd>Recorded</dd><dd>${cite(2)}</dd></div></dl>`
    + `<p class="evidence-foot">Current records in Buoy, within what Maya may read.</p></article></div>`
    + [at(64, 46, 44, -50), at(1368, 112, 40, 20), at(1376, 520, 34, 30), at(694, 870, 32, -80), at(1470, 856, 32, 40)].map(spark).join('')
    + links('portfolio', 1536, 930, ['M640 344C700 336 748 396 778 450'])
  return stage('portfolio', 930, 'Six Q4 renewals. No executive yet.', body)
}
