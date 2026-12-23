// 05 VERIFY · TUE OCT 6 → WED OCT 14 (page-05, page-05-390): the page's one failure and recovery. The open risk a
// person recorded (sources as plain caps labels, no logos), its remedy for three owners, and the timeline that closes
// it only on Cascade's own data and words.
import { day, line, linear, n } from '../chart'
import { at, check, copy, cursor, initials, links, sep, spark, stage } from '../parts'

// Segment "Route Exported", weekdays Sep 14–29 near the 208 average, then 0 from Wed Sep 30 to Mon Oct 5.
const exportsByDay: [number, number][] = [
  ...[14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 28, 29].map((d, i): [number, number] => [day(9, d), [206, 210, 208, 211, 205, 209, 207, 208, 212, 206, 204, 209][i]]),
  ...[[9, 30], [10, 1], [10, 2], [10, 5]].map(([m, d]): [number, number] => [day(m, d), 0]),
]
function sparkline(w: number, h: number): string {
  const x = linear(day(9, 14), day(10, 5), 2, w - 2), y = linear(0, 230, h - 3, 3)
  const points = exportsByDay.map(([d, v]): [number, number] => [x(d), y(v)])
  const plateau = points.filter((_, i) => exportsByDay[i][1] > 0)
  const area = `M${n(plateau[0][0])} ${h}${line(plateau).replace(/^M/, 'L')}L${n(x(day(9, 30)))} ${h}Z`
  return `<svg class="sparkline" viewBox="0 0 ${w} ${h}" role="img" aria-label="Route Exported per weekday: about 208 from Sep 14 to Sep 29, then 0 from Wed Sep 30"><path d="${area}" fill="#efe1f8"/><path d="${line(points)}" fill="none" stroke="#8a2eae" stroke-width="2.2" stroke-linejoin="round"/><line x1="0" x2="${w}" y1="${h - 1}" y2="${h - 1}" stroke="#d9dbe4" stroke-dasharray="2 3"/></svg>`
}

const steps: [string, string, string][] = [
  ['plum', 'Tue Oct 6 · 8:40 am', `Jordan approves three tasks, each with an owner and a due date ${check}`],
  ['red', 'Tue Oct 6 · 8:52 am', `Elena Marsh finishes the Support task: #48213 reopened ${check}`],
  ['plum', 'Tue Oct 6 · 9:30 am', `ENG-912 linked in Buoy ${sep} 4 accounts, $391,500 ARR ${check}`],
  ['green', 'Mon Oct 12 · 4:40 pm', `Sam Whitaker finishes the Product task: fix ready ${check}`],
  ['green', 'Tue Oct 13 · 6:00 pm', `Sam records 4.18.2 shipped ${check} ${sep} a “tell your customer” task for each linked account`],
  ['green', 'Wed Oct 14 · 3:00 pm PT', `212 route exports today (weekday average 208) ${check}`],
  ['green', 'Wed Oct 14 · 3:12 pm PT', 'Rob Tanaka, in the customer portal: “Drivers had routes this morning. Thanks for staying on it.”'],
  ['done', 'Wed Oct 14 · 6:15 pm', `Risk resolved ${check} ${sep} confirmed by usage and by Rob Tanaka`],
]

export function verify(): string {
  const source = (name: string, text: string, extra = '') => `<div class="src-row"><dt>${name}</dt><dd><p>${text}</p>${extra}</dd></div>`
  const body = `<article class="card finding place" style="${at(118, 68, 676, -1)}"><h3 class="card-title">Open risk ${sep} Cascade Freight ${sep} Tue Oct 6, 7:10 am</h3><p class="card-sub">opened by Jordan Hale</p><dl class="sources">`
    + source('Segment', `Route Exported ${sep} 0 since Wed Sep 30 ${sep} weekday average 208 (Sep 14–25)`, sparkline(170, 40))
    + source('Support snapshot', `3 urgent tickets ${sep} #48213 recorded as solved Fri Oct 2, but exports still fail`)
    + source('Linked issue', `ENG-912 ${sep} 4 accounts linked ${sep} $391,500 combined ARR`)
    + source('Closes when', `all three tasks are done, route exports are back and Cascade confirms`)
    + `</dl><p class="verdict"><span class="dot red"></span><span><b>Unresolved</b> ${sep} exports have not come back</span></p>`
    + `<div class="remedy"><h4>Remedy ${sep} three owners</h4><ul>`
    + `<li>${initials('EM', 'plum')}<p><b>Support</b><span>Elena Marsh: reopen #48213 and note all three tickets</span></p></li>`
    + `<li>${initials('SW', 'blue')}<p><b>Product</b><span>Sam Whitaker: fix ENG-912 and record the release date</span></p></li>`
    + `<li>${initials('JH', 'green')}<p><b>Commercial</b><span>Jordan Hale: a daily status note to Cascade until exports return</span></p></li>`
    + `</ul></div></article>`
    + copy('Verify · Tue Oct 6 → Wed Oct 14', 'Marked solved.', 'Proven fixed.', "The ticket said solved. Cascade's exports still read zero. Jordan lined up three owners, and Buoy closed the risk only on Cascade's own data and words.", at(848, 52, 640))
    + `<ol class="timeline place" style="${at(880, 382, 612)}">${steps.map(([tone, when, what]) => `<li class="${tone}"><span class="tl-dot" aria-hidden="true">${tone === 'done' ? '✓' : ''}</span><p><b>${when}</b><span>${what}</span></p></li>`).join('')}</ol>`
    + `<p class="exporting place" style="${at(78, 925, 1382)}"><span class="check-disc">✓</span><span><b>4 linked accounts, a “tell your customer” task for each ${check}</b> <span class="sep">·</span> Cascade Freight, Ridgeline Haulers, Bayside Produce, Cold Spring Logistics</span></p>`
    + cursor('Jordan', at(618, 836))
    + [at(74, 60, 40, -30), at(1420, 186, 34, 85), at(86, 514, 34, -90), at(740, 852, 30, 60), at(38, 926, 30, -70), at(1472, 924, 30, 70)].map(spark).join('')
    + links('verify', 1536, 1024, ['M776 524C812 480 806 400 868 378'])
  return stage('verify', 1024, 'Marked solved. Proven fixed.', body)
}
