import { runtimeBindings, type Bindings } from '../../auth.server'
// @ts-expect-error The vendored mail facade has no TypeScript declaration.
import { applyUnsubscribeHeaders } from '../../modules/mail/index.mjs'
import { createD1DevelopmentOutbox, type DevelopmentMessage } from '../../modules/mail/src/development/index.mjs'
import { digest } from '../access'
import { accountAudit } from '../audit-records'
import { authority, guard, id, insist, requirePerson, stmt, text, type Actor } from '../core'
import { businessSettings } from '../door/business'
import { privacyFingerprint, replayKey } from '../privacy/replay'
import { escape } from '../ui/html'
import { surveyReader } from './read'

const DAY = 86400000
export const UNSUBSCRIBE_PATH = '/api/surveys/unsubscribe/'

type InvitationStatus = 'captured' | 'opted-out' | 'cooldown'
type Invitation = { id: string; person: string; surveyName: string; status: InvitationStatus; attemptedAt: number; canPreview: number }

// Live customer delivery requires the verified-domain sending path in EMAIL-003.
const localOutbox = (env: Bindings) => env.AUTH_LOCAL === 'true' && env.MAIL_PROVIDER === 'development'

export async function invitationState(env: Bindings, actor: Actor, accountId: string) {
 await surveyReader(env.DB, actor)
 const canCapture = localOutbox(env) && ['owner', 'admin'].includes(actor.role)
 const { results } = await stmt(env.DB, `SELECT i.id,p.name AS person,i.survey_name AS surveyName,i.status,i.attempted_at AS attemptedAt,
   (? AND EXISTS(SELECT 1 FROM rer_mail_development_outbox o WHERE o.id=i.id AND o.created_at>?)) AS canPreview
  FROM buoy_survey_invitations i JOIN buoy_customer_people p ON p.id=i.person_id
  WHERE i.account_id=? ORDER BY i.attempted_at DESC,i.id LIMIT 50`,
  Number(canCapture), Date.now() - 7 * DAY, accountId).all<Invitation>()
 return { canCapture, invitations: results }
}

export async function captureInvitation(original: Bindings, actor: Actor, accountId: string, input: Record<string, unknown>) {
 requirePerson(actor)
 const env = runtimeBindings(original)
 insist(localOutbox(env), 'Survey invitations are available in the local development outbox.', 409)
 const db = env.DB
 const personId = text(input.personId, 'Survey contact', 100)
 const email = text(input.email, 'Recipient email', 254).toLowerCase()
 const surveyName = text(input.surveyName, 'Survey name', 200)
 const link = text(input.surveyUrl, 'Survey URL', 2000)
 const surveyUrl = URL.canParse(link) ? new URL(link) : null
 insist(surveyUrl?.protocol === 'https:' && !surveyUrl.username && !surveyUrl.password, 'Enter an HTTPS survey URL.')
 insist(!/[<>]/.test(email), 'Enter a single valid recipient email.')
 const from = env.MAIL_FROM
 insist(from, 'The local mail sender is unavailable.', 503)

 const invitationId = id()
 const token = id()
 const unsubscribeUrl = new URL(UNSUBSCRIBE_PATH + token, env.AUTH_ORIGIN)
 const company = await businessSettings(env).resolve('display_name', 'Buoy')
 const intro = `${company} invites you to complete ${surveyName}.`
 const draft = {
  deliveryId: invitationId, from, to: [email], subject: 'Your survey invitation',
  text: `${intro}\n\nTake the survey: ${surveyUrl.href}\n\nUnsubscribe from survey invitations: ${unsubscribeUrl.href}`,
  html: `<p>${escape(intro)}</p><p><a href="${escape(surveyUrl.href)}">Take the survey</a></p><p><a href="${escape(unsubscribeUrl.href)}">Unsubscribe from survey invitations</a></p>`,
  ...(unsubscribeUrl.protocol === 'https:' ? { unsubscribe: { url: unsubscribeUrl.href, oneClick: true } } : {}),
 }
 let message: DevelopmentMessage
 try {
  message = applyUnsubscribeHeaders(draft, 'development')
 } catch (error) {
  if ((error as { code?: string }).code === 'invalid_address') insist(false, 'Enter a single valid recipient email.')
  throw error
 }
 const [legacyHash, tokenHash, replay] = await Promise.all([digest(email), digest(token), replayKey(db)])
 const recipientHash = 'hmac:' + await privacyFingerprint(replay.key, ['survey-mailbox', legacyHash])
 const stamp = Date.now()
 const captured = "EXISTS(SELECT 1 FROM buoy_survey_invitations WHERE id=? AND status='captured')"
 const [,,,,attempt] = await db.batch([
  authority(db, actor, true),
  replay.guard(),
  guard(db, 'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=?)', accountId),
  guard(db, `EXISTS(SELECT 1 FROM buoy_customer_memberships m JOIN buoy_customer_people p ON p.id=m.person_id
   WHERE m.account_id=? AND p.id=? AND p.kind='contact')`, accountId, personId),
  stmt(db, `INSERT INTO buoy_survey_invitations(id,account_id,person_id,recipient_hash,survey_name,attempted_at,status)
   VALUES(?,?,?,?,?,?,CASE
    WHEN EXISTS(SELECT 1 FROM buoy_survey_opt_outs WHERE recipient_key IN (?,?,?)) THEN 'opted-out'
    WHEN EXISTS(SELECT 1 FROM buoy_survey_invitations WHERE status='captured' AND person_id=? AND attempted_at>?)
      OR EXISTS(SELECT 1 FROM buoy_survey_invitations WHERE status='captured' AND recipient_hash IN (?,?) AND attempted_at>?) THEN 'cooldown'
    ELSE 'captured' END) RETURNING status`,
   invitationId, accountId, personId, recipientHash, surveyName, stamp,
   'email:' + recipientHash, 'email:' + legacyHash, 'person:' + personId,
   personId, stamp - 90 * DAY, recipientHash, legacyHash, stamp - 90 * DAY),
  ...accountAudit(db, actor, accountId, 'survey.invitation-attempted'),
  stmt(db, `INSERT INTO buoy_survey_unsubscribe_links(token_hash,invitation_id) SELECT ?,? WHERE ${captured}`,
   tokenHash, invitationId, invitationId),
  // Queue within the same D1 transaction as suppression and cooldown so a
  // concurrent opt-out or duplicate send cannot interleave with the outbox write.
  stmt(db, `INSERT INTO rer_mail_development_outbox(id,created_at,message) SELECT ?,?,? WHERE ${captured}`,
   invitationId, stamp, JSON.stringify(message), invitationId),
  stmt(db, `DELETE FROM rer_mail_development_outbox WHERE ${captured} AND created_at<=?`, invitationId, stamp - 7 * DAY),
  stmt(db, `DELETE FROM rer_mail_development_outbox WHERE ${captured} AND sequence NOT IN
   (SELECT sequence FROM rer_mail_development_outbox ORDER BY created_at DESC,sequence DESC LIMIT 100)`, invitationId),
  stmt(db, 'DELETE FROM buoy_assertions'),
 ])
 return { id: invitationId, status: (attempt.results[0] as { status: InvitationStatus }).status }
}

export async function invitationPreview(env: Bindings, actor: Actor, accountId: string, invitationId: string) {
 requirePerson(actor)
 insist(localOutbox(env), 'Local invitation unavailable.', 404)
 insist(await stmt(env.DB, "SELECT id FROM buoy_survey_invitations WHERE account_id=? AND id=? AND status='captured'", accountId, invitationId).first(),
  'Local invitation unavailable.', 404)
 const captured = await createD1DevelopmentOutbox({ db: env.DB }).get(invitationId)
 insist(captured?.message.html, 'Local invitation unavailable.', 404)
 return captured.message.html
}
