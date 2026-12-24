// 03 HEALTH · MON OCT 5, 9:11 AM (page-03, page-03-390): Cascade's scorecard with every point explained, over Buoy's
// daily points from move-in on Tue Sep 1 on one 40–90 axis (BUILD-NOTES "03 health chart").
import { day, label, line, linear, n } from '../chart'
import { at, copy, cursor, dot, pill, sep, spark, stage } from '../parts'

// Buoy's daily scores on weekdays, Tue Sep 1 – Mon Oct 5: steady to 82 on Mon Sep 28, then the fall.
const weekdays = Array.from({ length: 35 }, (_, i) => day(9, 1) + i).filter(d => new Date(d * 86_400_000).getUTCDay() % 6 !== 0)
const scores = [80, 81, 83, 81, 82, 80, 81, 80, 83, 85, 84, 82, 81, 83, 81, 80, 81, 84, 82, 82, 79, 77, 74, 66, 54]
const daily: [number, number][] = weekdays.map((d, i) => [d, scores[i]])

const measures = [
  { name: 'Usage', weight: 40, now: 19, was: 30, reason: 'Weekly active users 340 → 211 (−38%) · route exports 0 since <span class="nowrap">Wed Sep 30</span>', source: 'Segment', when: 'observed Oct 5', note: 'usage: −11' },
  { name: 'Support', weight: 25, now: 9, was: 20, reason: '3 urgent tickets in 5 days: #48213, #48219, #48224', source: 'Support snapshot', when: 'observed Oct 5', note: 'support: −11' },
  { name: 'Relationship', weight: 20, now: 11, was: 17, reason: 'Champion Dana Ruiz left', source: 'CSM judgment', when: 'recorded Oct 5', note: 'champion: −6' },
  { name: 'Billing', weight: 15, now: 15, was: 15, reason: 'Paid on time · Oct 1 invoice paid', source: 'Billing snapshot', when: 'observed Oct 5', note: 'billing fine' },
]

function history({ w, h, phone }: { w: number; h: number; phone: boolean }): string {
  const t = phone ? 13 : 15
  const top = phone ? 26 : 24, bottom = phone ? 196 : 222
  const y = linear(90, 40, top, bottom)
  const [x0, x1] = phone ? [48, 322] : [72, 1316]
  const x = linear(day(9, 1), day(10, 5), x0, x1)
  const grid = [90, 80, 70, 60, 50, 40].map(v => `<line x1="${x0 - 14}" x2="${x1 + 14}" y1="${y(v)}" y2="${y(v)}" class="${v === 70 || v === 60 ? 'g' : 'gd'}"/><text x="${x0 - 30}" y="${n(y(v) + t * 0.35)}" text-anchor="end" class="ax">${v}</text>`).join('')
  const labels = phone ? [day(9, 1), day(9, 14), day(9, 28)] : [day(9, 1), day(9, 7), day(9, 14), day(9, 21), day(9, 28), day(10, 1), day(10, 5)]
  const ticks = labels.map(d => `<line x1="${n(x(d))}" x2="${n(x(d))}" y1="${top}" y2="${bottom}" class="gd"/><text x="${n(x(d))}" y="${bottom + t * 1.6}" text-anchor="middle" class="ax">${label(d, false)}</text>`).join('')
  const points = daily.map(([d, v]): [number, number] => [x(d), y(v)])
  const turn = daily.findIndex(([d]) => d === day(9, 28))
  const paths = `<path d="${line(points.slice(0, turn + 1))}" class="bl"/><path d="${line(points.slice(turn))}" class="bl fall"/>`
  const marks = daily.map(([d, v], i) => {
    const big = i > turn + 1
    // At phone width the points sit close: 77 keeps its dot without a number, and 54 is written beside its dot.
    const [dx, dy] = v !== 54 ? [8, -8] : phone ? [-10, 4] : [-2, -12]
    return `<circle cx="${n(x(d))}" cy="${n(y(v))}" r="${big ? (phone ? 5 : 6.5) : phone ? 1.8 : 3.4}" class="bp${v === 54 ? ' red' : ''}"/>`
      + (big && !(phone && v === 77) ? `<text x="${n(x(d) + dx)}" y="${n(y(v) + dy)}" class="bv${v === 54 ? ' red' : ''}"${v === 54 ? ' text-anchor="end"' : ''}>${v}</text>` : '')
  }).join('')
  // The 82 label sits clear above every daily point under it (its width estimated at 0.6 em a character).
  const endText = `82 · ${phone ? 'Sep 28' : 'Mon Sep 28'}`, endRight = x(day(9, 28))
  const covered = daily.filter(([d]) => d <= day(9, 28) && x(d) >= endRight - endText.length * t * 0.6 - 4).map(([, v]) => v)
  const end = `<circle cx="${n(endRight)}" cy="${n(y(82))}" r="${phone ? 4 : 6}" class="hp last"/><text x="${n(endRight)}" y="${n(Math.min(y(82) - 13, y(Math.max(...covered)) - 7))}" text-anchor="end" class="hend">${endText}</text>`
  const start = `<line x1="${x0}" x2="${x0}" y1="${top - (phone ? 14 : 12)}" y2="${bottom}" class="cut"/><text x="${x0 + 6}" y="${top - (phone ? 12 : 2)}" class="cutt">Buoy from Tue Sep 1</text>`
  return `<svg class="chart history ${phone ? 'phone-only' : 'desk-only'}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Health in Buoy on one axis from 40 to 90, weekdays from Tue Sep 1, 2026: between 80 and 85 to 82 on Mon Sep 28, then 74 on Thu Oct 1, 66 on Fri Oct 2 and 54 on Mon Oct 5" style="--t:${t}px">${grid}${ticks}${start}${paths}${marks}${end}</svg>`
}

export function health(): string {
  const rows = measures.map(m => `<tr><th scope="row">${m.name}</th><td class="num">${m.weight}</td><td class="num now${m.now < m.was ? ' down' : ''}">${m.now}</td><td class="num">${m.was}</td><td class="sum phone-only"><b>${m.now} of ${m.weight}</b> ${sep} was ${m.was}</td><td class="note phone-only hand">${m.note}</td><td class="reason">${m.reason}</td><td class="src"><span class="nowrap">${m.source}</span> ${sep} <span class="nowrap">${m.when}</span></td></tr>`).join('')
  const body = copy('Health · Mon Oct 5, 9:11 am', 'Down 28 points.', 'Every point explained.', 'Health is your scorecard, weighted your way. Each measure names its source and how fresh it is, so 54 reads as three causes, not a color.', at(100, 84, 552), 'step')
    + `<article class="card score-card place" style="${at(665, 22, 792)}"><header class="score-head"><h3>Cascade Freight</h3>${pill('red', '54 · At risk', 'risk-pill')}<p class="was">was 82 on Mon Sep 28</p><p class="card-sub">Enterprise ${sep} CSM Jordan Hale ${sep} $148,000 ARR ${sep} renews Thu Dec 31</p></header>`
    + `<table class="measures"><thead><tr><th scope="col">Measure</th><th scope="col">Weight</th><th scope="col">Now</th><th scope="col">Was</th><th scope="col" class="reason">Reason</th><th scope="col" class="src">Source</th></tr></thead><tbody>${rows}</tbody></table>`
    + `<p class="total"><b>54 of 100</b><span class="lead-sep"> ${sep}</span> was 82 ${sep} recalculated 9:11 am, when the change was recorded</p></article>`
    + measures.map((m, i) => `<p class="hand margin-note place" style="${at(1384, [178, 242, 302, 362][i])}" aria-hidden="true"><svg viewBox="0 0 34 14"><path d="M33 7H3m6-5L2 7l7 5"/></svg>${m.note}</p>`).join('')
    + cursor('Jordan', at(1172, 50))
    + `<article class="card trend-card place" style="${at(80, 532, 1377)}"><div class="trend-heads"><p><b>Buoy</b> ${sep} daily ${sep} Tue Sep 1 – Mon Oct 5, 2026</p><p>Health history starts the day you move in.</p></div>${history({ w: 1377, h: 262, phone: false })}${history({ w: 340, h: 240, phone: true })}`
    + `<div class="trend-foot"><p class="legend"><span>${dot('green')}Healthy 70+</span><span>${dot('amber')}Watch 60–69</span><span>${dot('red')}At risk below 60</span></p><p class="scorecard"><b>Scorecard:</b> Enterprise v3 ${sep} Usage 40 ${sep} Support 25 ${sep} Relationship 20 ${sep} Billing 15</p></div></article>`
    + spark(at(40, 470, 30, -40))
  return stage('health', 939, 'Down 28 points. Every point explained.', body)
}
