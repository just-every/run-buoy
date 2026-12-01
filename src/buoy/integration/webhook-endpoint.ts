import {isIP} from 'node:net'
import type {Bindings} from '../../auth.server'
import {insist} from '../core'

export function webhookEndpoint(value: string, env: Bindings): URL {
 let endpoint: URL | undefined
 try { endpoint = new URL(value) } catch { /* A malformed endpoint is refused below. */ }
 insist(endpoint && !endpoint.username && !endpoint.password && !endpoint.hash && !endpoint.search,
  'Enter a webhook URL without credentials, a query string or a fragment.')
 const host = endpoint.hostname
 const loopback = env.AUTH_LOCAL === 'true' && endpoint.protocol === 'http:' && host === '127.0.0.1'
 const publicHost = host.includes('.') && !host.endsWith('.') && !isIP(host) && !host.startsWith('[')
  && !/\.(localhost|local|internal|lan|home|test|invalid|example|onion|arpa)$/.test(host)
 insist(loopback || (endpoint.protocol === 'https:' && !endpoint.port && publicHost),
  'Use an HTTPS webhook URL on a public hostname.')
 insist(host !== new URL(env.AUTH_ORIGIN).hostname || (loopback && endpoint.origin !== env.AUTH_ORIGIN),
  'The endpoint must be separate from this Buoy installation.')
 return endpoint
}
