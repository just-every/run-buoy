// The mail service's own refusal proves nothing was sent. Only that leaves
// the opportunity open to a fresh request. Every other outcome is final.
export const REOPENED="route='mail' AND status='http-error' AND response IS NULL"

/** The renewal a message belongs to: its own, or the one its renewal was joined into. */
export const messageOf=(renewalId:string)=>`${renewalId} IN (o.renewal_id,o.joined_id)`
