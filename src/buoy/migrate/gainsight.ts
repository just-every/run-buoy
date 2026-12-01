import type { ImportDoorRawSource } from '../../modules/import-kit/src/door/types.ts'
import type { Json, ParsedRecord } from '../../modules/import-kit/src/types.ts'
import { KIND } from '../imports/source'
import { parseAccount } from '../imports/validation'
import { csvRows } from './csv'
import { migrationTarget } from './source'

const fieldMappings = {
  GSID: 'Source company ID',
  Name: 'Account name',
  'Renewal Date': 'Renewal date',
  'Notice Days': 'Notice period (days)',
  'Renewal Evidence': 'Renewal evidence reference',
}
const requiredHeaders = Object.keys(fieldMappings)
const rejectedKind = 'migration-rejected'
type CompanyRow = {
  company: Record<string, string>
  extraCells: string[]
  reason: string
}

export const gainsightCompanies: ImportDoorRawSource = {
  format: 'raw',
  readRaw({ bytes }) {
    const [header, ...rows] = csvRows(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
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
    return records.filter(record => record.kind === KIND)
      .map(record => ({ kind: KIND, id: migrationTarget('gainsight', record.sourceId) }))
  },
  describePreview(source) {
    const { company } = source.records[0].payload as CompanyRow
    const columns = Object.keys(company)
    return {
      fieldMappings: Object.fromEntries(Object.entries(fieldMappings).filter(([field]) => columns.includes(field))),
      unmappedColumns: columns.filter(field => !Object.hasOwn(fieldMappings, field)),
    }
  },
  mapping: {
    version: 'gainsight-companies-v1',
    map(record) {
      const { company, reason } = record.payload as CompanyRow
      if (reason) return { effects: [], rejection: reason }
      try {
        const noticeDays = company['Notice Days'].trim()
        if (!/^\d+$/.test(noticeDays)) throw new Error('Notice Days must be a nonnegative whole number.')
        const account = parseAccount({
          id: migrationTarget('gainsight', record.sourceId),
          name: company.Name,
          renewalDate: company['Renewal Date'].trim(),
          noticeDays: Number(noticeDays),
          renewalEvidence: company['Renewal Evidence'],
          billing: null,
          support: null,
        })
        return { effects: [{ targetKind: KIND, targetId: account.id, value: account as unknown as Json }] }
      } catch (error) {
        return { effects: [], rejection: error instanceof Error ? error.message : 'Invalid company row.' }
      }
    },
  },
}
