import { readFile, writeFile } from 'node:fs/promises'
import { sha256 } from '../src/modules/import-kit/src/provenance/identity.ts'
import { exportTables, gainsightExportFormat, validateTables } from '../src/buoy/migrate/gainsight-tables.ts'

const [output, ...inputs] = process.argv.slice(2)
try {
  if (!output || !inputs.length) throw new Error('Usage: node scripts/pack-gainsight.mjs output.json Company=Company.csv [Person=Person.csv ...]')
  const tables = await Promise.all(inputs.map(async argument => {
    const split = argument.indexOf('=')
    if (split < 1) throw new Error('Each input needs its Gainsight entity label and file path.')
    const bytes = await readFile(argument.slice(split + 1))
    const csv = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    return { entity: argument.slice(0, split), csv, sha256: sha256(bytes) }
  }))
  tables.sort((a, b) => a.entity.localeCompare(b.entity, 'en'))
  const packageText = JSON.stringify({ format: gainsightExportFormat, tables })
  validateTables(exportTables(packageText))
  await writeFile(output, packageText, { flag: 'wx', mode: 0o600 })
  console.log('Packed ' + tables.length + ' original Gainsight CSV datasets.')
} catch (error) {
  console.error('Gainsight preparation refused. ' + (error.code ?? error.message))
  process.exitCode = 1
}
