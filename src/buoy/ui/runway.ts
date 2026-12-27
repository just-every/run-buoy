import { nextInvoiceCheck } from '../health';
import { band } from './band';
import { date, day, escape, healthLabel, money, pathId, pill } from './html';
import type { Account, State } from './types';

// The renewal runway: accounts as lanes on one time axis, each a ribbon in the
// band of its health today (the pill's band), solid to today and dashed ahead to
// its renewal flag. A projected change in health is a small marker on the
// ribbon, never a recolouring of it. Positions are
// percentages of the axis, written as one generated stylesheet the shell hashes
// into its CSP (no inline styles).
const DAY = 86_400_000;
const ms = (value: string) => Date.parse(value.slice(0, 10));
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const monthStart = (value: string) => `${value.slice(0, 7)}-01`;
function addMonths(value: string, months: number): string {
  const time = new Date(ms(monthStart(value)));
  time.setUTCMonth(time.getUTCMonth() + months, 1);
  return iso(time.getTime());
}
const later = (a: string, b: string) => a > b ? a : b;

export interface Axis { start: string; end: string; today: string }
/** From the first of this month (or up to two months back for a renewal already passed)
 * to the month after the last renewal: at least six months, at most eighteen. */
export function axisFor(accounts: Account[], today: string): Axis {
  const dates = [today, ...accounts.map(account => account.renewalDate)].sort();
  const start = monthStart(later(dates[0], addMonths(today, -2)));
  let end = later(addMonths(dates.at(-1)!, 1), addMonths(today, 6));
  if (end > addMonths(start, 18)) end = addMonths(start, 18);
  return { start, end, today };
}
/** "Q4 + Q1": the calendar quarters the axis covers. */
export function quarters(axis: Axis): string {
  const seen: string[] = [];
  for (let month = axis.start; month < axis.end; month = addMonths(month, 1)) {
    const quarter = `Q${Math.ceil(Number(month.slice(5, 7)) / 3)}`;
    if (!seen.includes(quarter)) seen.push(quarter);
  }
  return seen.join(' + ');
}

/** Generated placement rules: each positioned element gets its own class. */
export class Sheet {
  private rules: string[] = [];
  private count = 0;
  constructor(private axis: Axis) {}
  at(value: string): number {
    const span = ms(this.axis.end) - ms(this.axis.start);
    return Math.min(1, Math.max(0, (ms(value) - ms(this.axis.start)) / span)) * 100;
  }
  rule(body: string): string {
    const name = `x${this.count++}`;
    this.rules.push(`.rw .${name}{${body}}`);
    return name;
  }
  place(from: string, to?: string): string {
    const left = this.at(from);
    return this.rule(`left:${left.toFixed(3)}%${to ? `;width:${(this.at(to) - left).toFixed(3)}%` : ''}`);
  }
  get css(): string { return this.rules.join(''); }
}

const tints = ['plum', 'teal', 'blue', 'green', 'amber'];
const tint = (id: string) => tints[[...id].reduce((sum, character) => sum + character.charCodeAt(0), 0) % tints.length];
const initials = (name: string) => name.split(/\s+/).filter(word => /^[A-Za-z0-9]/.test(word)).slice(0, 2).map(word => word[0].toUpperCase()).join('');

const shift = (value: string, days: number) => iso(ms(value) + days * DAY);
/** Explain each projected band change from the evidence we have today. */
function turns(account: Account) {
  const reasons = new Map<string, string[]>(), add = (at: string, reason: string) => reasons.set(at, [...reasons.get(at) ?? [], reason]);
  const {billing} = account;
  const checkOn = nextInvoiceCheck(billing, account.health.evaluatedOn);
  if (billing && checkOn) add(checkOn, `Check billing for the balance observed ${date(billing.observedAt)}, due ${date(billing.dueDate)}`);
  for (const kind of ['billing', 'support'] as const) {
    const observation = account[kind], days = account.health.evidence.find(item => item.kind === kind)?.staleAfterDays;
    if (observation && days !== undefined) add(shift(observation.observedAt, days + 1), `${kind === 'billing' ? 'Billing' : 'Support'} evidence from ${date(observation.observedAt.slice(0, 10))} is older than ${days} days`);
  }
  const sentiment = account.health.sentiment;
  if (sentiment && !sentiment.expired) add(shift(sentiment.expiresOn, 1), `CSM sentiment counted through ${date(sentiment.expiresOn)} expires`);
  return account.outlook.slice(1).map(segment => ({ at: segment.from, status: segment.status, checkBilling: segment.from === checkOn, reasons: reasons.get(segment.from) ?? [] }));
}

function lane(account: Account, sheet: Sheet, axis: Axis, open: boolean, openHref: string, picklist?: string): string {
  const today = axis.today, href = `/app/accounts/${pathId(account.id)}`, status = account.health.status;
  const marks: string[] = [], said: string[] = [];
  if (account.renewalDate > axis.start) {
    const past = today < account.renewalDate ? today : account.renewalDate;
    if (past > axis.start) marks.push(`<i class="rw-ribbon past ${status}${past === account.renewalDate ? ' ends' : ''} ${sheet.place(axis.start, past)}" aria-hidden="true"></i>`);
    if (account.renewalDate > today) marks.push(`<i class="rw-ribbon ahead ${status}${today <= axis.start ? ' starts' : ''} ${sheet.place(later(today, axis.start), account.renewalDate)}" aria-hidden="true"></i>`);
  }
  for (const turn of turns(account)) {
    const text = `${day(turn.at)}: ${[...turn.reasons, `health would read ${healthLabel(turn.status)} until newer evidence is recorded`].join('; ')}.`;
    said.push(text);
    const label = turn.checkBilling ? 'Check billing' : turn.reasons.some(reason => reason.includes('evidence')) ? 'Stale' : 'Expires';
    marks.push(`<span class="rw-turn ${sheet.place(turn.at)}" tabindex="0" role="note" aria-label="${escape(`${account.name}, ${text}`)}"><span class="rw-tip" aria-hidden="true"><b>${label} ${day(turn.at)}</b> ${text.slice(text.indexOf(':') + 2)}</span></span>`);
  }
  const inNotice = account.noticeDate !== null && account.noticeDate < today && account.renewalDate >= today;
  const notice = sheet.place(account.noticeDate ?? account.renewalDate);
  marks.push(`${account.noticeDate ? `<i class="rw-notice ${notice}" aria-hidden="true"></i>` : ''}<span class="rw-days ${notice}" aria-hidden="true">${account.noticeDays === null ? 'Notice period not confirmed' : inNotice ? 'In notice' : `${escape(account.noticeDays)}d notice`}</span>`);
  const flag = sheet.place(account.renewalDate);
  marks.push(`<i class="rw-flag ${status} ${flag}" aria-hidden="true"></i><span class="rw-date ${flag}" aria-hidden="true">${day(account.renewalDate)}</span>`);
  const label = `${escape(account.name)}: ${healthLabel(status)}, ${account.renewalDate < today ? 'ended' : 'renews'} ${day(account.renewalDate)}, ${account.noticeDate ? `notice ${day(account.noticeDate)}` : 'notice period not confirmed'}. ${escape(account.health.reasons.join('; '))}${said.length ? `. Evidence ahead: ${escape(said.join(' '))}` : '.'}`;
  const link = `<a class="rw-name" href="${href}">${escape(account.name)}</a>`;
  const name = picklist ? `<div class="rw-account-name">${link}<span class="rw-picklist">${escape(picklist)}</span></div>` : link;
  return `<div class="rw-row"><div class="rw-who"><span class="rw-initials ${tint(account.id)}" aria-hidden="true">${escape(initials(account.name))}</span>${name}<span class="rw-money">${account.billing ? money(account.billing.totalMinor, account.billing.currency) : '<span class="rw-none">No invoice</span>'}</span>${pill(status)}<a class="rw-open" data-tooltip="${open ? 'Close account' : 'Open account'}" href="${openHref}" aria-expanded="${open}" aria-label="${open ? 'Close' : 'Open'} ${escape(account.name)} on the runway">${open ? '−' : '+'}</a></div><div class="rw-track"><span class="sr-only">${label}</span><div class="rw-axis">${marks.join('')}</div></div></div>`;
}

function header(axis: Axis, sheet: Sheet, count: number): string {
  const months: string[] = [], weeks: string[] = [];
  for (let month = axis.start; month < axis.end; month = addMonths(month, 1)) {
    const name = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(ms(month))).toUpperCase();
    months.push(`<span class="rw-month ${sheet.place(month, addMonths(month, 1))}">${escape(name)}</span>`);
  }
  // Week ticks fall on Mondays, labelled with the day of the month under its month.
  let monday = ms(axis.start);
  while (new Date(monday).getUTCDay() !== 1) monday += DAY;
  for (; monday < ms(axis.end); monday += 7 * DAY) weeks.push(`<span class="rw-week ${sheet.place(iso(monday))}">${new Date(monday).getUTCDate()}</span>`);
  const today = sheet.place(axis.today);
  return `<div class="rw-head"><div class="rw-cols"><span>Account (${count})</span><span>Invoice</span><span>Health</span></div><div class="rw-scale"><div class="rw-axis"><p class="rw-today ${today}"><strong>Today</strong> ${day(axis.today)}</p>${months.join('')}${weeks.join('')}</div></div></div>`;
}

/** The visual runway's data in reading order, including projected changes. */
function textTable(accounts: Account[], labels: Map<string, string>): string {
  const rows = accounts.map(account => {
    const changes = turns(account).map(turn => `<li><time datetime="${escape(turn.at)}">${date(turn.at)}</time>: ${escape([...turn.reasons, `health would read ${healthLabel(turn.status)} until newer evidence is recorded`].join('; '))}</li>`).join('');
    const sources = account.health.evidence.map(item => `${item.kind}: ${item.missing ? 'missing' : item.stale ? 'stale' : 'current'}`).join('; ');
    const picklist = labels.get(account.id);
    return `<tr><th scope="row">${escape(account.name)}${picklist ? `<br>${escape(picklist)}` : ''}</th><td>${account.billing ? money(account.billing.totalMinor, account.billing.currency) : 'No invoice'}</td><td>${healthLabel(account.health.status)}. ${escape(account.health.reasons.join('; '))}</td><td><time datetime="${escape(account.renewalDate)}">${date(account.renewalDate)}</time></td><td>${account.noticeDate ? `<time datetime="${escape(account.noticeDate)}">${date(account.noticeDate)}</time> (${account.noticeDays} days)` : 'Notice period not confirmed; the deadline may be earlier than the renewal date'}</td><td>${escape(sources)}${changes ? `<ul>${changes}</ul>` : '; no projected health changes before renewal'}</td></tr>`;
  }).join('');
  return `<div class="sr-only"><table><caption>Renewal runway data</caption><thead><tr>${['Account', 'Invoice', 'Health and reasons', 'Renewal date', 'Notice date', 'Evidence and projected changes'].map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

export interface RunwayView { html: string; css: string }
/** `open` names the one account expanded in place; by default the first at risk. */
export function runway(state: State, accounts: Account[], today: string, open: string | null | undefined, self = '/app', empty = ''): RunwayView {
  const axis = axisFor(accounts, today), sheet = new Sheet(axis);
  const openId = open === undefined ? accounts.find(account => account.health.status === 'at-risk')?.id : open;
  const rule = sheet.place(today);
  const picklist = state.accountPicklist;
  const labels = new Map(picklist ? Object.entries(picklist.values).map(([id, value]) => [id, `${picklist.label}: ${value}`]) : []);
  const lanes = accounts.map(account => {
    const isOpen = account.id === openId;
    const toggle = `${self}?open=${isOpen ? 'none' : encodeURIComponent(account.id)}#lane-${pathId(account.id)}`;
    const inNotice = account.noticeDate !== null && account.noticeDate < today && account.renewalDate >= today;
    return `<li class="rw-lane ${account.health.status}${isOpen ? ' is-open' : ''}${inNotice ? ' in-notice' : ''}" id="lane-${escape(account.id)}">${lane(account, sheet, axis, isOpen, toggle, labels.get(account.id))}${isOpen ? band(state, account, sheet, today) : ''}</li>`;
  }).join('');
  const html = `<section class="rw" id="accounts" aria-label="Renewal runway">${textTable(accounts, labels)}<div class="rw-scroll" data-scroll-x role="region" tabindex="0" aria-label="Runway, scrolls sideways"><div class="rw-inner">${header(axis, sheet, accounts.length)}<div class="rw-body"><div class="rw-rules" aria-hidden="true"><div class="rw-axis"><i class="rw-rule ${rule}"></i></div></div>${accounts.length ? `<ol class="rw-lanes">${lanes}</ol>` : empty}</div></div></div></section>`;
  return { html, css: sheet.css };
}

