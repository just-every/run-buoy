import type { Json, ParsedRecord } from '../../modules/import-kit/src/types.ts'
import { parseAccount, type ImportedAccount } from '../imports/validation'
import { KIND } from '../imports/source'
import { migrationTarget } from './source'
import { companyKey, exportTables, gainRows, personKey, rejectedRow, validateTables, type GainsightRow } from './gainsight-tables'

export const GAINSIGHT_PERSON = 'gainsight-person'
export const companyFields = {
  GSID: 'Source company ID',
  Name: 'Account name',
  'Renewal Date': 'Renewal date',
  'Notice Days': 'Notice period (days)',
  'Renewal Evidence': 'Renewal evidence reference',
}

export function gainsightAccount(company: GainsightRow, sourceId: string) {
  const missing = Object.keys(companyFields).filter(field => !Object.hasOwn(company, field))
  if (missing.length) throw new Error('Missing required CSV columns: ' + missing.join(', ') + '.')
  if (Object.hasOwn(company, 'Status') && company.Status.toLowerCase() !== 'active') {
    throw new Error('Buoy cannot retain this Company status in its active renewal portfolio.')
  }
  const noticeDays = company['Notice Days'].trim()
  if (!/^\d+$/.test(noticeDays)) throw new Error('Notice Days must be a nonnegative whole number.')
  return parseAccount({
    id: migrationTarget('gainsight', sourceId),
    name: company.Name,
    renewalDate: company['Renewal Date'].trim(),
    noticeDays: Number(noticeDays),
    renewalEvidence: company['Renewal Evidence'],
    billing: null,
    support: null,
  })
}

export interface GainsightCompanyEvidence {
  company: GainsightRow
  timeline: GainsightRow[]
}
export interface GainsightContact {
  name: string
  person: GainsightRow
  memberships: { accountId: string; active: boolean; original: GainsightRow }[]
}
type ReportIssue = { field: string; reason: string }
type BundlePayload = {
  entity: string; row: GainsightRow; reason?: string; sourceId?: string
  account?: ImportedAccount; contact?: GainsightContact; issues?: ReportIssue[]
}
export type GainsightBundlePayload = BundlePayload

const externalOnly: Record<string, string> = {
  User: 'A Gainsight User row does not establish equivalent Buoy sign-in, license or permissions. No operator was created.',
  'Call To Action': 'A Gainsight CTA does not establish Buoy approval, assignment or reminder authority.',
  'Success Plan': 'The export does not establish native plan history or verified customer sharing grants.',
  Playbook: 'The export does not establish a native approved playbook or execution authority.',
  'Cockpit Template': 'Template and playbook references do not establish approved Buoy work, including for active templates.',
}

export function gainsightBundleRecords(text: string): ParsedRecord[] {
  const tables = exportTables(text)
  const tablesByEntity = new Map(tables.map(table => [table.entity, gainRows(table)]))
  const totalRows = [...tablesByEntity.values()].reduce((sum, rows) => sum + rows.length, 0)
  if (totalRows > 2100) throw new Error('Gainsight package exceeds 2100 CSV data rows.')
  validateTables(tables)
  const records: ParsedRecord[] = []
  const companies = new Map<string, ImportedAccount & { migrationGainsight: GainsightCompanyEvidence }>()
  const contacts = new Map<string, GainsightContact>()
  const companyIssues = new Map<string, ReportIssue[]>()
  const activeLinks = new Set<string>()
  const reject = (entity: string, item: ReturnType<typeof gainRows>[number], reason: string) => {
    const record = rejectedRow(entity, item, reason)
    records.push({ ...record, payload: { ...(record.payload as object), entity } as Json })
  }
  for (const entity of ['Company', 'Person', 'Company Person', 'Activity Timeline']) {
    for (const item of tablesByEntity.get(entity) ?? []) {
      const { row, id, reason, pointer } = item
      try {
        if (reason) throw new Error(reason)
        if (entity === 'Company') {
          const account = { ...gainsightAccount(row, id), migrationGainsight: { company: row, timeline: [] } }
          companies.set(id, account)
          const issues: ReportIssue[] = []
          companyIssues.set(id, issues)
          records.push({ kind: KIND, sourceId: id, pointer, payload: { entity, row, account, issues } as unknown as Json })
        } else if (entity === 'Person') {
          const name = row.Name?.trim()
          if (!name || name.length > 200 || /[\u0000-\u001f]/.test(name)) throw new Error('Person Name is required and must fit the native contact name.')
          const contact: GainsightContact = { name, person: row, memberships: [] }
          contacts.set(id, contact)
          records.push({ kind: GAINSIGHT_PERSON, sourceId: id, pointer, payload: { entity, row, contact } as unknown as Json })
        } else {
          const account = companies.get(row[companyKey])
          if (!account) throw new Error('Company ID does not identify a carried Company in this export.')
          if (entity === 'Company Person') {
            const contact = contacts.get(row[personKey])
            if (!contact) throw new Error('Person ID does not identify a carried Person in this export.')
            const active = row.Active?.toLowerCase()
            if (active !== 'true' && active !== 'false') throw new Error('Company Person Active must be true or false.')
            const pair = JSON.stringify([row[personKey], account.id])
            if (active === 'true' && activeLinks.has(pair)) throw new Error('More than one active association names this Person and Company.')
            if (active === 'true') activeLinks.add(pair)
            contact.memberships.push({ accountId: account.id, active: active === 'true', original: row })
          } else {
            if (!row.Subject?.trim() || !row['Activity Date']?.trim()) throw new Error('Timeline Subject and Activity Date are required.')
            if (row.Source !== 'Company') throw new Error('Only Company Timeline activity maps to account history; other contexts require their own mapping.')
            account.migrationGainsight.timeline.push(row)
            if (row['Attachment Link']) companyIssues.get(row[companyKey])!.push({
              field: entity + ' ' + id + ' / Attachment Link',
              reason: 'Only the original reference is available. No attachment bytes were exported or fetched.',
            })
          }
        }
      } catch (error) {
        reject(entity, item, error instanceof Error ? error.message : 'Invalid Gainsight row.')
      }
    }
  }
  const supported = new Set(['Company', 'Person', 'Company Person', 'Activity Timeline'])
  for (const [entity, rows] of tablesByEntity) {
    if (supported.has(entity)) continue
    for (const item of rows) reject(entity, item,
      item.reason || (Object.hasOwn(externalOnly, entity) ? externalOnly[entity] : 'Buoy has no native mapping for this Gainsight dataset.'))
  }
  return records
}

export function gainsightEntityCounts(payloads: BundlePayload[]) {
  const entities: Record<string, { input: number; carried: number; rejected: number }> = Object.create(null)
  const add = (entity: string, count: number, rejected = false) => {
    if (!count) return
    const totals = entities[entity] ??= { input: 0, carried: 0, rejected: 0 }
    totals.input += count
    if (rejected) totals.rejected += count
    else totals.carried += count
  }
  for (const {entity, reason, account, contact} of payloads) {
    add(entity, 1, !!reason)
    add('Company Person', contact?.memberships.length ?? 0)
    add('Activity Timeline', account?.migrationGainsight?.timeline.length ?? 0)
  }
  return entities
}
