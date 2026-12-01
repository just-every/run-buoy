import type {Bindings} from '../../auth.server'
import {insist} from '../core'

// API-001's hosted transport remains under its separate release hold.
export const localHealthWebhooks = (env: Bindings) => env.AUTH_LOCAL === 'true' && env.RER_DEMO !== '1'

export function webhookEndpoint(value: string, env: Bindings): URL {
 let endpoint: URL | undefined
 try { endpoint = new URL(value) } catch { /* A malformed endpoint is refused below. */ }
 insist(endpoint && !endpoint.username && !endpoint.password && !/[?#]/.test(endpoint.href),
  'Enter a webhook URL without credentials, a query string or a fragment.')
 insist(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1',
  'Use an HTTP receiver on 127.0.0.1.')
 const installation = new URL(env.AUTH_ORIGIN)
 insist((endpoint.port || '80') !== (installation.port || (installation.protocol === 'https:' ? '443' : '80')),
  'The endpoint must be separate from this Buoy installation.')
 return endpoint
}
