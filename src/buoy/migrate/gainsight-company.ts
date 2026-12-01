import type { ImportDoorRawUpload } from '../../modules/import-kit/src/door/types.ts'
import type { Json, ParsedRecord } from '../../modules/import-kit/src/d1/index.ts'
import { KIND } from '../imports/source'
import { parseAccount } from '../imports/validation'
import { csvRows } from './csv'
import { migrationTarget, realDate } from './source'

export function readGainsightCompanies({ bytes }: ImportDoorRawUpload): ParsedRecord[] {
  let header: string[], rows: string[][], identityColumn: string
  try {
    let csv: string
    try { csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    catch { throw new Error('The Gainsight Company CSV must be valid UTF-8.') }
    const records = csvRows(csv)
    header = records[0]
    rows = records.slice(1)
    const identityColumns = header.filter(name => name === 'GS ID' || name === 'GSID')
    if (identityColumns.length !== 1 || !header.includes('Name') || !header.includes('Renewal Date')) {
      throw new Error('Export the Company dataset with one GS ID (or GSID) column, Name, and Renewal Date.')
    }
    identityColumn = identityColumns[0]
  } catch (error) {
    return [{ kind: 'migration-rejected', sourceId: 'file', payload: { reason: (error as Error).message } }]
  }

  const identityIndex = header.indexOf(identityColumn)
  const ids = rows.map(row => row[identityIndex]?.trim() ?? '')
  const counts = new Map<string, number>()
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  const unmapped = header.filter(column => ![identityColumn, 'Name', 'Renewal Date'].includes(column))

  return rows.map((row, index): ParsedRecord => {
    const rowNumber = index + 2
    const pointer = `/csv/rows/${rowNumber}`
    // Keep source fields in custody so the kit can inspect even unmapped cells.
    const sourceFields = Object.fromEntries(header.map((column, i) => [column, row[i] ?? '']))
    const extraCells = row.slice(header.length)
    const id = ids[index]
    try {
      if (row.length !== header.length) throw new Error('CSV row has a different number of fields from the header.')
      if (!/^[A-Za-z0-9_-]{1,200}$/.test(id)) throw new Error('GS ID must be a nonempty Gainsight company identifier.')
      if (counts.get(id) !== 1) throw new Error('Duplicate GS ID. Every occurrence is rejected.')
      if (!sourceFields['Name'].trim()) throw new Error('Name is required.')
      if (!sourceFields['Renewal Date'].trim()) throw new Error('Renewal Date is required.')
      // Gainsight's US date display can use slashes or hyphens. Keep the
      // source calendar day without any time zone conversion.
      const date = sourceFields['Renewal Date'].trim()
      const usDate = /^\d{1,2}-\d{1,2}-\d{4}$/.test(date) ? date.replaceAll('-', '/') : date
      const account = parseAccount({
        id: migrationTarget('gainsight', id),
        name: sourceFields['Name'],
        renewalDate: realDate(usDate, 'month-first'),
        noticeDays: 0,
        renewalEvidence: `Gainsight Company ${id}. Confirm the notice period against the contract.`,
        billing: null,
        support: null,
      })
      return { kind: KIND, sourceId: id, payload: { account: account as unknown as Json, unmapped, sourceFields }, pointer }
    } catch (error) {
      return { kind: 'migration-rejected', sourceId: `row-${rowNumber}`,
        payload: { reason: `CSV row ${rowNumber}. ${(error as Error).message}`, sourceFields, extraCells }, pointer }
    }
  })
}
