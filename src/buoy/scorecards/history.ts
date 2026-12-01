import {insist, stmt, type Actor} from '../core'
import {reader} from './storage'
import type {Breakdown, ScorecardResult} from './types'

type HistoryEntry = Pick<ScorecardResult, 'score' | 'band' | 'calculatedAt' | 'versionId'> & {
  id: string
  versionName: string
  versionRevision: string
}
type MeasureChange = {previous: Breakdown | null; selected: Breakdown | null}

const PAGE_SIZE = 12
const summary = `h.id, h.calculated_at AS calculatedAt, h.version_id AS versionId,
  v.revision AS versionRevision, json_extract(v.document, '$.config.name') AS versionName,
  json_extract(h.document, '$.score') AS score, json_extract(h.document, '$.band') AS band`
const fromHistory = 'FROM buoy_scorecard_history h JOIN buoy_scorecard_versions v ON v.id = h.version_id'
const historyOrder = '(h.calculated_at, h.observed_seq, h.id)'
const newestFirst = 'ORDER BY h.calculated_at DESC, h.observed_seq DESC, h.id DESC'
const position = 'SELECT calculated_at, observed_seq, id FROM buoy_scorecard_history WHERE account_id = ? AND id = ?'

function changedMeasures(selected: Breakdown[], previous: Breakdown[]): MeasureChange[] {
  const earlier = new Map(previous.map(measure => [measure.key, measure]))
  const changes: MeasureChange[] = []
  for (const measure of selected) {
    const prior = earlier.get(measure.key)
    if (JSON.stringify(prior) !== JSON.stringify(measure)) {
      changes.push({previous: prior ?? null, selected: measure})
    }
    earlier.delete(measure.key)
  }
  for (const measure of earlier.values()) changes.push({previous: measure, selected: null})
  return changes
}

export async function accountScorecardHistory(db: D1Database, actor: Actor, accountId: string, before: string | null, calculation: string | null) {
  await reader(db, actor)
  for (const value of [before, calculation]) insist(value === null || (value.length > 0 && value.length <= 200), 'Choose a valid calculation reference.')

  // Read the list, selection and its predecessor in one snapshot. Every lookup,
  // including selection and pagination anchors, belongs to the requested account.
  const [account, page, detail] = await db.batch([
    stmt(db, 'SELECT id FROM buoy_accounts WHERE id = ?', accountId),
    stmt(db, `SELECT ${summary} ${fromHistory} WHERE h.account_id = ?
      AND (? IS NULL OR ${historyOrder} < (${position})) ${newestFirst} LIMIT ?`,
    accountId, before, accountId, before, PAGE_SIZE + 1),
    stmt(db, `SELECT ${summary}, json_extract(h.document, '$.breakdown') AS breakdown,
      json_extract(h.document, '$.selectedSegment') AS selectedSegment
      ${fromHistory} WHERE h.account_id = ? AND ${historyOrder} <= (${position})
      ${newestFirst} LIMIT 2`, accountId, accountId, calculation),
  ])
  insist(account.results.length, 'Account not found.', 404)
  const rows = page.results as HistoryEntry[]
  const entries = rows.slice(0, PAGE_SIZE)
  const [selected, previous] = (detail.results as (HistoryEntry & {breakdown: string; selectedSegment: string | null})[])
    .map(({breakdown, selectedSegment, ...entry}) => ({
      entry: {...entry, selectedSegment: (selectedSegment === null ? null : JSON.parse(selectedSegment)) as ScorecardResult['selectedSegment']},
      measures: JSON.parse(breakdown) as Breakdown[],
    }))
  return {
    entries,
    nextBefore: rows.length > PAGE_SIZE ? entries.at(-1)!.id : null,
    comparison: selected ? {
      selected: selected.entry,
      previous: previous?.entry ?? null,
      measures: changedMeasures(selected.measures, previous?.measures ?? []),
    } : null,
  }
}
