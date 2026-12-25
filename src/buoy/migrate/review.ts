import type { SourceRecord } from '../../modules/import-kit/src/types'
import type { ImportedAccount } from '../imports/validation'
import type { CarriedContact } from './carried'
import { KIND } from '../imports/source'
import { unfollowed } from './unfollowed'

export type ReviewedRecord = Pick<SourceRecord, 'kind' | 'sourceId' | 'payload'>
const counted = (count: number, one: string, many: string) => count ? [`${count} ${count === 1 ? one : many}`] : []
const notice = (days: number | null) => days === null ? 'notice period not confirmed' : `${days} ${days === 1 ? 'day' : 'days'} notice`

/** Somebody the export says wants no mail, who asked for mail again here since. */
export const yesStays = (names: string[]) => names.length ? [`asked for mail again here, so that yes stays: ${names.join(', ')}`] : []

/** What a person can recognise and check a customer by, for the page where they approve the plan. `again` tells who asked for mail again here. */
export function reviewedCustomers(records: ReviewedRecord[], again: (accountId: string, contact: CarriedContact) => boolean = () => false): Record<string, string> {
  return Object.fromEntries(records.filter(record => record.kind === KIND).map(record => {
    const payload = record.payload as unknown as { account: ImportedAccount; unfollowed?: string[] }, { account } = payload
    const { moveIn } = account
    const asked = (moveIn?.contacts ?? []).filter(contact => contact.mail === 'stopped')
    const stopped = asked.filter(contact => !again(account.id, contact)).map(contact => contact.name)
    const noSurveys = (moveIn?.contacts ?? []).filter(contact => contact.surveys === 'stopped').map(contact => contact.name)
    return [record.sourceId, [account.name, `last day ${account.renewalDate}`, notice(account.noticeDays), ...unfollowed(payload), ...(moveIn ? [
      moveIn.owner?.name ?? 'no colleague named',
      ...counted(moveIn.contacts.length, 'contact', 'contacts'),
      ...(stopped.length ? [`asked for no mail: ${stopped.join(', ')}`] : []),
      ...yesStays(asked.filter(contact => again(account.id, contact)).map(contact => contact.name)),
      ...(noSurveys.length ? [`asked for no surveys: ${noSurveys.join(', ')}`] : []),
      ...counted(moveIn.openWork.length, 'open task', 'open tasks'),
      ...counted(moveIn.notes.length, 'note', 'notes'),
    ] : [])].join(' · ')]
  }))
}
