import type { GainsightCompanyEvidence, GainsightContact } from '../migrate/gainsight-bundle'
import { escape, section } from './html'

function sourceFields(row: Record<string, string>) {
  return '<dl>' + Object.entries(row).map(([field, value]) =>
    `<dt>${escape(field)}</dt><dd style="white-space:pre-wrap">${escape(value)}</dd>`).join('') + '</dl>'
}

export function importedGainsightAccount(evidence: GainsightCompanyEvidence | undefined) {
  if (!evidence) return ''
  return section('Gainsight source evidence', sourceFields(evidence.company) +
    evidence.timeline.map(row => `<details><summary>${escape(row.Subject)}</summary>${sourceFields(row)}</details>`).join(''), 'gainsight-evidence')
}

export function importedGainsightContact(evidence: Omit<GainsightContact, 'name'> | null | undefined) {
  if (!evidence) return ''
  return section('Gainsight contact evidence', sourceFields(evidence.person) +
    evidence.memberships.map(({active, original}) => `<details><summary>${active ? 'Active' : 'Former'} association · ${escape(original['Company ID'])}</summary>${sourceFields(original)}</details>`).join(''), 'gainsight-contact-evidence')
}
