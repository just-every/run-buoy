// 04 ALERT · MON OCT 5, 10:00 AM (page-04): one "54 · At risk" chip on a dotted connector to the one notice it becomes,
// an unread item in the account owner's Buoy inbox with the reasons behind it. The hourly job writes it.
import { at, check, copy, cursor, initials, links, mark, spark, stage, dot, sep } from '../parts'

const reasons = ['Champion Dana Ruiz left', 'Weekly active users down 38%', '3 urgent support tickets']

export function alert(): string {
  const body = copy('Alert · Mon Oct 5, 10:00 am', 'One alert,', 'to the account’s owner.', 'Within the hour the drop was in Jordan’s Buoy inbox, with the reasons behind it.', at(0, 46, 1536), 'center')
    + `<p class="pill red alert-chip place" style="${at(678, 346)}">${dot('red')}<span>54 ${sep} At risk</span></p>`
    + `<article class="card inbox place" style="${at(388, 432, 760, -0.8)}"><header class="inbox-head">${initials('JH', 'green')}<div><h3 class="inbox-title">Your inbox</h3><p class="card-sub">Jordan Hale ${sep} CSM</p></div><span class="pill plum unread">Unread</span></header>`
    + `<div class="notice">${mark('notice-mark')}<div><p class="notice-head"><b>Signal ${sep} Account at risk</b><span class="time">Mon Oct 5, 10:00 am</span></p>`
    + `<ul class="notice-reasons">${reasons.map(reason => `<li>${dot('red')}<span>${reason}</span></li>`).join('')}</ul>`
    + `<p class="notice-account"><span>Cascade Freight</span> <span aria-hidden="true">→</span></p></div></div>`
    + `<p class="inbox-foot">${check} Email too, once you connect your own mail service.</p></article>`
    + `<p class="hand alert-note left place desk-only" style="${at(150, 560, 190)}" aria-hidden="true">no one had to go looking</p>`
    + `<p class="hand alert-note right place desk-only" style="${at(1190, 650, 200)}" aria-hidden="true">the why comes with it</p>`
    + cursor('Jordan', at(1010, 706))
    + spark(at(1182, 420, 34, 60)) + spark(at(332, 700, 30, -70))
    + links('alert', 1536, 900, ['M770 398L770 424', 'M248 624C262 668 310 680 376 672', 'M1262 632C1248 590 1212 580 1160 586'])
  return stage('alert', 900, 'One alert, to the account’s owner.', body)
}
