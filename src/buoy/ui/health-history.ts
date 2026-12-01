import type {accountScorecardHistory} from '../scorecards/history'
import {escape, healthLabel, section} from './html'
import {scorecardMeasureEvidence, scorecardWeightEvidence} from './scorecards'

export type HealthHistory = Awaited<ReturnType<typeof accountScorecardHistory>>
const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2})
const score = (value: number | null) => value === null ? 'Unknown' : `${number.format(value)} / 100`

function comparisonDetails({selected, previous, measures}: NonNullable<HealthHistory['comparison']>) {
  const title = previous ? `${score(previous.score)} → ${score(selected.score)}` : score(selected.score)
  const version = `<p>Scorecard version ${escape(selected.versionRevision)} · ${escape(selected.versionName)}</p>`
  const earlierVersion = previous && previous.versionId !== selected.versionId
    ? `<p>Previous scorecard version ${escape(previous.versionRevision)} · ${escape(previous.versionName)}</p>` : ''
  const earlierWeights = previous && (previous.selectedSegment?.id !== selected.selectedSegment?.id
    || previous.selectedSegment?.revision !== selected.selectedSegment?.revision)
    ? '<p><strong>Previous calculation weights</strong></p>' + scorecardWeightEvidence(previous.selectedSegment) : ''
  const changes = measures.map(({selected: current, previous: prior}) => `<li class="record">
    <h4>${escape(current?.name ?? prior?.name)}</h4>
    ${previous ? '<p><strong>Previous calculation</strong></p>' + (prior ? scorecardMeasureEvidence(prior) : '<p>Measure added in the selected calculation.</p>') : ''}
    <p><strong>Selected calculation</strong></p>
    ${current ? scorecardMeasureEvidence(current) : '<p>Measure removed in the selected calculation.</p>'}
  </li>`).join('')
  return `<div id="health-history-selection"><h3>${escape(title)}</h3>
    <p>${healthLabel(selected.band)} · ${escape(selected.calculatedAt)} UTC</p>${version}${scorecardWeightEvidence(selected.selectedSegment)}
    <p>${previous ? `Compared with the retained calculation from ${escape(previous.calculatedAt)} UTC.` : 'Earliest retained calculation.'}</p>${earlierVersion}${earlierWeights}
    ${changes ? `<h3>${previous ? 'Changed measures' : 'Recorded measures'}</h3><ul class="records">${changes}</ul>`
      : '<p>The recorded measures are unchanged across these calculations.</p>'}
  </div>`
}

export function healthHistoryPanel(base: string, data: HealthHistory | undefined, before: string | null, selectedId: string | null) {
  if (!data) return section('Health history', '<p>Health history is unavailable. Reload the account to try again.</p>', 'health-history')
  const comparison = data.comparison ? comparisonDetails(data.comparison)
    : selectedId ? '<p id="health-history-selection">This calculation is unavailable for this account.</p>' : ''
  const entries = data.entries.map(entry => {
    const query = new URLSearchParams({healthCalculation: entry.id})
    if (before) query.set('healthBefore', before)
    return `<li class="record"><a href="${base}?${escape(query)}#health-history-selection"${entry.id === selectedId ? ' aria-current="true"' : ''}>
      ${escape(score(entry.score))} · ${healthLabel(entry.band)} · ${escape(entry.calculatedAt)} UTC</a></li>`
  }).join('')
  const list = entries ? `<ol class="journal">${entries}</ol>` : '<p>No retained health calculations on this page.</p>'
  const latest = before ? `<p><a href="${base}#health-history">Latest calculations</a></p>` : ''
  const older = data.nextBefore ? `<p><a href="${base}?healthBefore=${encodeURIComponent(data.nextBefore)}#health-history">Earlier calculations</a></p>` : ''
  return section('Health history', comparison + list + older + latest, 'health-history')
}
