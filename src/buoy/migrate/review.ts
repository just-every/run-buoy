import type { SourceBundle } from '../../modules/import-kit/src/types'
import type { ImportedAccount } from '../imports/validation'
import { KIND } from '../imports/source'

const counted = (count: number, one: string, many: string) => count ? [`${count} ${count === 1 ? one : many}`] : []

/** What a person can recognise a customer by, for the page where they approve the plan. */
export function reviewedCustomers(source: SourceBundle): Record<string, string> {
  return Object.fromEntries(source.records.filter(record => record.kind === KIND).map(record => {
    const { account } = record.payload as unknown as { account: ImportedAccount }
    const { moveIn } = account
    return [record.sourceId, [account.name, `last day ${account.renewalDate}`, ...(moveIn ? [
      moveIn.owner?.name ?? 'no colleague named',
      ...counted(moveIn.contacts.length, 'contact', 'contacts'),
      ...counted(moveIn.contacts.filter(contact => contact.mail === 'stopped').length, 'asked for no mail', 'asked for no mail'),
      ...counted(moveIn.openWork.length, 'open task', 'open tasks'),
      ...counted(moveIn.notes.length, 'note', 'notes'),
    ] : [])].join(' · ')]
  }))
}
