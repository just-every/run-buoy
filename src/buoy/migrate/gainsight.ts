import type { ImportDoorRawSource } from '../../modules/import-kit/src/door/types.ts'
import type { Json } from '../../modules/import-kit/src/types.ts'
import { KIND } from '../imports/source'
import { parseAccount } from '../imports/validation'
import { csvRows } from './csv'
import { migrationTarget } from './source'

export const gainsightFieldMappings = {
  GSID: 'Source company ID',
  Name: 'Account name',
  'Renewal Date': 'Renewal date',
  'Notice Days': 'Notice period (days)',
  'Renewal Evidence': 'Renewal evidence reference',
}
const headers = Object.keys(gainsightFieldMappings)
const rejectedKind = 'migration-rejected'

export const gainsightCompanies: ImportDoorRawSource = {
  format: 'raw',
  readRaw({ bytes }) {
    const [header, ...rows] = csvRows(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
    const missing = headers.filter(field => !header.includes(field))
    const idColumn = header.indexOf('GSID')
    const ids = rows.map(row => row[idColumn] ?? '')
    const occurrences = new Map<string, number>()
    for (const id of ids) occurrences.set(id, (occurrences.get(id) ?? 0) + 1)

    return rows.map((row, index) => {
      const id = ids[index]
      let reason = ''
      if (missing.length) reason = 'Missing required CSV columns: ' + missing.join(', ') + '.'
      else if (row.length !== header.length) reason = 'CSV row has a different number of columns from its header.'
      else if (!id.trim() || id.length > 200 || /[\u0000-\u001f\u007f]/.test(id)) reason = 'GSID must be nonempty text of at most 200 characters without control characters.'
      else if (occurrences.get(id)! > 1) reason = 'Duplicate GSID. Every occurrence is rejected.'
      const company = Object.fromEntries(header.map((field, i) => [field, row[i] ?? '']))
      // Pass all cells through the raw reader's credential checks, even on rejected rows.
      return {
        kind: reason ? rejectedKind : KIND,
        sourceId: reason ? 'row-' + (index + 2) : id,
        payload: { company, extraCells: row.slice(header.length), reason },
        pointer: '/csv/rows/' + (index + 2),
      }
    })
  },
  mapping: {
    version: 'gainsight-companies-v1',
    map(record) {
      const { company, reason } = record.payload as { company: Record<string, string>; reason: string }
      const unmapped = Object.keys(company).filter(field => !headers.includes(field))
        .map(field => ({ field, reason: 'Source column retained with the CSV; no native field mapping.' }))
      if (record.kind === rejectedKind) return { effects: [], unmapped, rejection: reason }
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
        return { effects: [{ targetKind: KIND, targetId: account.id, value: account as unknown as Json }], unmapped }
      } catch (error) {
        return { effects: [], unmapped, rejection: error instanceof Error ? error.message : 'Invalid company row.' }
      }
    },
  },
}
