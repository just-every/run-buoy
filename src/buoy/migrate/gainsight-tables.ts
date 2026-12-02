import { parseJson } from '../../modules/import-kit/src/readers/json.ts'
import { assertNoCredentials } from '../../modules/import-kit/src/provenance/credentials.ts'
import { sha256 } from '../../modules/import-kit/src/provenance/identity.ts'
import type { ParsedRecord } from '../../modules/import-kit/src/types.ts'
import { csvRows } from './csv.ts'

export const gainsightExportFormat = 'buoy-gainsight-csv-v1'
export type GainsightRow = Record<string, string>
export type GainsightTable = { entity: string; csv: string; sha256: string }
type TableRow = { row: GainsightRow; number: number; badWidth: boolean; extraCells: string[] }

export function tableRows(csv: string): TableRow[] {
  const [header, ...rows] = csvRows(csv, true)
  return rows.map((cells, index) => ({
    row: Object.fromEntries(header.map((key, i) => [key, cells[i] ?? ''])),
    number: index + 2,
    badWidth: header.length !== cells.length,
    extraCells: cells.slice(header.length),
  }))
}

export function exportTables(text: string): GainsightTable[] {
  const bundle = parseJson(text, { artifact: 'Gainsight export', pointer: '' })
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle) ||
      Object.keys(bundle).length !== 2 || bundle.format !== gainsightExportFormat ||
      !Array.isArray(bundle.tables) || !bundle.tables.length || bundle.tables.length > 20) {
    throw new Error('Expected a Buoy package of 1 to 20 original Gainsight Data Designer CSVs.')
  }
  const tables: GainsightTable[] = []
  const entities = new Set<string>()
  for (const table of bundle.tables) {
    if (!table || typeof table !== 'object' || Array.isArray(table) || Object.keys(table).length !== 3 ||
        typeof table.entity !== 'string' || !/^[A-Za-z][A-Za-z0-9 ()_-]{0,79}$/.test(table.entity) ||
        typeof table.csv !== 'string' || sha256(table.csv) !== table.sha256 || entities.has(table.entity)) {
      throw new Error('Each Gainsight dataset must have a distinct entity label and matching CSV digest.')
    }
    entities.add(table.entity)
    tables.push({ entity: table.entity, csv: table.csv, sha256: table.sha256 })
  }
  if (!entities.has('Company')) throw new Error('Include the original Company dataset.')
  return tables
}

export function validateTables(tables: GainsightTable[]) {
  for (const { csv } of tables) {
    const [header] = csvRows(csv, true)
    assertNoCredentials(header)
    assertNoCredentials(tableRows(csv))
  }
}

const identity = (id: string | undefined) => !!id && id.trim() === id &&
  /^[A-Za-z0-9_-]{1,120}$/.test(id)
export const companyKey = 'Company ID'
export const personKey = 'Person ID'
export const rowKey = 'GSID'

export function gainRows(table: GainsightTable) {
  const rows = tableRows(table.csv)
  const counts = new Map<string, number>()
  for (const { row } of rows) counts.set(row[rowKey], (counts.get(row[rowKey]) ?? 0) + 1)
  return rows.map(({ row, number, badWidth, extraCells }) => {
    const id = row[rowKey]
    const reason = badWidth ? 'CSV data row has a different number of cells from the header.'
      : !identity(id) ? 'Missing or invalid GSID.'
      : counts.get(id)! > 1 ? 'Duplicate GSID. Every occurrence is refused.' : ''
    const pointer = '/' + table.entity + '/rows/' + number
    return { row, id, reason, number, extraCells, pointer }
  })
}

export function rejectedRow(entity: string, item: ReturnType<typeof gainRows>[number], reason: string): ParsedRecord {
  return {
    kind: entity, sourceId: (identity(item.id) ? item.id + ' @ ' : '') + 'CSV row ' + item.number,
    pointer: item.pointer,
    payload: { row: item.row, extraCells: item.extraCells, sourceId: item.id ?? '', reason },
  }
}
