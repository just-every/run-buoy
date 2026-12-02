import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'
import firstRun from '../first-run.json'
import { auditIfChanged } from './audit-records'
import { DEFAULT_TASK_TIMING } from './settings'
import { insist, now, object, stmt, text } from './core'

export interface CompanyProfile {
 about?: string
 email?: string
 phone?: string
 website?: string
 offers: string[]
}

const installer = { kind: 'system', id: 'installer' } as const
export const firstRunContent = (firstRun as { content?: FirstRunContent }).content

const optional = (value: unknown, label: string, limit: number) =>
 value === undefined ? undefined : text(value, label, limit)

// The current checkout owns the public profile so data restores cannot publish it.
export function companyProfile(): CompanyProfile | null {
 const content = firstRunContent
 if (!content) return null
 const website = optional(content.website, 'Company website', 300)
 if (website && !/^https?:\/\//i.test(website)) throw new Error('The company website must use HTTP or HTTPS.')
 const offers = content.offers ?? []
 insist(Array.isArray(offers) && offers.length <= 50, 'Company offers must be a list of at most 50 entries.')
 return {
  about: optional(content.about, 'Company description', 500),
  email: optional(content.email, 'Company email', 254),
  phone: optional(content.phone, 'Company phone', 40),
  website,
  offers: offers.map(offer => text(object(offer).name, 'Product or service name', 160)),
 }
}

export async function applyFirstRun({ DB: db }: { DB: D1Database }, content: FirstRunContent) {
 if (typeof content.timeZone !== 'string') return
 const timeZone = new Intl.DateTimeFormat('en-US', {timeZone: content.timeZone}).resolvedOptions().timeZone
 await db.batch([
  stmt(db, "INSERT INTO buoy_settings(key,value,updated_by,updated_at) VALUES('tasks',?,?,?) ON CONFLICT(key) DO NOTHING",
   JSON.stringify({...DEFAULT_TASK_TIMING, timeZone}), 'system:installer', now()),
  auditIfChanged(db, installer, 'first_run.applied', 'tasks'),
 ])
}
