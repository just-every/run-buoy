import { unzipSync, zipSync } from 'fflate'
import readWorkbook, { type CellValue } from 'read-excel-file/universal'
import { SaxesParser } from 'saxes'
import type { D1Database } from '../../modules/import-kit/src/d1/types'
import { targetIdentity } from '../../modules/import-kit/src/d1/erasure-index'
import { removeCredentials } from '../../modules/import-kit/src/provenance/credentials'
import { DoorError } from '../../modules/import-kit/src/door/protocol'
import type { ImportDoorRawSource, ImportDoorRawUpload } from '../../modules/import-kit/src/door/types'
import type { Json, ParsedRecord } from '../../modules/import-kit/src/types'
import { DESTINATION, KIND } from '../imports/source'
import { parseAccount } from '../imports/validation'
import { refuseNoCustomer } from './planhat-records'
import { reviewedCustomers } from './review'
import { migrationMapping, migrationNamespace, migrationTarget, parseMigration } from './source'

const maxRows = 2000
const maxColumns = 256
const maxExpandedBytes = 8 * 1024 * 1024
const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

function workbookParts(bytes: Uint8Array) {
  const names = new Set<string>()
  let expandedBytes = 0
  const parts = unzipSync(bytes, { filter(part) {
    expandedBytes += Math.max(part.originalSize, part.size)
    if (expandedBytes > maxExpandedBytes || names.size >= 64 || names.has(part.name) || !/\.(xml|rels)$/.test(part.name)) {
      throw new Error('Unsupported workbook package or size.')
    }
    names.add(part.name)
    return true
  } })
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const links: string[] = []
  for (const [name, part] of Object.entries(parts)) {
    const xml = new SaxesParser()
    let rows = 0, cells = 0
    xml.on('doctype', () => { throw new Error('Unsupported workbook XML.') })
    xml.on('opentag', ({ name: tag, attributes }) => {
      // The sheet reader fills gaps up to explicit cell coordinates.
      if (tag === 'row') {
        rows++
        cells = 0
        if (rows > maxRows + 1 || Number(attributes.r) > maxRows + 1) throw new Error('Too many workbook rows.')
      }
      if (tag === 'c') {
        cells++
        const address = attributes.r && /^([A-Z]{1,3})([1-9]\d{0,3})$/.exec(attributes.r)
        const column = address && Array.from(address[1]).reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0)
        if (cells > maxColumns || (attributes.r && (!address || Number(address[2]) > maxRows + 1 || Number(column) > maxColumns))) {
          throw new Error('Workbook cells exceed the supported range.')
        }
      }
      if (name.endsWith('.rels') && tag === 'Relationship' && attributes.TargetMode === 'External' && attributes.Target) links.push(attributes.Target)
    })
    xml.write(decoder.decode(part)).close()
  }
  // The spreadsheet library reads stored entries without starting threads in the Worker.
  return { stored: zipSync(parts, { level: 0 }), links }
}

function column(headers: readonly string[], label: string, aliases: string[]): string {
  const matches = headers.filter(header => aliases.includes(header.toLowerCase()))
  if (matches.length !== 1) throw new Error(`Planhat Company workbook must have exactly one ${label} column.`)
  return matches[0]
}

function renewalDate(value: Json): string {
  if (value === null || typeof value === 'string' && /^(?:open|lost|cancelled|canceled)?$/i.test(value.trim())) {
    throw new Error('Planhat Renewal has no date. Supply a confirmed renewal date for this company.')
  }
  if (typeof value !== 'string') throw new Error('Enter a Renewal date as an Excel date or YYYY-MM-DD.')
  const text = value.trim()
  const isoMidnight = /^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.0+)?Z)?$/.exec(text)
  if (isoMidnight) return isoMidnight[1]
  const displayed = /^([a-z]+) (\d{1,2}), (\d{4})$/i.exec(text)
  if (displayed) {
    const [, month, day, year] = displayed
    const index = months.findIndex(name => name === month.toLowerCase() || name.slice(0, 3) === month.toLowerCase())
    if (index >= 0) return `${year}-${String(index + 1).padStart(2, '0')}-${day.padStart(2, '0')}`
  }
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(text)) throw new Error('Rewrite slash-date text as YYYY-MM-DD to confirm its day and month.')
  throw new Error('Enter a Renewal date as an Excel date or YYYY-MM-DD.')
}

const cellValue = (cell: CellValue | null): Json => cell instanceof Date ? cell.toISOString() : cell

/** An agent's export of the API arrives as a JSON bundle, never as a zip package. */
function readBundle(bytes: Uint8Array): ParsedRecord[] {
  const bundle = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as { exportText?: unknown }
  // The kept original would hold a credential of any list, also one that is not mapped.
  const kept = typeof bundle.exportText === 'string' ? { ...bundle, exportText: JSON.parse(bundle.exportText.replace(/^\uFEFF/, '')) } : bundle
  if (removeCredentials(kept as unknown as Json).secrets.length) throw new DoorError('source_credential', 422)
  return parseMigration(bundle as unknown as Json, 'planhat')
}

async function readPlanhat({ bytes }: ImportDoorRawUpload, db: D1Database): Promise<ParsedRecord[]> {
  if (bytes[0] === 0x7b) return readBundle(bytes)
  const { stored, links } = workbookParts(bytes)
  const workbook = await readWorkbook(stored, { trim: false })
  if (workbook.length !== 1) throw new Error('Export one Planhat Company worksheet.')
  const [header, ...rows] = workbook[0].data
  if (!header || rows.length < 1 || rows.length > maxRows) throw new Error('Expected a header and 1 to 2,000 company rows.')
  const headers = header.map(cell => typeof cell === 'string' ? cell.trim() : '')
  let idColumn: string, nameColumn: string, renewalColumn: string
  try {
    if (headers.some(name => !name) || new Set(headers.map(name => name.toLowerCase())).size !== headers.length) {
      throw new Error('Planhat Company workbook headers must be nonempty and unique.')
    }
    idColumn = column(headers, 'Planhat ID', ['id', '_id', 'planhat id'])
    nameColumn = column(headers, 'Name', ['name'])
    renewalColumn = column(headers, 'Renewal', ['renewal', 'renewal date'])
  } catch (error) {
    throw new DoorError('source_raw_reader_failed', 422, { reason: (error as Error).message })
  }
  const accounts = rows.map(row => Object.fromEntries(headers.map((name, index) => [name, cellValue(row[index])])))
  const ids = accounts.map(row => {
    const id = row[idColumn]
    return typeof id === 'string' || typeof id === 'number' && Number.isSafeInteger(id) ? String(id).trim() : ''
  })
  const counts = new Map<string, number>()
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  const unmapped = headers.filter(name => ![idColumn, nameColumn, renewalColumn].includes(name))
  const statusColumn = headers.find(name => name.toLowerCase() === 'status')
  const renewalIndex = headers.indexOf(renewalColumn)
  const rejectedTargets = new Set<string>()
  const records = accounts.map((row, index): ParsedRecord => {
    const id = ids[index], rowNumber = index + 2, pointer = `/worksheets/0/rows/${rowNumber}`
    const accountId = id && id.length <= 200 && !/[\u0000-\u001f]/.test(id) ? migrationTarget('planhat', id) : null
    // The raw door scans these fields before it can retain an approved plan,
    // including fields absent from the native mapping and rows it rejects.
    const sourceFields = index === 0 && links.length ? { cells: row, links } : row
    try {
      if (!accountId) throw new Error('Source ID must be nonempty text or an exact integer of at most 200 characters.')
      if (counts.get(id) !== 1) throw new Error('Duplicate source ID; every occurrence is rejected.')
      if (statusColumn) refuseNoCustomer(row[statusColumn])
      const renewalCell = rows[index][renewalIndex]
      const account = parseAccount({ id: accountId, name: row[nameColumn],
        renewalDate: renewalCell instanceof Date ? renewalCell.toISOString().slice(0, 10) : renewalDate(row[renewalColumn]),
        noticeDays: null, renewalEvidence: `Planhat Company ${id}, ${renewalColumn} field from Export to Excel`,
        billing: null, support: null,
      })
      return { kind: KIND, sourceId: id, payload: { account: account as unknown as Json, unmapped, sourceFields }, pointer }
    } catch (error) {
      if (accountId) rejectedTargets.add(targetIdentity(DESTINATION, KIND, accountId))
      return { kind: 'migration-rejected', sourceId: `row-${rowNumber}`, pointer,
        payload: { reason: `Workbook row ${rowNumber}: ${(error as Error).message}`, accountId, sourceFields },
      }
    }
  })
  if (records.some(record => removeCredentials(record.payload).secrets.length)) {
    throw new DoorError('source_credential', 422)
  }
  // Rejected rows have no native effect for the Base planner to check.
  if (rejectedTargets.size && await db.prepare(`SELECT 1 FROM ik_d1_erased_targets
    WHERE destination=? AND identity IN (SELECT value FROM json_each(?)) LIMIT 1`)
    .bind(DESTINATION, JSON.stringify([...rejectedTargets])).first()) {
    throw new DoorError('source_erased', 409)
  }
  return records
}

export const planhatSource = (db: D1Database) => ({
  format: 'raw', namespace: migrationNamespace('planhat'), mapping: migrationMapping,
  readRaw: (upload: ImportDoorRawUpload) => readPlanhat(upload, db),
  describePreview: source => ({ customers: reviewedCustomers(source) }),
  limits: { maxBytes: 2_000_000, maxRecords: maxRows, maxRecordBytes: 2_000_000 },
} satisfies ImportDoorRawSource & { namespace: string; limits: Record<string, number> })
