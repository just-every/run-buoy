import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'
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
const profileKey = 'company-profile'

export async function companyProfile(db: D1Database): Promise<CompanyProfile | null> {
 const row = await stmt(db, 'SELECT value FROM buoy_settings WHERE key=?', profileKey).first<{value: string}>()
 return row ? JSON.parse(row.value) : null
}

const optional = (value: unknown, label: string, limit: number) =>
 value === undefined ? undefined : text(value, label, limit)

export async function applyFirstRun({ DB: db }: { DB: D1Database }, content: FirstRunContent) {
 const website = optional(content.website, 'Company website', 300)
 if (website && !/^https?:\/\//i.test(website)) throw new Error('The company website must use HTTP or HTTPS.')
 const offers = content.offers ?? []
 insist(Array.isArray(offers) && offers.length <= 50, 'Company offers must be a list of at most 50 entries.')
 const profile: CompanyProfile = {
  about: optional(content.about, 'Company description', 500),
  email: optional(content.email, 'Company email', 254),
  phone: optional(content.phone, 'Company phone', 40),
  website,
  offers: offers.map(offer => text(object(offer).name, 'Product or service name', 160)),
 }
 const at = now()
 const insert = (key: string, value: unknown) => stmt(db,
  'INSERT INTO buoy_settings(key,value,updated_by,updated_at) VALUES(?,?,?,?) ON CONFLICT(key) DO NOTHING',
  key, JSON.stringify(value), 'system:installer', at)
 const statements = [
  insert(profileKey, profile),
  auditIfChanged(db, installer, 'first_run.applied', profileKey),
 ]
 if (typeof content.timeZone === 'string') {
  const timeZone = new Intl.DateTimeFormat('en-US', {timeZone: content.timeZone}).resolvedOptions().timeZone
  statements.push(
   insert('tasks', {...DEFAULT_TASK_TIMING, timeZone}),
   auditIfChanged(db, installer, 'first_run.applied', 'tasks'),
  )
 }
 await db.batch(statements)
}
