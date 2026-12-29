import type {ScorecardHealth} from '../scorecard-health';
export interface Billing {
  observedAt: string; reference: string; currency: string; totalMinor: number;
  creditsMinor: number; allocatedMinor: number; dueDate: string;
  failedPayment?: { on: string; reason: string };
}
type Support = import('../imports/validation').SupportSnapshot
export interface Account {
  migrationJourneys?:import('../migrate/churnzero-journeys').PausedJourneyDraft[];
  migrationHealth?:import('../migrate/churnzero-health').MigrationHealth;
  moveIn?:import('../migrate/carried').MoveInRecord;
  stripeBilling?:import('../billing-evidence').StripeEvidence|null;
  id: string; name: string; renewalDate: string; noticeDays: number | null; renewalEvidence: string;
  subscription?: import('../subscription').Subscription;
  billing: Billing | null; support: Support | null; revision: string; noticeDate: string | null; ownerId: string | null;
  tier:string|null;stage:string|null;segments:{id:string;name:string;enteredAt:string}[];
  handovers?: {fromId:string|null;toId:string;note:string;actorId:string;recordedAt:string}[];
  health: {communication?:import('../ai/communication-health').CommunicationScore|null; score?:number|null;recalculatedAt?:string;scorecard?:ScorecardHealth; interpretation: string; evaluatedOn: string; status: 'at-risk' | 'healthy' | 'unknown' | 'watch'; reasons: string[]; sentiment: Sentiment | null; evidence: Evidence[] };
  /** Today's band, then each later day before renewal on which today's evidence projects a new band. */
  outlook: { from: string; status: 'at-risk' | 'healthy' | 'unknown' | 'watch' }[];
}
export interface Evidence { kind: 'billing' | 'support'; sourceSystem: 'manual' | 'stripe-test' | null; staleAfterDays: number; missing: boolean; stale: boolean }
export interface Sentiment { rating: 'red' | 'amber' | 'green'; reason: string; by: string; recordedAt: string; expiresOn: string; expired: boolean }
export interface Proposal {
  id: string; accountId: string; kind: 'playbook' | 'renewal';
  payload: { delegatedTask?: boolean; openWorkId?: string; renewalId?: string; riskId?: string; title?: string; dueDate?: string; priority?: string; type?: string; ownerId?: string; outcome?: string; reason?: string; evidence?: string; issueId?: string };
  accountRevision: string; status: 'prepared' | 'approved'; preparedBy: string; preparedAt: string; approvedBy: string | null; approvedAt: string | null;
  /** What one yes to a prepared outcome does. Null when it is outdated and cannot be approved. */
  approval?: string[] | null;
}
export interface Task {
  createdBy: string | null; completedBy: string | null;
  id: string; accountId: string; proposalId: string; title: string; dueDate: string; completedAt: string | null; evidence: string | null;
  /** PLAY-002: the owner, and who handles it today (the cover while the owner is away). */
  ownerId: string | null; handlerId: string | null; priority: string; type: string; outcome: string | null;
}
export interface Person { id: string; displayName: string; role: string; managerId: string | null; away: { coverId: string; startsOn: string; endsOn: string }[] }
export interface Reminder { id: string; kind: 'due-soon' | 'due-today' | 'escalated'; onDate: string; email: string; emailLabel: string; taskId: string; title: string; dueDate: string; accountId: string; accountName: string }
export interface Decision { id: string; decisionConflict?: boolean; sourceGap?: string; accountId: string; renewalId: string | null; proposalId: string; outcome: string; reason: string; evidence: string; renewalDate: string; recordedBy: string; recordedAt: string; approvedBy?: { name: string; at: string } | null; billing?: import('../subscription').BillingConfirmation | null }
export interface State {
  operator: { id: string; displayName: string; role: string }; settings: { staleness: { billingDays: number; supportDays: number }; tasks: { remindDaysBefore: number; escalateAfterDays: number; timeZone: string | null; noticeMail: boolean } };
  accountPicklist?: {key: string; label: string; options: string[]; values: Record<string, string>};
  decisionTerms: import('../renewals/decisions').DecisionTerm[];
  decisionConflicts: import('../renewals/decisions').DecisionConflict[];
  accounts: Account[]; proposals: Proposal[]; tasks: Task[]; decisions: Decision[]; people: Person[]; notifications: Reminder[];
}
export type Api = (request: Request) => Promise<Response>;
export type Fields = Record<string, string>;
export interface Job { id: string; state: string; operationKey?: string; checkpoint?: number; total?: number; error?: string | null; [key: string]: unknown }
/** A prepared draft somebody can still approve: neither the account nor its renewal changed since. */
export const awaitsApproval = (proposal: Proposal, account: Pick<Account, 'revision'>) => proposal.status === 'prepared' && proposal.accountRevision === account.revision && proposal.approval !== null;
export const canManage = (state: State) => ['owner', 'admin'].includes(state.operator.role);
export const personName = (state: State, id: string | null) => state.people.find(person => person.id === id)?.displayName ?? (id ? 'A former team member' : 'No one');
