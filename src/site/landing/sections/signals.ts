// 09 SIGNALS · MON OCT 12 – WED OCT 21 (page-09): Juniper Labs filling its 250 seats on Monday ticks with 240 on
// Wed Oct 21, and NPS account by account from recorded scores with the Harbor Point detractor called back.
import { day, label, line, linear, n } from '../chart'
import { at, check, copy, cursor, dot, initials, sep, spark, stage } from '../parts'

const seats: [number, number][] = [[day(9, 7), 204], [day(9, 14), 207], [day(9, 21), 211], [day(9, 28), 215], [day(10, 5), 219], [day(10, 12), 226], [day(10, 19), 235], [day(10, 21), 240]]
const mondays = seats.slice(0, 7).map(([d]) => d)

function seatsChart({ w, h, t, phone }: { w: number; h: number; t: number; phone: boolean }): string {
  const x = linear(day(9, 7), day(10, 21), phone ? 46 : 74, w - (phone ? 30 : 62)), y = linear(200, 250, h - 34, 34)
  const axes = `<line x1="${x(day(9, 7)) - 14}" x2="${x(day(9, 7)) - 14}" y1="${y(250)}" y2="${y(200)}" class="ax-line"/><line x1="${x(day(9, 7)) - 14}" x2="${w - 10}" y1="${y(200)}" y2="${y(200)}" class="ax-line"/>`
    + [200, 250].map(v => `<text x="${x(day(9, 7)) - 22}" y="${n(y(v) + t * 0.35)}" text-anchor="end" class="ax">${v}</text>`).join('')
    + `<line x1="${x(day(9, 7)) - 14}" x2="${w - 10}" y1="${y(225)}" y2="${y(225)}" class="ninety"/><text x="${x(day(9, 7)) - 22}" y="${n(y(225) + t * 0.35)}" text-anchor="end" class="ax">${phone ? '225' : '225 · 90%'}</text>`
    + mondays.filter((_, i) => !phone || i % 2 === 0).map(d => `<line x1="${n(x(d))}" x2="${n(x(d))}" y1="${y(200)}" y2="${y(200) + 6}" class="ax-line"/><text x="${n(x(d))}" y="${y(200) + t * 1.6}" text-anchor="middle" class="ax">${label(d, false)}</text>`).join('')
  const path = `<path d="${line(seats.map(([d, v]) => [x(d), y(v)]))}" class="seat-line"/>`
  const points = seats.map(([d, v], i) => { const last = i === seats.length - 1; return `<circle cx="${n(x(d))}" cy="${n(y(v))}" r="${last ? 6 : 5}" class="${last ? 'sp green' : 'sp'}"/>${!phone || [0, 5, 7].includes(i) ? `<text x="${n(x(d) + (last ? (phone ? 4 : 8) : 0))}" y="${n(y(v) + (i === 6 && !phone ? 24 : -12))}" text-anchor="${last ? 'end' : 'middle'}" class="sv">${v}${last && !phone ? ' · Wed Oct 21' : ''}</text>` : ''}` }).join('')
  const flag = `<path d="M${n(x(day(10, 12)) - 26)} ${n(y(226) - 6)}v-22l14 6-14 6" class="flag"/>`
  return `<svg class="chart seats ${phone ? 'phone-only' : 'desk-only'}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Seats used of 250 each Monday from Sep 7: 204, 207, 211, 215, 219, then 226 on Mon Oct 12 above the 225 seat, 90% line, 235 on Mon Oct 19 and 240 on Wed Oct 21" style="--t:${t}px">${axes}${path}${flag}${points}</svg>`
}

export function signals(): string {
  // NPS is worked out one account at a time: name, responses, score from -100 to 100.
  const nps: [string, string, number][] = [['Juniper Labs', '3 responses', 67], ['Northfield Clinics', '2 responses', 50], ['Cascade Freight', '2 responses', 0], ['Harbor Point Distribution', '1 response', -100]]
  const score = (value: number) => value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0'
  const bar = (value: number) => `<span class="nps-bar" aria-hidden="true"><i class="${value < 0 ? 'det' : 'pro'}" style="left:${value < 0 ? 50 + value / 2 : 50}%;width:${Math.abs(value) / 2}%"></i></span>`
  const body = copy('Signals · Mon Oct 12 – Wed Oct 21', 'Growth spotted.', 'Detractor called.', 'Signals cut both ways. Juniper Labs filled its seats and an expansion opened; one unhappy NPS score, recorded by Maya, started a playbook.', at(0, 42, 1536), 'center')
    + `<article class="card signal juniper place" style="${at(68, 348, 720, -1.8)}"><h3 class="big-title">Juniper Labs</h3><p class="card-sub">Austin, TX ${sep} CSM Nina Castillo</p><p class="chart-title"><b>Seats used of 250</b> ${sep} weekly</p>`
    + `<div class="seats-wrap"><p class="signal-chip">Signal: utilization above 90% → Nina Castillo</p>${seatsChart({ w: 640, h: 230, t: 14.5, phone: false })}${seatsChart({ w: 340, h: 210, t: 13, phone: true })}</div>`
    + `<p class="adopt"><span class="people-icon" aria-hidden="true"></span><span><b>Active people</b> 219 → 240 since Mon Oct 5 ${sep} Segment</span></p>`
    + `<p class="expansion"><span class="check-disc">✓</span><span><b>96% of 250 seats used ${sep} expansion opened in Buoy ${sep} $36,000 expected ARR</b> ${sep} Wed Oct 21 ${sep} CSM Nina Castillo ${sep} CS-sourced</span></p>`
    + `<p class="said">${initials('NC', 'plum')}<span>“Their returns team joined; they asked for 50 more seats.”</span></p></article>`
    + `<article class="card signal survey place" style="${at(813, 348, 657, 1.8)}"><h3 class="big-title">Q4 relationship survey</h3><p class="card-sub">Scores recorded Thu Oct 1 – Fri Oct 16</p><p class="survey-sum">NPS for each account, from the responses you record</p>`
    + `<ul class="nps-accounts">${nps.map(([name, count, value]) => `<li><p><b>${name}</b><span>${count}</span></p>${bar(value)}<strong class="${value < 0 ? 'det' : ''}">${score(value)}</strong></li>`).join('')}</ul>`
    + `<div class="detractor"><p>${dot('red')}<span><b>New detractor</b> ${sep} Harbor Point Distribution ${sep} Savannah, GA ${sep} score 3 ${sep} recorded by Maya, Thu Oct 15, 2:48 pm</span></p></div>`
    + `<ol class="callback"><li><b>Playbook:</b> Detractor follow-up ${sep} started when the score was recorded ${check}</li><li><b>Theo Grant</b> called Fri Oct 16, 10:00 am ${check}</li><li>Report moved to 6:00 am ET ${check}</li><li class="done">Mon Oct 19: “Report was there at 6.” ${check}</li></ol></article>`
    + cursor('Maya', at(1330, 396))
    + spark(at(742, 318, 48, 0))
  return stage('signals', 999, 'Growth spotted. Detractor called.', body)
}
