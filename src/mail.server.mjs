import { createMailSender } from './modules/mail/index.mjs'

// Mail off (MAIL_PROVIDER=none): every send is refused, with no sender or key.
const mailOff = { async send() { return { status: 'rejected', provider: 'none', providerMessageId: null, code: 'mail_off' } } }

// The Business relay names why it refused a recipient. The shared adapter
// drops error bodies, so read only its plain identifiers here, never its text.
const identifier = value => typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value) ? value : null
async function refusalName(response) {
  const reader = response.body?.getReader(), decoder = new TextDecoder()
  let raw = ''
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    raw += decoder.decode(value, { stream: true })
    if (raw.length > 4096) { void reader.cancel(); return null }
  }
  try {
    const body = JSON.parse(raw), error = body?.error
    const code = identifier(body?.code) ?? identifier(error?.code) ?? identifier(error)
    const reason = identifier(body?.reason) ?? identifier(error?.reason)
    return code && (reason ? code + ':' + reason : code)
  } catch { return null }
}
async function relayed(sender, message, kind) {
  let refusal = null
  const result = await sender({ async fetch(url, init) {
    const response = await fetch(url, kind ? { ...init, body: JSON.stringify({ ...JSON.parse(init.body), kind }) } : init)
    if (response.status !== 403) return response
    refusal = await refusalName(response).catch(() => null)
    return new Response(null, { status: 403 })
  } }).send(message)
  return result.status === 'rejected' && refusal ? { ...result, refusal } : result
}

// Construct only on a send: first-owner setup never depends on mail credentials.
export function operatorMail(env, kind) {
  if (env.MAIL_PROVIDER === 'none') return mailOff
  if (env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true') {
    return createMailSender({ provider: 'development', mode: 'development' })
  }
  if (!env.MAIL_PROVIDER || env.MAIL_PROVIDER === 'development') return undefined

  return {
    async send(message) {
      if (!['rer', 'resend', 'sendgrid', 'cloudflare'].includes(env.MAIL_PROVIDER)) {
        throw new Error('unsupported_mail_provider')
      }
      const sender = dependencies => createMailSender({
        provider: env.MAIL_PROVIDER,
        mode: 'production',
        apiKey: env.MAIL_API_KEY,
        ...(env.MAIL_PROVIDER === 'rer' && env.MAIL_RELAY_URL?.trim() ? { relayUrl: env.MAIL_RELAY_URL } : {}),
        ...(env.MAIL_PROVIDER === 'cloudflare' ? { accountId: env.MAIL_ACCOUNT_ID } : {}),
      }, dependencies)
      return env.MAIL_PROVIDER === 'rer' ? relayed(sender, message, kind) : sender().send(message)
    },
  }
}

// Sign-in links and invitations. The relay refuses a letter to a person who said stop; this mark tells it that these are none.
export const signInMail = env => operatorMail(env, 'auth')
