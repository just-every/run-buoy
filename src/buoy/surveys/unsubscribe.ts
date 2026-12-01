import { runtimeBindings, type Bindings } from '../../auth.server'
import { digest } from '../access'
import { stmt } from '../core'

function page(title: string, content: string, status = 200) {
 return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><main><h1>${title}</h1>${content}</main></html>`, {
  status,
  headers: {
   'content-type': 'text/html; charset=utf-8',
   'cache-control': 'no-store',
   'referrer-policy': 'no-referrer',
   'x-content-type-options': 'nosniff',
   'content-security-policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  },
 })
}

async function oneClick(request: Request) {
 const contentType = request.headers.get('content-type') ?? ''
 if (!/^(application\/x-www-form-urlencoded|multipart\/form-data)(?:\s*;|$)/i.test(contentType)) return false
 const input = request.body?.getReader()
 if (!input) return false
 const bytes = new Uint8Array(4096)
 let size = 0
 try {
  for (;;) {
   const { value, done } = await input.read()
   if (done) break
   if (size + value.length > bytes.length) {
    void input.cancel().catch(() => {})
    return false
   }
   bytes.set(value, size)
   size += value.length
  }
  const form = await new Response(bytes.subarray(0, size), { headers: { 'content-type': contentType } }).formData()
  return Array.from(form.keys()).length === 1 && form.get('List-Unsubscribe') === 'One-Click'
 } catch {
  return false
 }
}

export async function unsubscribeFromSurveys(request: Request, original: Bindings, token: string) {
 const env = runtimeBindings(original), url = new URL(request.url)
 const notFound = () => page('Unsubscribe link unavailable', '<p>This survey invitation link is unavailable.</p>', 404)
 if (url.origin !== env.AUTH_ORIGIN || (request.headers.has('host') && request.headers.get('host') !== url.host)
  || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(token)) return notFound()
 const db = env.DB, hash = await digest(token)
 const invitation = `FROM buoy_survey_unsubscribe_links l JOIN buoy_survey_invitations i ON i.id=l.invitation_id
  WHERE l.token_hash=?`
 const exists = stmt(db, `SELECT 1 ${invitation}`, hash)
 // Mail scanners often follow links. Only a POST changes the preference.
 if (request.method !== 'POST') {
  if (!await exists.first()) return notFound()
  return page('Unsubscribe from survey invitations',
   '<p>Stop future survey invitations from this company.</p><form method="post"><button name="List-Unsubscribe" value="One-Click">Unsubscribe</button></form>')
 }
 if (!await oneClick(request)) return page('Invalid unsubscribe request', '<p>Open the invitation link and select Unsubscribe.</p>', 400)
 const stamp = Date.now()
 const [link] = await db.batch([
  exists,
  stmt(db, `INSERT OR IGNORE INTO buoy_survey_opt_outs(recipient_key,person_id,opted_out_at)
   SELECT 'email:'||i.recipient_hash,NULL,? ${invitation}`, stamp, hash),
  stmt(db, `INSERT OR IGNORE INTO buoy_survey_opt_outs(recipient_key,person_id,opted_out_at)
   SELECT 'person:'||i.person_id,i.person_id,? ${invitation}`, stamp, hash),
 ])
 if (!link.results.length) return notFound()
 return page('You’re unsubscribed', '<p>You’ll no longer receive survey invitations from this company.</p>')
}

export function localInvitationPage(html: string) {
 return page('Local survey invitation', html)
}
