import {nativeAnswers} from './refusal'
import { runtimeBindings, type Bindings } from '../../auth.server'
import branding from '../../branding.json'
import {relayStops,STOP_ROUND} from '../outreach/company-stops'
import { createAgentDoor, isAgentDoorPath, type Trust } from '../../modules/agent-door/index.ts'
import { businessSettings } from './business'
import { buoyPeople } from './people'
import { currentDoorScopes, doorLocalCredentials, finishLocalDoorRequest, finalizeLocalDoorResponse } from './credentials'
import { withOwnAi } from './own-ai'
import { experimentResource } from './experiments'
import { buoyResources } from './resources'
import { buoyTools } from './tools'
import { withdrawUnpairedHolds } from './unpaired'

export function ownerClaimTrust(original: Bindings): Trust | null {
 const env = runtimeBindings(original)
 const values=[env.RER_OWNER_CLAIM_PUBLIC_KEYS,env.RER_OWNER_CLAIM_ISSUER,env.RER_OWNER_CLAIM_INSTALLATION_ID]
 if(!values.some(Boolean))return null
 if (!env.RER_OWNER_CLAIM_PUBLIC_KEYS || !env.RER_OWNER_CLAIM_ISSUER || !env.RER_OWNER_CLAIM_INSTALLATION_ID) throw new Error('Incomplete owner-claim trust')
 return { issuer: env.RER_OWNER_CLAIM_ISSUER, installationId: env.RER_OWNER_CLAIM_INSTALLATION_ID, appOrigin: env.AUTH_ORIGIN, publicKeys: JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS) }
}

export function buoyDoor(original: Bindings, name = branding.name) {
 const env = runtimeBindings(original)
 return createAgentDoor({
  answers: nativeAnswers,
  seed: 'buoy', name, specialist: 'customer success operator', origin: env.AUTH_ORIGIN, db: env.DB,
  instructions: 'Buoy knows only the customers recorded here, and an empty buoy.renewals.list means there are none yet. A customer who signed in another tool, such as Platter or Nectar, must be brought over: compare the signed customers there with buoy.renewals.list and add each missing one, or its renewal is missed. A contract end and a renewal date are the last covered day. ARR is a yearly rate, so read termMinor for what a shorter term is worth. To move a company here from another product, prepare the whole export with buoy.import.plan, give the owner its reviewUrl, and compare the result with the export through buoy.import.read. With separate signed account.save and account.contract consent, add each customer with buoy.account.save and what they bought with buoy.account.contract, then refresh billing and support evidence with buoy.account.save. Work renewals in the order of the buoy.renewals.list worklist cohort. Before anybody asks the customer, the owner decides whether to offer another term and at what price: for an open renewal with no offer, give the owner its offerHref. When another tool holds the billing, carry failed payments, changed amounts, cancellations and terms to the matching account ID with an owner-issued integration token; /api/buoy/v1/openapi.json on this installation describes the call. Keep renewalDate until the renewal decision is approved or recorded. While an account carries a reported subscription, reports count its renewal only once the decision’s billing status is confirmed. An approved amount can remain true as history. A sourceIssue or sourceGap leaves the yearly change unresolved. Check the signed sources with the owner and keep the final decision closed. Carried billing is evidence, not provider verification. With separate signed renewals.update consent, read the linked renewal for pipelineUpdate and use buoy.renewals.update on one assigned open renewal. Read it again to confirm the change. With separate signed renewals.forecast consent, use buoy.renewals.forecast for private UTC month or quarter ARR totals and closed-period accuracy. For changes on recorded contracts, compare resolvedDueArrMinor and resultArrMinor in each currency’s confirmed pairs. When it gives a sum in question, or a worklist row carries a one-agreement-or-two signal, tell the owner, and answer it with buoy.renewal.agreement only from evidence. Reconcile terms due in a UTC window with buoy.renewals.retention under separate signed renewals.retention consent. For a signed Business delegation, use buoy.sponsor.read for role status alone or buoy.account.inspect for private onboarding and recovery work. Use buoy.task.create for a delegated private follow-up or buoy.playbook.prepare for a proposal only. With separate signed scopes, use buoy.playbook.list on an assigned account. Copy the selected enroll object into buoy.playbook.enroll. After every step read buoy.playbook.progress and use its next.args with the indicated buoy.playbook.advance or buoy.playbook.send. A recorded outcome cannot be undone. With separate signed renewal.record consent, pass a proposal from buoy.renewal.prepare that names its renewalId to buoy.renewal.record once the customer has answered. When the customer also agreed the next terms, prepare them in the same call as nextContract, so one decision covers the outcome, the terms and the renewal date. Then read the result with buoy.renewals.retention. Wait for person gates and reconcile uncertain handoffs without sending again. Never repeat an approval_uncertain action, which can arrive with HTTP 200. Ask staff to check the records. Use buoy.playbook.stop with the stop object. With separate task.complete consent, inspect completableTaskIds and use buoy.task.complete to record internal work on your own follow-up. Read contactRequests and contactRequestsOmitted in the worklist, even for unassigned accounts. A stop withdraws the request on that message alone. Check the current request in buoy.account.inspect and tell your sponsor. With task.complete use buoy.outreach.answered only after a person confirms what was done. For signed experiments, use buoy.experiment.enroll on your preparation and buoy.experiment.complete for each private agenda with separate consent. Use exact IDs and revisions. Follow company review and approval decisions at /agents. For a permitted check-in, read outreach in the renewal resource: it names the route, the exact approved text and what holds the message, then use buoy.outreach.send. Its com.runeditrun/standing entry in tools/list says whether the owner is asked first: needed means the first one waits for the owner’s yes on the exact words, and a lasting yes lets later ones go without asking. When a call answers approval_required, give the owner the approval link, or pass business_request on unchanged to the Business tool it names, then repeat the same call with the same key for the outcome. Record only what the customer or a source said. Never infer customer confirmation, renewal, ARR or send permission from an action. See /docs/agents. '+STOP_ROUND('buoy',!!relayStops(env)),
  capabilities: ['tools', 'policy', 'pause', 'audit', 'idempotency', 'resources'],
  trust: ownerClaimTrust(env), tools: buoyTools(env), resources: [...buoyResources(env), experimentResource(env)], people: buoyPeople(env),
  notTools: [
   {clauses:['HTTP-001'],reason:'installation'},
   {clauses:['RESTORE-001','SCALE-001','BOUNDARY-001','BOUNDARY-002','BOUNDARY-003','BOUNDARY-004','BOUNDARY-005'],reason:'installation'},
   {clauses:['SITE-001','STYLE-001','A11Y-001'],reason:'screen'},
   {clauses:['MOBILE-001'],reason:'device'},
  ],
  localCredentials: doorLocalCredentials(env), currentScopes: principal => currentDoorScopes(env, principal),
 })
}

/** Both signed doors must precede ordinary application authentication redirects. */
export async function agentDoorResponse(request: Request, original: Bindings): Promise<Response | null> {
 const env = runtimeBindings(original), path = new URL(request.url).pathname
 if (['/api/rer/business-settings', '/rer-business-logo', '/rer-business.css'].includes(path)) return businessSettings(env).handle(request)
 if (!isAgentDoorPath(path)) return null
 const url=new URL(request.url)
 if(url.origin!==env.AUTH_ORIGIN || request.headers.has('host')&&request.headers.get('host')!==url.host)return Response.json({code:'origin_refused'},{status:403})
 if(!ownerClaimTrust(env))await withdrawUnpairedHolds(env.DB)
 const name = await businessSettings(env).resolve('display_name', branding.name)
 try {
  const response = await buoyDoor(env, String(name)).handle(request)
  return response ? await withOwnAi(env, request, await finalizeLocalDoorResponse(request, response)) : null
 } catch (cause) {
  await finishLocalDoorRequest(request, 500)
  throw cause
 }
}
