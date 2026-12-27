import {communicationHealth,type CommunicationImage} from './ai/communication-health'
import {applyStripeHealth,type StripeEvidence} from './billing-evidence'
import type {ScorecardHealth} from './scorecard-health'
import {scorecardProjectionDates,weightedHealth} from './scorecard-health'
import {applyConsumerHealth,type ConsumerEvaluation} from './adoption/consumers-model'
import { usDay } from './core'
import { subscriptionRisks, type Subscription } from './subscription'
import { majorAmount } from './currencies'
import { DEFAULT_STALENESS, observationIsStale, type Staleness } from './settings'
// Adapted from Nectar receivables.ts BALANCE_SQL at c76a60ccffa39cc1a207b52c152bda16d6d7b1df.
// Only payments allocated to this invoice reduce the evidence balance.
export const HEALTH_INTERPRETATION = 'Health describes recorded evidence; it is not a churn prediction or proof of causation.'
export const NO_RISK_SIGNAL = 'Current billing and support snapshots show no defined risk signal.'
export const NOTICE_UNCONFIRMED = 'Notice period not confirmed on the account. The notice deadline may be earlier than the renewal date.'
export interface Account {
 migrationJourneys?:import('./migrate/churnzero-journeys').PausedJourneyDraft[];
 migrationHealth?:import('./migrate/churnzero-health').MigrationHealth;
 moveIn?:import('./migrate/carried').MoveInRecord;
 id: string; name: string; renewalDate: string; noticeDays: number | null; renewalEvidence: string;
 billing: null | {observedAt: string; reference: string; currency: string; totalMinor: number; creditsMinor: number; allocatedMinor: number; dueDate: string; failedPayment?: {on: string; reason: string}};
 subscription?: Subscription;
 support: null | {observedAt: string; reference: string; openTickets: number; urgentTickets: number};
}
export interface Sentiment { rating: 'red' | 'amber' | 'green'; reason: string; recordedBy: string; recordedAt: string; expiresOn: string }
// HEALTH-002: native health treats red sentiment as risk and names expired
// judgment as missing. A numeric card can explicitly weight current sentiment;
// after expiry its configured missing policy applies to that contribution.
function judgment(sentiment: Sentiment | null, today: string) {
 if (!sentiment) return null
 const by = sentiment.recordedBy.split(':').slice(2).join(':') || 'A team member', expired = today > sentiment.expiresOn
 const rating = sentiment.rating[0].toUpperCase() + sentiment.rating.slice(1)
 return {...sentiment, by, expired, line: expired
  ? `CSM sentiment from ${by} expired after ${usDay(sentiment.expiresOn)}; the sentiment measure is missing until someone records a new rating.`
  : `${rating} CSM sentiment — ${by}’s judgment, not source data, counting through ${usDay(sentiment.expiresOn)}: ${sentiment.reason}`}
}
/** The due day is inclusive. Time can make a new observation necessary,
 * but only the source can show a balance after the due day. */
export function invoiceBalance(billing: NonNullable<Account['billing']>, today: string) {
 const {reference, currency, observedAt, dueDate} = billing
 const balanceMinor = billing.totalMinor - billing.creditsMinor - billing.allocatedMinor
 const status = balanceMinor === 0 ? 'no-balance' : today <= dueDate ? 'open'
  : observedAt > dueDate ? 'overdue' : 'check-billing'
 return {reference, currency, balanceMinor, observedAt, dueDate, status} as const
}
/** Keep a request for evidence separate from risks, even under a published scorecard. */
export function billingRisks({billing, subscription}: Account, today: string) {
 const invoice = billing && invoiceBalance(billing, today)
 const reasons: string[] = []
 let check: string | null = null
 if (invoice && invoice.balanceMinor > 0) {
  const {currency, balanceMinor, observedAt, dueDate, reference, status} = invoice
  const open = `${currency} ${majorAmount(balanceMinor, currency)}`
  if (billing?.failedPayment) reasons.push(`Payment failed ${usDay(billing.failedPayment.on)} (${billing.failedPayment.reason}): ${open} open in ${reference} as of ${observedAt}, due ${dueDate}.`)
  if (status === 'overdue') reasons.push(observedAt === today ? `${open} overdue in ${reference}.`
   : `${open} was overdue as of ${observedAt} (due ${dueDate}) in ${reference}.`)
  if (status === 'check-billing') check = `Check billing. The last observation on ${observedAt} showed ${open} open, due ${dueDate} (${reference}).`
 }
 return {invoice, check, invoiceReasons: reasons, risks: [...reasons, ...subscriptionRisks(subscription)]}
}
// DATA-001: evidence is stale when its observation date is more than the source
// kind's threshold in whole UTC days before today. Every observation is a manual snapshot today.
export function assessHealth(account: Account, today = new Date().toISOString().slice(0, 10), sentiment: Sentiment | null = null, limits: Staleness = DEFAULT_STALENESS, adoption: ConsumerEvaluation[] = [], scorecard?:ScorecardHealth, stripe?:StripeEvidence,communications?:CommunicationImage) {
 const reasons: string[] = [], gaps: string[] = [], judged = judgment(sentiment, today)
 const evidence = (['billing', 'support'] as const).map(kind => {
  const observation = account[kind], staleAfterDays = kind === 'billing' ? limits.billingDays : limits.supportDays
  return {kind, sourceSystem: observation ? 'manual' : null, staleAfterDays, missing: !observation, stale: !!observation && observationIsStale(observation.observedAt, today, staleAfterDays)}
 })
 if (!account.billing) gaps.push('Billing evidence is missing.')
 else {
  if (evidence[0].stale) gaps.push(`Billing evidence is older than ${limits.billingDays} days.`)
 }
 const billing = billingRisks(account, today)
 reasons.push(...billing.risks)
 if (billing.check) gaps.push(billing.check)
 if (account.subscription && observationIsStale(account.subscription.observedAt, today, limits.billingDays)) gaps.push(`Subscription evidence is older than ${limits.billingDays} days.`)
 if (!account.support) gaps.push('Support evidence is missing.')
 else {
  if (evidence[1].stale) gaps.push(`Support evidence is older than ${limits.supportDays} days.`)
  if (account.support.urgentTickets > 0) reasons.push(`${account.support.urgentTickets} urgent open support ticket(s) in ${account.support.reference}.`)
 }
 const evidenceRisk = reasons.length > 0
 if (judged && !judged.expired && judged.rating === 'red') reasons.push(judged.line)
 const notes = [...(judged && (judged.expired || judged.rating !== 'red') ? [judged.line] : []), ...(account.noticeDays === null ? [NOTICE_UNCONFIRMED] : [])]
 const weighted = weightedHealth(applyStripeHealth({ interpretation: HEALTH_INTERPRETATION, evaluatedOn: today, status: reasons.length ? 'at-risk' : gaps.length ? 'unknown' : 'healthy', reasons: [...reasons, ...gaps, ...(!evidenceRisk && !gaps.length ? [NO_RISK_SIGNAL] : []), ...notes],
  evidence, sentiment: judged && {rating: judged.rating, reason: judged.reason, by: judged.by, recordedAt: judged.recordedAt, expiresOn: judged.expiresOn, expired: judged.expired} }, stripe, today, !!billing.check), scorecard)
 const result = communicationHealth(applyConsumerHealth(weighted, adoption), communications, account.id)
 // Only the notification job needs the risk inputs. Keep them off public health reads.
 return {result, billing, reasons, stripe, card: weighted.scorecard}
}
export function health(...args: Parameters<typeof assessHealth>) {
 return assessHealth(...args).result
}
// Adapted from Locket's confirmed-term deadline path. Calendar dates use UTC
// arithmetic, never browser-local parsing; no billing period implies renewal.
export function noticeDate(account: Pick<Account,'renewalDate'|'noticeDays'>) {
 if (account.noticeDays === null) return null
 return new Date(Date.parse(account.renewalDate) - account.noticeDays * 86400000).toISOString().slice(0, 10)
}
// The runway's health along a lane: today's band, then each day before renewal on
// which a balance needs checking, evidence turns stale or a judgment expires. It projects forward
// for billing/support and sentiment. Adoption measures retain today’s observed
// values here; no future activity is forecast or historical state invented.
const DAY = 86400000
const shift = (value: string, days: number) => new Date(Date.parse(value.slice(0, 10)) + days * DAY).toISOString().slice(0, 10)
export function nextInvoiceCheck(billing: Account['billing'], today: string) {
 return billing && invoiceBalance(billing, today).status === 'open' ? shift(billing.dueDate, 1) : null
}
export function outlook(account: Account, today: string, sentiment: Sentiment | null = null, limits: Staleness = DEFAULT_STALENESS, adoption: ConsumerEvaluation[] = [], scorecard?:ScorecardHealth, stripe?:StripeEvidence,communications?:CommunicationImage) {
 const turns = [nextInvoiceCheck(account.billing, today), stripe?.observedAt&&shift(stripe.observedAt,stripe.staleDays+1),account.billing && shift(account.billing.observedAt, limits.billingDays + 1), account.subscription && shift(account.subscription.observedAt, limits.billingDays + 1), account.support && shift(account.support.observedAt, limits.supportDays + 1), sentiment && shift(sentiment.expiresOn, 1),...scorecardProjectionDates(scorecard)]
 const days = [...new Set([today, ...turns.filter((day): day is string => !!day && day > today && day < account.renewalDate)])].sort()
 const segments: {from: string; status: string}[] = []
 for (const day of days) {
  const status = health(account, day, sentiment, limits, adoption, scorecard, stripe,communications).status
  if (segments.at(-1)?.status !== status) segments.push({from: day, status})
 }
 return segments
}
