import branding from '../../branding.json'
import { fontHead } from '../../base/font-head'
import { admitted } from '../../base/setup-state'
import { themeFrame } from '../../base/theme-frame'
import type { Bindings } from '../../auth.server'
import { companyProfile, type CompanyProfile } from '../first-run'
import { escape, section } from './html'

function products(profile: CompanyProfile) {
 return profile.offers.length ? '<h2>Products and services</h2><ul>' +
  profile.offers.map(name => `<li>${escape(name)}</li>`).join('') + '</ul>' : ''
}

export function companyWorkspace(profile: CompanyProfile) {
 const offers = profile.offers.length ? `<p>Products and services: ${escape(profile.offers.join(', '))}.</p>` : ''
 const about = profile.about ? `<p>${escape(profile.about)}</p>` : ''
 return section(`${branding.name} customer success`,
  about + offers + '<p>Use confirmed contract dates and billing and support evidence when preparing renewal work. ' +
  'Share reviewed success plans with the customer contacts who need access.</p>' +
  '<p><a href="/">Open the customer support page</a></p>', 'company-customer-success')
}

export async function customerHome(request: Request, env: Bindings): Promise<Response | null> {
 if (env.RER_DEMO === '1' || new URL(request.url).pathname !== '/' || !admitted(request, env.AUTH_ORIGIN)) return null
 if (!['GET', 'HEAD'].includes(request.method)) return null
 const profile = await companyProfile(env.DB)
 if (!profile) return null

 const title = 'Customer success'
 const { head, htmlClass, brand, policy } = await themeFrame({
  href: '/rer-theme.css', productName: branding.name, accentColor: branding.primaryColor,
 })
 const mailbox = profile.email && encodeURIComponent(profile.email).replace('%40', '@')
 const contact = [
  profile.email ? `<li><a href="mailto:${mailbox}">${escape(profile.email)}</a></li>` : '',
  profile.phone ? `<li>${escape(profile.phone)}</li>` : '',
  profile.website ? `<li><a href="${escape(profile.website)}">Visit ${escape(branding.name)}’s website</a></li>` : '',
 ].join('')
 const body = `<!doctype html><html lang="en"${htmlClass}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${title} · ${escape(branding.name)}</title>${fontHead}${head}</head><body><main>${brand}<h1>${title}</h1>
 ${profile.about ? `<p>${escape(profile.about)}</p>` : ''}${products(profile)}
 ${contact ? `<h2>Contact us</h2><ul>${contact}</ul>` : ''}
 <p><a href="/portal">Open your shared plans</a> if you’ve received an invitation.</p>
 <p><a href="/app">Staff workspace</a></p></main></body></html>`
 return new Response(request.method === 'HEAD' ? null : body, {headers: {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'content-security-policy': `default-src 'none'; ${policy}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
 }})
}
