/** What a sheet can also say about a customer: the colleague who looks after
 * them, one contact, their wish for no mail or no surveys, the yearly amount and
 * a note. All of it is kept as the sheet says it. */
export const sheetFields=['ownerEmail','contactName','contactEmail','askedForNoMail','askedForNoSurveys','contractAmount','contractCurrency','note'] as const

/** What the old product said about one customer, kept read-only on the account
 * so the people and agents who take over can see it and act on it. Amounts are
 * the source's own words, never confirmed terms. */
export interface CarriedContact { id: string; name: string; email: string | null; mail: 'stopped' | 'not-stopped'; surveys?: 'stopped' }
export interface CarriedWork { id: string; title: string; dueDate: string | null; assignee: string | null; assigneeEmail: string | null; playbook: string | null; detail: string | null }
export interface CarriedNote { id: string; on: string | null; text: string; sentiment: string | null }
export interface CarriedPlaybook { id: string; name: string; startedOn: string | null; done: string[]; remaining: string[] }
export interface MoveInRecord {
 source: string; sourceId: string
 owner: { name: string; email: string } | null
 /** The previous product's own score. Its scale and bands are not carried. */
 healthScore: string | null
 contract: { amount: string | null; currency: string | null; startDate: string | null }
 contacts: CarriedContact[]; openWork: CarriedWork[]; notes: CarriedNote[]; playbooks: CarriedPlaybook[]
}
