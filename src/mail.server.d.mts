import type { MailSender } from './modules/operator-auth/index.mjs'
import type { Bindings } from './auth.server'
export function operatorMail(env: Bindings): MailSender | undefined
/** For sign-in links and invitations only: these still reach a person who said stop. */
export function signInMail(env: Bindings): MailSender | undefined
