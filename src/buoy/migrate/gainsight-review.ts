import { Buffer } from 'node:buffer'
import { DoorError } from '../../modules/import-kit/src/door/protocol.ts'
import type { DoorSnapshot } from '../../modules/import-kit/src/door/types.ts'
import type { D1Database } from '../../modules/import-kit/src/d1/types.ts'
import type { ImportPlan, SourceRecord, TargetRow } from '../../modules/import-kit/src/types.ts'
import { KIND } from '../imports/source'
import { csvRows } from './csv'
import { companyFields, GAINSIGHT_PERSON, type GainsightBundlePayload, type GainsightCompanyEvidence, type GainsightContact } from './gainsight-bundle'
import type { CompanyRow } from './gainsight'
import type { GainsightRow, GainsightTable } from './gainsight-tables'
import { migrationTarget } from './source'

type Payload = CompanyRow | GainsightBundlePayload

export function gainsightPreview({plan, records}: DoorSnapshot) {
  const original = plan.source.artifacts[0]?.original
  if (original?.status !== 'available') throw new DoorError('snapshot_withdrawn', 410)
  const text = Buffer.from(original.base64, 'base64').toString('utf8')
  const tables: GainsightTable[] | undefined = text.trimStart().startsWith('{') ? JSON.parse(text.trimStart()).tables : undefined
  const columns = csvRows(tables ? tables.find(table => table.entity === 'Company')!.csv : text, true)[0]
  const fieldMappings = Object.fromEntries(Object.entries(companyFields).filter(([field]) => columns.includes(field)))
  const entities: Record<string, { input: number; carried: number; rejected: number }> = Object.create(null)
  for (const entity of tables?.map(table => table.entity) ?? ['Company']) entities[entity] = {input:0, carried:0, rejected:0}
  const rejected: {kind:string; sourceId:string; reason:string}[] = []
  const count = (entity: string, reason: string | undefined, rows = 1) => {
    entities[entity].input += rows
    entities[entity][reason ? 'rejected' : 'carried'] += rows
  }
  const retained = new Map(records.map(row => [JSON.stringify([row.kind, row.sourceId]),row]))
  for (const entry of plan.entries) {
    const {kind, sourceId} = entry.source
    const payload = entry.source.payload as unknown as Payload
    const previous = retained.get(JSON.stringify([kind,sourceId]))
    const reason = entry.rejection || payload.reason || (!previous?.targets.length ? previous?.explanation : undefined)
    if (reason) rejected.push({kind, sourceId, reason})
    if (!('entity' in payload)) {
      count('Company', reason, 1 + (payload.duplicates?.length ?? 0))
      continue
    }
    count(payload.entity, reason)
    for (const [entity, children] of childRows(payload)) {
      count(entity, reason, children.length)
      if (reason) for (const child of children) rejected.push({kind:entity, sourceId:child.GSID, reason})
    }
  }
  return {sourceReview:{fieldMappings, unmappedColumns:tables ? [] : columns.filter(c => !Object.hasOwn(companyFields,c)), entities}, rejected}
}

function childRows(payload: GainsightBundlePayload): [string, GainsightRow[]][] {
  if (payload.account?.migrationGainsight?.timeline.length) return [['Activity Timeline',payload.account.migrationGainsight.timeline]]
  if (payload.contact?.memberships.length) return [['Company Person',payload.contact.memberships.map(m => m.original)]]
  return []
}

// A parent is one native target. Replacing it must not discard omitted columns
// or children, or copy a child into another parent's retained history.
function checkGainsightCatchup(records: readonly SourceRecord[], prior: readonly TargetRow[]) {
  const replacements = new Map<string, Payload>()
  const parents = new Map<string, string>()
  for (const record of records) {
    const payload = record.payload as unknown as Payload
    if (payload.reason || (record.kind !== KIND && record.kind !== GAINSIGHT_PERSON)) continue
    const id = migrationTarget('gainsight', (record.kind === GAINSIGHT_PERSON ? GAINSIGHT_PERSON + ':' : '') + record.sourceId)
    replacements.set(id, payload)
    if ('entity' in payload) for (const [entity, rows] of childRows(payload)) {
      for (const row of rows) parents.set(JSON.stringify([entity,row.GSID]),id)
    }
  }
  const refuse = (entity: string, row: GainsightRow) => {
    throw new DoorError('gainsight_incomplete_catchup',409,{entity, sourceId:row.GSID,
      reason:'The replacement would remove source fields or remove or reassign a retained row. Include the complete original record and its related rows.'})
  }
  const fields = (entity: string, old: GainsightRow, next?: GainsightRow) => {
    if (!next || Object.keys(old).some(field => !Object.hasOwn(next,field))) refuse(entity,old)
  }
  for (const target of prior) {
    const replacement = replacements.get(target.targetId)
    const next = replacement && 'entity' in replacement ? replacement : undefined
    const isPerson = target.targetKind === GAINSIGHT_PERSON
    const source = target.value as unknown as GainsightContact & {migrationGainsight?: GainsightCompanyEvidence}
    const old = isPerson ? source.person : source.migrationGainsight?.company
    if (!old) continue
    if (replacement) fields(isPerson ? 'Person' : 'Company',old,isPerson ? next?.contact?.person : next?.account?.migrationGainsight?.company)
    const entity = isPerson ? 'Company Person' : 'Activity Timeline'
    const children = isPerson ? source.memberships.map(m => m.original) : source.migrationGainsight!.timeline
    const incoming = new Map((next ? childRows(next)[0]?.[1] ?? [] : []).map(row => [row.GSID,row]))
    for (const row of children) {
      const parent = parents.get(JSON.stringify([entity,row.GSID]))
      if (parent && parent !== target.targetId) refuse(entity,row)
      if (replacement) fields(entity,row,incoming.get(row.GSID))
    }
  }
}

export async function checkGainsightPlan(plan: ImportPlan, prior: readonly TargetRow[], db: D1Database) {
  if (prior.length) checkGainsightCatchup(plan.source.records,prior)
  const additions = plan.entries.flatMap(entry => entry.effects).filter(effect => effect.expectedRevision === undefined)
  for (const [kind, table, limit, error] of [
    [KIND,'buoy_accounts',500,'gainsight_account_capacity'],
    [GAINSIGHT_PERSON,'buoy_customer_people',10000,'gainsight_contact_capacity'],
  ] as const) {
    const required = additions.filter(effect => effect.targetKind === kind).length
    if (!required) continue
    const row = await db.prepare(`SELECT count(*) AS occupied FROM ${table}`).first<{occupied:number}>()
    if (!row) throw new Error('Cannot read destination capacity')
    const available = limit - row.occupied
    if (required > available) throw new DoorError(error,409,{required,available,reason:'The new records exceed the remaining installation capacity.'})
  }
}
