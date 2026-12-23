import type { SourceRecord } from '../../modules/import-kit/src/types'
import type { ImportedAccount } from '../imports/validation'
import { KIND } from '../imports/source'

export type ReviewedRecord = Pick<SourceRecord, 'kind' | 'sourceId' | 'payload'>
const counted = (count: number, one: string, many: string) => count ? [`${count} ${count === 1 ? one : many}`] : []
const notice = (days: number | null) => days === null ? 'notice period not confirmed' : `${days} ${days === 1 ? 'day' : 'days'} notice`

/** What a person can recognise and check a customer by, for the page where they approve the plan. */
export function reviewedCustomers(records: ReviewedRecord[]): Record<string, string> {
  return Object.fromEntries(records.filter(record => record.kind === KIND).map(record => {
    const { account } = record.payload as unknown as { account: ImportedAccount }
    const { moveIn } = account
    const stopped = (moveIn?.contacts ?? []).filter(contact => contact.mail === 'stopped').map(contact => contact.name)
    const noSurveys = (moveIn?.contacts ?? []).filter(contact => contact.surveys === 'stopped').map(contact => contact.name)
    return [record.sourceId, [account.name, `last day ${account.renewalDate}`, notice(account.noticeDays), ...(moveIn ? [
      moveIn.owner?.name ?? 'no colleague named',
      ...counted(moveIn.contacts.length, 'contact', 'contacts'),
      ...(stopped.length ? [`asked for no mail: ${stopped.join(', ')}`] : []),
      ...(noSurveys.length ? [`asked for no surveys: ${noSurveys.join(', ')}`] : []),
      ...counted(moveIn.openWork.length, 'open task', 'open tasks'),
      ...counted(moveIn.notes.length, 'note', 'notes'),
    ] : [])].join(' · ')]
  }))
}
