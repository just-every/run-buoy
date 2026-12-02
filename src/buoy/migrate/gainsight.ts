import type { ImportDoorRawSource } from '../../modules/import-kit/src/door/types.ts'
import type { Json, ParsedRecord } from '../../modules/import-kit/src/types.ts'
import { KIND } from '../imports/source'
import { GAINSIGHT_PERSON, companyFields, gainsightAccount, gainsightBundleRecords, gainsightEntityCounts, type GainsightBundlePayload } from './gainsight-bundle'
import { companyKey, personKey } from './gainsight-tables'
import { csvRows } from './csv'
import { migrationTarget } from './source'

const requiredHeaders = Object.keys(companyFields)
const rejectedKind = 'migration-rejected'
type CompanyRow = {
  company: Record<string, string>
  extraCells: string[]
  reason: string
}

export function gainsightSourceTargets(record: Pick<ParsedRecord, 'kind' | 'sourceId' | 'payload'>) {
  if (!record.payload || typeof record.payload !== 'object' || Array.isArray(record.payload)) return []
  const payload = record.payload as unknown as GainsightBundlePayload
  if (!payload.entity) return record.kind === KIND && 'company' in payload ? [{ kind: KIND, id: migrationTarget('gainsight', record.sourceId) }] : []
  if (!payload.row || typeof payload.row !== 'object') return []
  const id = payload.sourceId || record.sourceId
  const targets: {kind: string; id: string}[] = []
  if (payload.entity === 'Company' && id) targets.push({ kind: KIND, id: migrationTarget('gainsight', id) })
  if (payload.row[companyKey]) targets.push({ kind: KIND, id: migrationTarget('gainsight', payload.row[companyKey]) })
  if (payload.entity === 'Person' && id) targets.push({ kind: GAINSIGHT_PERSON, id: migrationTarget('gainsight', GAINSIGHT_PERSON + ':' + id) })
  if (payload.row[personKey]) targets.push({ kind: GAINSIGHT_PERSON, id: migrationTarget('gainsight', GAINSIGHT_PERSON + ':' + payload.row[personKey]) })
  for (const member of payload.contact?.memberships ?? []) targets.push({ kind: KIND, id: member.accountId })
  return targets
}

export const gainsightCompanies: ImportDoorRawSource = {
  format: 'raw',
  readRaw({ bytes }) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (text.trimStart().startsWith('{')) return gainsightBundleRecords(text)
    const [header, ...rows] = csvRows(text)
    const missing = requiredHeaders.filter(field => !header.includes(field))
    const idColumn = header.indexOf('GSID')
    const companies = new Map<string, { rows: number[]; payload: CompanyRow & { duplicates?: CompanyRow[] } }>()
    const records: ParsedRecord[] = []
    rows.forEach((row, index) => {
      const line = index + 2
      const id = row[idColumn] ?? ''
      const validId = !!id.trim() && id.length <= 200 && !/[\u0000-\u001f\u007f]/.test(id)
      let reason = ''
      if (missing.length) reason = 'Missing required CSV columns: ' + missing.join(', ') + '.'
      else if (row.length !== header.length) reason = 'CSV row has a different number of columns from its header.'
      else if (!validId) reason = 'GSID must be nonempty text of at most 200 characters without control characters.'
      const company = Object.fromEntries(header.map((field, i) => [field, row[i] ?? '']))
      const payload = { company, extraCells: row.slice(header.length), reason }
      // Keep one identity per GSID so erasure can follow rejected records too.
      // The raw reader checks all cells, including those in duplicated rows.
      if (validId) {
        const previous = companies.get(id)
        if (previous) {
          previous.rows.push(line)
          const duplicates = previous.payload.duplicates ??= []
          duplicates.push(payload)
          return
        }
        companies.set(id, { rows: [line], payload })
      }
      records.push({
        kind: validId ? KIND : rejectedKind,
        sourceId: validId ? id : 'row-' + line,
        payload,
        pointer: '/csv/rows/' + line,
      })
    })
    for (const { rows, payload } of companies.values()) {
      if (rows.length > 1) payload.reason = `Duplicate GSID in CSV records ${rows.join(', ')}. Every occurrence is rejected.`
    }
    return records
  },
  sourceTargets(records) {
    return records.flatMap(gainsightSourceTargets)
  },
  describePreview(source): Record<string, Json> {
    const first = source.records[0].payload as CompanyRow | GainsightBundlePayload
    if ('entity' in first) return {
      fieldMappings: companyFields, unmappedColumns: [],
      entities: gainsightEntityCounts(source.records.map(record => record.payload as unknown as GainsightBundlePayload)),
    }
    const columns = Object.keys(first.company)
    return {
      fieldMappings: Object.fromEntries(Object.entries(companyFields).filter(([field]) => columns.includes(field))),
      unmappedColumns: columns.filter(field => !Object.hasOwn(companyFields, field)),
    }
  },
  mapping: {
    version: 'gainsight-companies-v1',
    map(record) {
      const payload = record.payload as CompanyRow | GainsightBundlePayload
      if (payload.reason) return { effects: [], rejection: payload.reason }
      if ('entity' in payload) {
        if (payload.contact) {
          const accountIds = payload.contact.memberships.filter(member => member.active).map(member => member.accountId).sort()
          return { effects: [{
            targetKind: GAINSIGHT_PERSON,
            targetId: migrationTarget('gainsight', GAINSIGHT_PERSON + ':' + record.sourceId),
            value: { ...payload.contact, accountIds } as unknown as Json,
          }] }
        }
        if (payload.account) return { effects: [{ targetKind: KIND, targetId: payload.account.id, value: payload.account as unknown as Json }], unmapped: payload.issues }
        return { effects: [], rejection: 'Unsupported Gainsight row.' }
      }
      try {
        const account = gainsightAccount(payload.company, record.sourceId)
        return { effects: [{ targetKind: KIND, targetId: account.id, value: account as unknown as Json }] }
      } catch (error) {
        return { effects: [], rejection: error instanceof Error ? error.message : 'Invalid company row.' }
      }
    },
  },
}
