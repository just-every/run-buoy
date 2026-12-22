import type { ImportDoorRawUpload } from '../../modules/import-kit/src/door/types.ts'
import { DoorError } from '../../modules/import-kit/src/door/protocol.ts'
import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index.ts'
import type { D1Database, ImportMapping, Json, ParsedRecord } from '../../modules/import-kit/src/d1/index.ts'
import type { SourceBundle, SourceRecord } from '../../modules/import-kit/src/types.ts'
import { DESTINATION, KIND } from '../imports/source'
import { parseAccount } from '../imports/validation'
import { csvRows } from './csv'
import { migrationMapping, migrationTarget, realDate } from './source'

export const GAINSIGHT_REJECTED = 'gainsight-company-rejected'
const mappings = {
  GSID: 'Source company ID',
  'GS ID': 'Source company ID',
  Name: 'Account name',
  'Renewal Date': 'Renewal date',
  'Notice Days': 'Notice period (days)',
  'Renewal Evidence': 'Renewal evidence reference',
}

export function describeGainsightPreview(source: SourceBundle) {
  const columns = new Set(source.records.flatMap(record => Object.keys((record.payload as { sourceFields: Record<string, Json> }).sourceFields)))
  return {
    fieldMappings: Object.fromEntries(Object.entries(mappings).filter(([field]) => columns.has(field))),
    unmappedColumns: [...columns].filter(field => !Object.hasOwn(mappings, field)),
  }
}

export function gainsightSourceTargets(records: readonly SourceRecord[]) {
  return records.flatMap(record => {
    const id = record.kind === KIND ? migrationTarget('gainsight', record.sourceId) : (record.payload as { accountId?: string }).accountId
    return id ? [{kind: KIND, id}] : []
  })
}

export async function readGainsightCompanies({ bytes }: ImportDoorRawUpload, db: D1Database): Promise<ParsedRecord[]> {
  let header: string[], rows: string[][], identityColumn: string
  try {
    let csv: string
    try { csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    catch { throw new Error('The Gainsight Company CSV must be valid UTF-8.') }
    const records = csvRows(csv)
    header = records[0]
    rows = records.slice(1)
    const identityColumns = header.filter(name => name === 'GS ID' || name === 'GSID')
    if (identityColumns.length !== 1) {
      throw new Error('Export the Company dataset with one GS ID (or GSID) column, Name, and Renewal Date.')
    }
    identityColumn = identityColumns[0]
  } catch (error) {
    throw new DoorError('source_raw_reader_failed', 422, {
      reason: error instanceof Error ? error.message : 'The Gainsight Company CSV could not be read.',
    })
  }

  const identityIndex = header.indexOf(identityColumn)
  const ids = rows.map(row => row[identityIndex]?.trim() ?? '')
  const counts = new Map<string, number>()
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  const targets = new Map([...counts.keys()].filter(id => /^[A-Za-z0-9_-]{1,200}$/.test(id))
    .map(id => [id, migrationTarget('gainsight', id)]))
  const unmapped = header.filter(column => !Object.hasOwn(mappings, column))
  const missing = ['Name', 'Renewal Date'].filter(column => !header.includes(column))
  if (header.includes('Notice Days') !== header.includes('Renewal Evidence')) {
    missing.push(header.includes('Notice Days') ? 'Renewal Evidence' : 'Notice Days')
  }

  const slashDate = (row: string[]) => /^(\d{1,2})[/-](\d{1,2})[/-]\d{4}$/.exec(row.length === header.length ? row[header.indexOf('Renewal Date')]?.trim() ?? '' : '')
  const dayFirst = rows.findIndex(row => { const date = slashDate(row); return date && Number(date[1]) > 12 && Number(date[2]) <= 12 })

  const records = rows.map((row, index): ParsedRecord => {
    const rowNumber = index + 2
    const pointer = `/csv/rows/${rowNumber}`
    // Keep source fields in custody so the kit can inspect even unmapped cells.
    const sourceFields = Object.fromEntries(header.map((column, i) => [column, row[i] ?? '']))
    const extraCells = row.slice(header.length)
    const id = ids[index]
    const accountId = targets.get(id)
    try {
      if (missing.length) throw new Error('Missing required CSV columns: ' + missing.join(', ') + '.')
      if (row.length !== header.length) throw new Error('CSV row has a different number of fields from the header.')
      if (!accountId) throw new Error('GS ID must be a nonempty Gainsight company identifier.')
      if (counts.get(id) !== 1) throw new Error('Duplicate GS ID. Every occurrence is rejected.')
      if (!sourceFields['Name'].trim()) throw new Error('Name is required.')
      if (!sourceFields['Renewal Date'].trim()) throw new Error('Renewal Date is required.')
      // Gainsight's US date display can use slashes or hyphens. Keep the
      // source calendar day without any time zone conversion.
      const date = sourceFields['Renewal Date'].trim()
      const parts = slashDate(row)
      if (dayFirst >= 0 && parts && Number(parts[1]) <= 12 && Number(parts[2]) <= 12) {
        throw new Error(`Renewal Date ${date} is ambiguous because row ${dayFirst + 2} (${slashDate(rows[dayFirst])![0]}) puts the day first. Export Renewal Date as YYYY-MM-DD.`)
      }
      const usDate = /^\d{1,2}-\d{1,2}-\d{4}$/.test(date) ? date.replaceAll('-', '/') : date
      const noticeDays = sourceFields['Notice Days']?.trim()
      if (noticeDays && !/^\d+$/.test(noticeDays)) throw new Error('Notice Days must be a nonnegative whole number.')
      const account = parseAccount({
        id: accountId,
        name: sourceFields['Name'],
        renewalDate: realDate(usDate, 'month-first'),
        noticeDays: noticeDays ? Number(noticeDays) : null,
        renewalEvidence: sourceFields['Renewal Evidence'] ?? `Gainsight Company ${id}. Confirm the notice period against the contract.`,
        billing: null,
        support: null,
      })
      return { kind: KIND, sourceId: id, payload: { account: account as unknown as Json, unmapped, sourceFields }, pointer }
    } catch (error) {
      return { kind: GAINSIGHT_REJECTED, sourceId: `row-${rowNumber}`,
        payload: { reason: `CSV row ${rowNumber}. ${(error as Error).message}`, accountId: accountId ?? null, unmapped, sourceFields, extraCells }, pointer }
    }
  })

  // The Base planner checks tombstones for mapped effects. A rejected row has
  // no effect but may still contain a previously erased company's source data.
  const rejectedTargets = new Set(records.flatMap(record => {
    if (record.kind !== GAINSIGHT_REJECTED) return []
    const { accountId } = record.payload as {accountId: string | null}
    return accountId ? [sha256(canonicalJson([DESTINATION, KIND, accountId]))] : []
  }))
  if (rejectedTargets.size && await db.prepare(`SELECT 1 FROM ik_d1_erased_targets
    WHERE destination=? AND identity IN (SELECT value FROM json_each(?)) LIMIT 1`)
    .bind(DESTINATION, JSON.stringify([...rejectedTargets])).first()) {
    throw new DoorError('source_erased', 409)
  }
  return records
}

export const gainsightMapping: ImportMapping = {
  ...migrationMapping,
  map(record) {
    const payload = record.payload as {reason: string; unmapped: string[]; sourceFields: Record<string, Json>}
    // Credential removal happens before mapping. Report only fields that remain in custody.
    const unmapped = payload.unmapped.filter(field => Object.hasOwn(payload.sourceFields, field))
    if (record.kind !== GAINSIGHT_REJECTED) return migrationMapping.map({...record, payload: {...payload, unmapped}})
    return {effects: [], rejection: payload.reason, unmapped: unmapped.map(field => ({
      field, reason: 'Source field retained in import custody; this row was rejected.',
    }))}
  },
}
