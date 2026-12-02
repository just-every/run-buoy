import { sql } from '../../modules/import-kit/src/d1/database.ts'
import type { D1Sql } from '../../modules/import-kit/src/d1/index.ts'
import { stmt } from '../core'

export { sql }
export const check = (predicate: string, ...params: unknown[]) =>
  sql(`INSERT INTO buoy_assertions(ok) VALUES(CASE WHEN (${predicate}) THEN 1 ELSE 0 END)`, ...params)
export const preparePrivacy = (db: D1Database, statement: D1Sql) =>
  stmt(db, statement.sql, ...statement.params ?? [])
