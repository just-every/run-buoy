import { createHash } from 'node:crypto'
import { readSheet } from 'read-excel-file/node'
import { assertNoCredentials } from '../../modules/import-kit/src/provenance/credentials.ts'

const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

function column(headers, label, aliases) {
  const matches = headers.filter(header => aliases.includes(header.toLowerCase()))
  if (matches.length !== 1) throw new Error(`Planhat Company workbook must have exactly one ${label} column.`)
  return matches[0]
}

function renewalText(value) {
  const text = value.trim()
  const isoMidnight = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.0+)?Z$/.exec(text)
  if (isoMidnight) return isoMidnight[1]
  const displayed = /^([a-z]+) (\d{1,2}), (\d{4})$/i.exec(text)
  if (!displayed) return value
  const [, month, day, year] = displayed
  const index = months.findIndex(name => name === month.toLowerCase() || name.slice(0, 3) === month.toLowerCase())
  if (index < 0) return value
  return `${year}-${String(index + 1).padStart(2, '0')}-${day.padStart(2, '0')}`
}

export async function planhatWorkbook(bytes, dateOrder) {
  let sheet
  try {
    sheet = await readSheet(bytes, { trim: false })
  } catch {
    throw new Error('Could not read the Planhat Company .xlsx workbook. Download a new Export to Excel file.')
  }
  const [header, ...rows] = sheet
  if (!header || rows.length < 1 || rows.length > 2000) {
    throw new Error('Planhat Company workbook must have a header and 1 to 2,000 company rows.')
  }
  const headers = header.map(cell => typeof cell === 'string' ? cell.trim() : '')
  if (headers.some(name => !name) || new Set(headers.map(name => name.toLowerCase())).size !== headers.length) {
    throw new Error('Planhat Company workbook headers must be nonempty and unique.')
  }
  const columns = {
    id: column(headers, 'Planhat ID', ['id', '_id', 'planhat id']),
    name: column(headers, 'Name', ['name']),
    renewalDate: column(headers, 'Renewal', ['renewal', 'renewal date']),
  }
  // Date cells represent Excel calendar dates. Preserve the UTC calendar day
  // independent of the time zone where the owner runs preparation.
  const accounts = rows.map(row => Object.fromEntries(headers.map((name, index) => {
    const cell = row[index]
    if (cell instanceof Date) return [name, cell.toISOString().slice(0, 10)]
    if (name === columns.renewalDate && typeof cell === 'string') return [name, renewalText(cell)]
    return [name, cell ?? null]
  })))
  assertNoCredentials(accounts)
  return {
    format: 'buoy-migration-v1', source: 'planhat', dateOrder, columns,
    originalSha256: createHash('sha256').update(bytes).digest('hex'),
    data: { accounts },
  }
}
