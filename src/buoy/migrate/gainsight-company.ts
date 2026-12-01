import type { ImportDoorRawUpload } from '../../modules/import-kit/src/door/types.ts'
import { DoorError } from '../../modules/import-kit/src/door/protocol.ts'
import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index.ts'
import type { D1Database, ImportMapping, Json, ParsedRecord } from '../../modules/import-kit/src/d1/index.ts'
import { DESTINATION, KIND } from '../imports/source'
import { parseAccount } from '../imports/validation'
import { csvRows } from './csv'
import { migrationMapping, migrationTarget, realDate } from './source'

export const GAINSIGHT_REJECTED = 'gainsight-company-rejected'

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
    if (identityColumns.length !== 1 || !header.includes('Name') || !header.includes('Renewal Date')) {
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
  const unmapped = header.filter(column => ![identityColumn, 'Name', 'Renewal Date'].includes(column))

  const records = rows.map((row, index): ParsedRecord => {
    const rowNumber = index + 2
    const pointer = `/csv/rows/${rowNumber}`
    // Keep source fields in custody so the kit can inspect even unmapped cells.
    const sourceFields = Object.fromEntries(header.map((column, i) => [column, row[i] ?? '']))
    const extraCells = row.slice(header.length)
    const id = ids[index]
    const accountId = targets.get(id)
    try {
      if (row.length !== header.length) throw new Error('CSV row has a different number of fields from the header.')
      if (!accountId) throw new Error('GS ID must be a nonempty Gainsight company identifier.')
      if (counts.get(id) !== 1) throw new Error('Duplicate GS ID. Every occurrence is rejected.')
      if (!sourceFields['Name'].trim()) throw new Error('Name is required.')
      if (!sourceFields['Renewal Date'].trim()) throw new Error('Renewal Date is required.')
      // Gainsight's US date display can use slashes or hyphens. Keep the
      // source calendar day without any time zone conversion.
      const date = sourceFields['Renewal Date'].trim()
      const usDate = /^\d{1,2}-\d{1,2}-\d{4}$/.test(date) ? date.replaceAll('-', '/') : date
      const account = parseAccount({
        id: accountId,
        name: sourceFields['Name'],
        renewalDate: realDate(usDate, 'month-first'),
        noticeDays: 0,
        renewalEvidence: `Gainsight Company ${id}. Confirm the notice period against the contract.`,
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
