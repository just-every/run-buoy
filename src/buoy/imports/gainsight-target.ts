import { canonicalJson, sha256 } from '../../modules/import-kit/src/d1/index.ts'
import type { D1Database, Json, TargetRow } from '../../modules/import-kit/src/d1/index.ts'
import { GAINSIGHT_PERSON, type GainsightContact } from '../migrate/gainsight-bundle'
import { DESTINATION } from './source'
import { sql } from '../../modules/import-kit/src/d1/database.ts'

type ContactValue = GainsightContact & { accountIds: string[] }
type ContactRow = { id: string; name: string; revision: string; gainsight_json: string; account_ids: string }
const select = `SELECT p.id,p.name,p.revision,p.gainsight_json,
 (SELECT json_group_array(account_id) FROM (SELECT account_id FROM buoy_customer_memberships m WHERE m.person_id=p.id ORDER BY account_id)) AS account_ids
 FROM buoy_customer_people p WHERE p.gainsight_json IS NOT NULL`
const matches = `p.name=json_extract(image.value,'$.name') AND p.gainsight_json=json_extract(image.value,'$.source')
 AND p.revision=json_extract(image.value,'$.revision')
 AND (SELECT json_group_array(account_id) FROM (SELECT account_id FROM buoy_customer_memberships m WHERE m.person_id=p.id ORDER BY account_id))=json_extract(image.value,'$.accounts')`
function fromNative(row: ContactRow): TargetRow {
  const value = { ...JSON.parse(row.gainsight_json), name: row.name, accountIds: JSON.parse(row.account_ids) }
  return { destination: DESTINATION, targetKind: GAINSIGHT_PERSON, targetId: row.id, revision: row.revision, value }
}
function image(row: TargetRow) {
  const { name, accountIds, ...source } = row.value as unknown as ContactValue
  return { id: row.targetId, revision: row.revision, name, source: canonicalJson(source as unknown as Json), accounts: JSON.stringify(accountIds) }
}
const dependents = [
  'buoy_customer_values', 'buoy_customer_results', 'buoy_customer_history', 'buoy_customer_holders',
  'buoy_privacy_holds', 'buoy_review_people', 'buoy_review_hold_dependencies', 'buoy_stakeholder_roles',
  'buoy_survey_responses', 'buoy_usage_mappings', 'buoy_adoption_person_licenses', 'buoy_adoption_person_license_history',
  'buoy_communications', 'buoy_portal_grants', 'buoy_plan_confirmations', 'buoy_portal_events', 'buoy_workspace_view_people',
  'buoy_inapp_deliveries', 'buoy_hierarchy_history_people', 'buoy_customer_value_sources', 'buoy_customer_result_accounts',
]
function noContactDependencies(id: string) {
  const predicates = dependents.map(table => `NOT EXISTS(SELECT 1 FROM ${table} WHERE person_id=?)`)
  predicates.push('NOT EXISTS(SELECT 1 FROM buoy_success_plans WHERE customer_owner_id=?)',
    'NOT EXISTS(SELECT 1 FROM buoy_outcome_accounts WHERE plan_customer_id=?)',
    `NOT EXISTS(SELECT 1 FROM buoy_trust_proposals WHERE ? IN(json_extract(evidence,'$.evidence.claim.personId'),
      json_extract(evidence,'$.evidence.preview.person.id'), json_extract(evidence,'$.evidence.preview.previous.person_id')))`)
  return sql(predicates.join(' AND '), ...predicates.map(() => id))
}

export const gainsightPeopleTarget = {
  async read(db: D1Database, id: string) {
    const row = await db.prepare(select + ' AND p.id=?').bind(id).first<ContactRow>()
    return row ? fromNative(row) : undefined
  },
  async list(db: D1Database) {
    return (await db.prepare(select + ' ORDER BY p.id').all<ContactRow>()).results.map(fromNative)
  },
  matches(row: TargetRow | null, id: string) {
    return row
      ? sql(`EXISTS(SELECT 1 FROM buoy_customer_people p,json_each(?) image WHERE p.id=? AND ${matches})`, JSON.stringify([image(row)]), id)
      : sql('NOT EXISTS(SELECT 1 FROM buoy_customer_people WHERE id=?)', id)
  },
  matchesMany(rows: TargetRow[]) {
    return sql(`(SELECT count(*) FROM buoy_customer_people WHERE gainsight_json IS NOT NULL)=?
      AND (SELECT count(*) FROM json_each(?) image JOIN buoy_customer_people p ON p.id=json_extract(image.value,'$.id') WHERE ${matches})=?`,
    rows.length, JSON.stringify(rows.map(image)), rows.length)
  },
  write(row: TargetRow) {
    const { id, revision, name, source, accounts } = image(row)
    const clear = noContactDependencies(id)
    return [
      sql(`SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ik_d1_erased_targets WHERE destination=? AND identity=?)
         AND NOT EXISTS(SELECT 1 FROM json_each(?,'$.memberships') m WHERE NOT EXISTS(
           SELECT 1 FROM buoy_accounts WHERE id=json_extract(m.value,'$.accountId')))
         AND ((SELECT count(*) FROM buoy_customer_people)<10000 OR EXISTS(SELECT 1 FROM buoy_customer_people WHERE id=?))
         AND (NOT EXISTS(SELECT 1 FROM buoy_customer_memberships WHERE person_id=? AND account_id NOT IN (SELECT value FROM json_each(?)))
           OR (${clear.sql}))
       THEN 1 ELSE json('CONTACT_IMPORT_CONFLICT') END`, DESTINATION, sha256(canonicalJson([DESTINATION, GAINSIGHT_PERSON, id])),
       source, id, id, accounts, ...clear.params ?? []),
      sql(`INSERT INTO buoy_customer_people(id,kind,name,revision,created_at,gainsight_json)
        VALUES(?,'contact',?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'),?) ON CONFLICT(id)
        DO UPDATE SET name=excluded.name,revision=excluded.revision,gainsight_json=excluded.gainsight_json`, id, name, revision, source),
      sql('DELETE FROM buoy_customer_memberships WHERE person_id=? AND account_id NOT IN (SELECT value FROM json_each(?))', id, accounts),
      sql('INSERT OR IGNORE INTO buoy_customer_memberships(person_id,account_id) SELECT ?,value FROM json_each(?)', id, accounts),
    ]
  },
  remove(id: string) {
    const clear = noContactDependencies(id)
    return [
      sql(`SELECT CASE WHEN ${clear.sql} THEN 1 ELSE json('NATIVE_CONTACT_DEPENDENCY_CONFLICT') END`, ...clear.params ?? []),
      sql('DELETE FROM buoy_customer_people WHERE id=? AND gainsight_json IS NOT NULL', id),
    ]
  },
}
