import {runScheduledAi} from './buoy/ai/schedules'
import {snapshotForecast} from './buoy/renewals/forecast'
import {reconcileBilling} from './buoy/billing'
import {runPlaybooks} from './buoy/play/engine'
import {advanceJourneys} from './buoy/inapp/journey-engine'
import {generateRenewals} from './buoy/renewals'
import {recalculateScorecards} from './buoy/scorecards'
import {dispatchHealthWebhooks} from './buoy/integration/webhook-delivery'
import { scheduledConnections } from './buoy/connectors/sync'
import { importDoorResponse } from './buoy/imports/door'
import {giveNamedAccounts} from './buoy/imports/late-owners'
import { agentDoorResponse } from './buoy/door'
import { legacyCommands } from './buoy/door/legacy'
import { scheduledSegments } from './buoy/segments'
import { withDemo } from './modules/demo/index.mjs'
import { seedDemo } from './demo'
import { rejectedResponse } from './base/rejected-response'
import start from '@tanstack/react-start/server-entry'
import { Hono } from 'hono'
import { dispatch } from './base/dispatch'
import { staticAssetResponse } from './base/static-assets'
import { deploymentHealth } from './base/deployment-health'
import { lobbyResponse } from './base/lobby'
import { setupStateResponse } from './base/setup-state'
import { authResponse, runtimeBindings, type Bindings } from './auth.server'
import { identity } from './identity'
import { buoyApi } from './buoy/api'
import { buoyPage } from './buoy/ui/index'
import { runNotifications } from './buoy/notify-mail'
import {runOnboarding} from './buoy/onboarding/follow-through'
import { runReminders } from './buoy/reminders'
import { runNoticeMails } from './buoy/notice/mail'
import { surveyReplyPage } from './buoy/surveys/page'
import { outreachReplyPage } from './buoy/outreach/page'
import { tellStops } from './buoy/outreach/stops'
import { version } from '../package.json'

const api = new Hono<{ Bindings: Bindings }>()
api.route('/', buoyApi)
api.get('/health', (context) => context.json({ status: 'ok', version, ...deploymentHealth(context.env) }))

// Start documents keep their own cache policy and add no-transform, so no proxy
// rewrites the HTML React hydrates (Cloudflare's email address obfuscation
// honours it; src/base/hydration/README.md).
function noTransform(response: Response): Response {
  const headers = new Headers(response.headers), policy = headers.get('cache-control')
  headers.set('cache-control', policy ? `${policy}, no-transform` : 'no-transform')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export default withDemo({
  async fetch(request, env, execution) {
    const asset = await staticAssetResponse(request, env)
    if (asset) return asset
    const survey = await surveyReplyPage(request, runtimeBindings(env))
    if (survey) return survey
    const reply = await outreachReplyPage(request, runtimeBindings(env))
    if (reply) {
      // Written down first. The company's mail relay hears of a stop right after, and the hourly job tries again.
      if (request.method === 'POST' && reply.ok) execution.waitUntil(tellStops(runtimeBindings(env)))
      return reply
    }
    const agents = await agentDoorResponse(request, env)
    if (agents) return rejectedResponse(request, agents)
    const legacy = await legacyCommands(request, env)
    if (legacy) return rejectedResponse(request, legacy)
    const door = await importDoorResponse(request, env)
    if (door) {
      if(!['GET','HEAD'].includes(request.method)&&door.ok)await recalculateScorecards(env.DB)
      if (door.ok && new URL(request.url).pathname === '/api/operator/import/apply') execution.waitUntil(tellStops(runtimeBindings(env)))
      return door
    }
    const auth = await authResponse(request, env)
    if (auth) return auth
    // The installed variant: the Lobby at / and the public claim state it reads.
    // Local dev serves the saved origin's data at its own port (RER_DEV_ORIGIN).
    const page = await buoyPage(request, runtimeBindings(env), req => Promise.resolve(buoyApi.fetch(req, runtimeBindings(env), execution)))
    if (page) return page
    const state = await setupStateResponse(request, runtimeBindings(env))
    if (state) return state
    const lobby = await lobbyResponse(request, runtimeBindings(env), identity)
    if (lobby) return lobby
    return rejectedResponse(request, await dispatch(request, () => api.fetch(request, env, execution), async () => noTransform(await start.fetch(request))))
  },
  // PLAY-002: hourly task reminders and escalations (triggers.crons in wrangler.jsonc and deploy.json).
  async scheduled(controller, env) {
    const at = new Date(controller.scheduledTime)
    await tellStops(runtimeBindings(env))
    await scheduledConnections(runtimeBindings(env))
    await reconcileBilling(runtimeBindings(env))
    await giveNamedAccounts(env.DB)
    await generateRenewals(env.DB,at)
    await snapshotForecast(env.DB,at)
    await recalculateScorecards(env.DB,at)
    await scheduledSegments(env.DB, at)
    await runPlaybooks(env,at)
    await advanceJourneys(env.DB,at)
    await runOnboarding(runtimeBindings(env),at)
    await runReminders(runtimeBindings(env), at)
    await runNoticeMails(runtimeBindings(env), at)
    await runNotifications(runtimeBindings(env), at)
    await runScheduledAi(runtimeBindings(env), at)
    await dispatchHealthWebhooks(runtimeBindings(env))
  },
} satisfies ExportedHandler<Bindings>, { seed: seedDemo })
