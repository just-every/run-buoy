import {managerOutreach} from './outreach/report'
import {configurationApi} from './ai/configuration'
import {trustApi} from './data-trust'
import {portalApi,sharingState,sharePlan,withdrawPlan} from './portal'
import {withdrawable} from './withdrawal'
import {integrationApi} from './integration'
import {aiApi} from './ai'
import {holdState} from './ai/hold'
import {communicationApi} from './ai/communications'
import {scheduleApi} from './ai/schedules'
import {experimentsApi,proposeExperiment,experimentReport} from './experiments'
import {reviewsApi} from './reviews'
import {reportsApi} from './reports'
import {forecastApi,forecastState,overrideForecast} from './renewals/forecast'
import {plansApi} from './plans'
import {onboardingApi} from './onboarding'
import {scopedRenewalApprovals,approveScopedRenewal} from './roles/renewal-approval'
import {scopedRetentionReport,scopedRetentionExport} from './roles/reports'
import {editScopedAccount} from './roles/account-edit'
import {refreshAccountConsumers} from './account-consumers'
import {scopedWorkspaceHome} from './roles/workspace'
import {refreshBillingConsumers} from './billing-consumers'
import {billingApi,billingIngest} from './billing'
import {roleAccess,projectState,scopedSearch,rolesState,saveRole,assignRole,clearAssignment} from './roles'
import {retentionReport} from './revenue/retention'
import {fxState,publishRates} from './revenue/fx'
import {playIngest} from './play/intake'
import {playApi} from './play'
import {runPlaybooks,alertFailures} from './play/engine'
import {accountActivity} from './activity'
import {linkedIssues,linkIssue,releaseIssue} from './issues'
import {setScorecardAssignment} from './scorecards/assignments'
import {hierarchyApi} from './hierarchy'
import {workspaceApi} from './workspace'
import {noticeApi} from './notice/page'
import {leaveApi} from './leave'
import {meetingsApi,supportsScopedMeetings} from './meetings'
import {renewalsApi,generateRenewals} from './renewals'
import {expansionsApi} from './expansions'
import {refreshRenewalFields} from './renewals/fields'
import {privacyApi} from './privacy'
import {surveyState,recordResponse} from './surveys'
import {invitationOutbox,inviteContact} from './surveys/invitations'
import {resolveRevenueReconciliation} from './revenue/reconciliation'
import {revenueState,saveContract} from './revenue'
import {scorecardState,previewScorecard,publishScorecard,recalculateScorecards} from './scorecards'
import {accountScorecardHistory} from './scorecards/history'
import {search} from './search'
import {consumerState,saveConsumer} from './adoption/consumers'
import {recordAdoptionAlerts} from './adoption/consumers-alerts'
import {dismissAdoptionAlert} from './adoption/dismissals'
import {inappIngest,inappAdmin} from './inapp'
import {peopleApi,refreshPeople} from './people'
import { adoptionState, saveDefinition, saveSeats, savePersonLicense, adoptionCsv } from './adoption'
import { connectionsApi } from './connectors'
import {usageIngest,usageAdmin} from './usage';
import {fieldsState,saveField,saveValues,previewField,refreshFields} from './fields'
import {accountCustomObjects,createCustomObject,customObjectDefinitions,saveCustomObjectRecord} from './custom-objects'
import { startOutcome } from './outcomes'
import { observeOutcomes } from './outcomes/observe'
import { outcomeState, outcomeReport, outcomeCsv } from './outcomes/report'
import { Hono } from 'hono'
import {runtimeBindings,type Bindings} from '../auth.server'
import { actorFor, jsonBody, mintAgent } from './access'
import { guard, Problem, insist, text, date, now, object, requirePerson, stmt, type Actor } from './core'
import { saveAccount, account, state } from './accounts'
import {recordAnswer,recordReply} from './outreach/receiver'
import {answerRequest,contactRequests} from './outreach/requests'
import {tellStops} from './outreach/stops'
import {outreachSettings,saveOutreachMail} from './outreach/mail'
import {permitRenewalMessage} from './outreach/permission'
import {letterAsked,readOfferLetter,sendOfferLetter} from './outreach/offer-letter'
import {approveTogether,togetherState} from './renewals/together'
import {recordStop} from './outreach/recorded-stops'
import {liftCarriedStop} from './outreach/carried-stops'
import { prepare, approve, completeTask, openRisk, approveRiskRemedy, discardRiskDraft } from './work'
import { riskChecklist } from './risk-evidence'
import { recordSentiment, healthOn, today } from './sentiment'
import { setStaleness, setTaskTiming } from './settings'
import { assignAccount, setManager, setAway, tasksOn } from './tasks'
import { auditIfChanged } from './audit-records'
import { audit } from './audit'
import { teamState, saveTeamSettings, previewAssignment, applyAssignment } from './team'
import { departureEvidence, dismissDepartureAlert, inbox, setPreferences, markRead, mention } from './notify'
import { flushNotifications } from './notify-mail'
import { reconcile, segmentState, setTiers, saveSegment, setClassification, segmentReport, reportCsv } from './segments'
import * as imports from './imports/index'
import { COMMANDS, requireCommand, projectAccounts, type AgentCommand } from './agent-policy/policy'
import { beginRequest, checkRequest, finishRequest, refuseRequest } from './agent-policy/requests'
import { agentState, setAgentSettings } from './agent-policy/owner'

export const buoyApi = new Hono<{Bindings: Bindings; Variables: {actor: Actor}}>()
buoyApi.use('/api/buoy/billing/:id/webhook',async(c,next)=>{await next();if(c.res.ok)await refreshBillingConsumers(c.env)})
buoyApi.route('/',integrationApi)
buoyApi.route('/',billingIngest)
buoyApi.route('/',playIngest)
// The company's mail relay hears of a stop right after it is written down here.
for(const path of ['/api/buoy/outreach/*','/api/buoy/accounts/:id/no-mail'])
 buoyApi.use(path,async(c,next)=>{await next();if(c.req.method==='POST'&&c.res.ok)c.executionCtx.waitUntil(tellStops(runtimeBindings(c.env)))})
buoyApi.post('/api/buoy/outreach/reply',c=>recordReply(c.env,c.req.raw))
buoyApi.route('/',usageIngest)
buoyApi.route('/',inappIngest)
buoyApi.use('/api/buoy/*', async (c, next) => {
 c.header('cache-control', 'no-store')
 c.header('x-content-type-options', 'nosniff')
 c.header('referrer-policy', 'no-referrer')
 const actor = await actorFor(c.req.raw, c.env)
 c.set('actor', actor)
 // An authenticated agent always consumes one atomic minute reservation and
 // leaves an attempt and an outcome, including malformed or forbidden requests.
 if (actor.kind === 'agent') {
  const reservation = await beginRequest(c.env.DB, actor, c.req.raw)
  let status = 500
  try {
   if (reservation.requests > actor.agentPolicy!.requestsPerMinute) c.header('Retry-After', String(reservation.retryAfter))
   await checkRequest(c.env.DB, actor, reservation, c.req.raw)
   await next()
   status = c.res.status
   if(c.req.method!=='GET'&&status<400) await flushNotifications(c.env)
  } catch (error) { status = error instanceof Problem ? error.status : 500; throw error }
  finally { await finishRequest(c.env.DB, actor, status) }
  return
 }
 if(c.req.path.startsWith('/api/buoy/portal/')){await next();return}
 if((c.req.method==='GET'&&/^\/api\/buoy\/accounts\/[^/]+\/playbook-email-drafts$/.test(c.req.path))||(c.req.method==='POST'&&/^\/api\/buoy\/accounts\/[^/]+\/playbook-email-drafts\/[^/]+$/.test(c.req.path)))return next()
 // These routes enforce account and configuration authority in their own handlers.
 if(c.req.path==='/api/buoy/custom-objects'||/^\/api\/buoy\/accounts\/[^/]+\/custom-objects(?:\/[^/]+)?$/.test(c.req.path))return next()
 const profile=await roleAccess(c.env.DB,actor)
 if(/^\/api\/buoy\/accounts\/[^/]+\/meetings(?:\/[^/]+)?$/.test(c.req.path))return next()
 if(c.req.method==='GET'&&c.req.path==='/api/buoy/renewals/outreach')return c.json(await managerOutreach(c.env.DB,actor,profile,new URL(c.req.url).searchParams))
 // Requests for contact show and accept only what this person's own accounts allow.
 if(c.req.method==='GET'&&c.req.path==='/api/buoy/contact-requests'||c.req.method==='POST'&&/^\/api\/buoy\/contact-requests\/[^/]+\/answered$/.test(c.req.path))return next()
 if(profile.restricted){
  if((c.req.method==='GET'&&/^\/api\/buoy\/accounts\/[^/]+\/issues$/.test(c.req.path))||
   (c.req.method==='POST'&&/^\/api\/buoy\/accounts\/[^/]+\/issues(?:\/[^/]+\/release)?$/.test(c.req.path)))return next()
  if((['GET','POST'].includes(c.req.method)&&/^\/api\/buoy\/accounts\/[^/]+\/risks$/.test(c.req.path))||
   (c.req.method==='POST'&&/^\/api\/buoy\/(?:accounts\/[^/]+\/risks\/[^/]+\/(?:approve|discard)|tasks\/[^/]+\/complete)$/.test(c.req.path))){
   await next()
   if(c.req.method==='POST'&&c.res.ok)await refreshAccountConsumers(c.env,actor)
   return
  }
  if((c.req.method==='GET'&&c.req.path==='/api/buoy/expansions')||(c.req.method==='PUT'&&/^\/api\/buoy\/expansions\/[^/]+$/.test(c.req.path)))return next()
  if(c.req.method==='POST'&&/^\/api\/buoy\/accounts\/[^/]+\/plans\/[^/]+\/onboarding-approval$/.test(c.req.path))return next()
  if(c.req.method==='GET'&&c.req.path==='/api/buoy/notifications'||c.req.method==='POST'&&/^\/api\/buoy\/notifications\/[^/]+\/read$/.test(c.req.path))return next()
  if(c.req.method==='GET'&&supportsScopedMeetings(profile)&&c.req.query('kind')==='meeting'&&/^\/api\/buoy\/accounts\/[^/]+\/activity$/.test(c.req.path))return next()
  if(['GET','POST'].includes(c.req.method)&&/^\/api\/buoy\/accounts\/[^/]+\/plans$/.test(c.req.path)){await next();if(c.req.method==='POST'&&c.res.ok){await recalculateScorecards(c.env.DB);await observeOutcomes(c.env.DB,actor)}return}
  if((c.req.method==='GET'&&c.req.path==='/api/buoy/reviews')||(c.req.method==='PUT'&&/^\/api\/buoy\/reviews\/[^/]+$/.test(c.req.path)))return next()
  if(c.req.path==='/api/buoy/ai'||(['/api/buoy/ai/questions','/api/buoy/ai/answers'].includes(c.req.path)&&c.req.method==='POST')||(c.req.method==='GET'&&/^\/api\/buoy\/ai\/evidence\/[^/]+\/[^/]+$/.test(c.req.path)))return next()
  if(c.req.method==='GET'&&/^\/api\/buoy\/reports(?:\/|$)/.test(c.req.path)||c.req.method==='POST'&&['/api/buoy/reports','/api/buoy/dashboards'].includes(c.req.path))return next()
  if(c.req.method==='GET'&&c.req.path==='/api/buoy/renewals/forecast')return c.json(await forecastState(c.env.DB,actor,new URL(c.req.url).searchParams))
  if(c.req.method==='POST'&&/^\/api\/buoy\/renewals\/[^/]+\/forecast-override$/.test(c.req.path)){const result=await overrideForecast(c.env.DB,actor,decodeURIComponent(c.req.path.split('/').at(-2)!),await jsonBody(c.req.raw));await refreshAccountConsumers(c.env,actor);return c.json(result)}
  if(c.req.method==='GET'&&c.req.path==='/api/buoy/renewals/approvals')return c.json(await scopedRenewalApprovals(c.env.DB,actor,profile))
  if(c.req.method==='POST'&&/^\/api\/buoy\/proposals\/[^/]+\/approve$/.test(c.req.path)){
   let proposalId:string;try{proposalId=decodeURIComponent(c.req.path.split('/').at(-2)!)}catch{throw new Problem(400,'Invalid proposal reference.')}
   const result=await approveScopedRenewal(c.env.DB,actor,proposalId,await jsonBody(c.req.raw),profile)
   await refreshAccountConsumers(c.env,actor);return c.json(result)
  }
  if(c.req.method==='PATCH'&&/^\/api\/buoy\/accounts\/[^/]+$/.test(c.req.path))return next()
  if(c.req.method==='GET'&&c.req.path==='/api/buoy/state')return c.json(await projectState(c.env.DB,actor,await state(c.env.DB,actor),profile))
  if(c.req.method==='GET'&&['/api/buoy/revenue/retention','/api/buoy/revenue/retention.csv'].includes(c.req.path))return next()
  if(c.req.method==='GET'&&c.req.path==='/api/buoy/workspace/home')return c.json(await scopedWorkspaceHome(c.env.DB,actor,c.req.query('person'),profile))
  if(c.req.method==='GET'&&c.req.path==='/api/buoy/notice-days')return next()
  if(c.req.method==='POST'&&/^\/api\/buoy\/notifications\/[^/]+\/dismiss$/.test(c.req.path))return next()
  if(c.req.method==='GET'&&/^\/api\/buoy\/accounts\/[^/]+\/champion-departures\/[^/]+$/.test(c.req.path))return next()
  if(c.req.method==='GET'&&c.req.path==='/api/buoy/search')return c.json(await scopedSearch(c.env.DB,actor,new URL(c.req.url).searchParams,profile))
  throw new Problem(403,'This door is not available to assigned profiles yet. Scoped account reads, permitted edits, home, search, reports and renewal reviews use their own permissions.')
 }
 await generateRenewals(c.env.DB)
 await refreshPeople(c.env.DB,actor)
 await refreshFields(c.env.DB,actor)
 if(!c.req.path.endsWith('/scorecards/preview'))await recalculateScorecards(c.env.DB)
 await reconcile(c.env.DB, actor)
 await observeOutcomes(c.env.DB,actor)
 await next()
 if(c.req.method!=='GET'&&c.res.status<400){
  const refreshed=refreshAccountConsumers(c.env,actor)
  // What several approvals did is told even when this fails. The next request and the hourly job catch up.
  await(c.req.path==='/api/buoy/renewals/together'?refreshed.catch(error=>console.error('Refresh after several approvals failed',error instanceof Error?error.name:'')):refreshed)
 }
})
buoyApi.onError((error, c) => {
 if (error instanceof Problem) return c.json({error: error.message}, error.status as 400)
 if (/^(IMPORT_|NATIVE_|TARGET_|OPERATION_KEY_|REVIEWED_|JOB_|MAPPING_)/.test(error.message)) return c.json({error: `Move-in refused: ${error.message}. Review the current source and account changes.`}, 409)
 if (/^(account|accounts|upload|Upload|Duplicate account|A reviewed|A nonempty|Account limit)/.test(error.message)) return c.json({error: error.message}, 400)
 // A constraint refusal includes stale concurrent authority/evidence changes;
 // no SQL, bound values or credentials are exposed to the caller.
 if (/constraint|SQLITE_CONSTRAINT/i.test(error.message)) return c.json({error: 'The record or authority changed. Reload and review before trying again.'}, 409)
 console.error('Buoy request failed', error.name)
 return c.json({error: 'The operation could not be completed.'}, 500)
})
buoyApi.route('/',trustApi)
buoyApi.route('/',aiApi)
buoyApi.route('/',configurationApi)
buoyApi.route('/',communicationApi)
buoyApi.route('/',scheduleApi)
buoyApi.route('/',experimentsApi)
buoyApi.route('/',portalApi)
buoyApi.route('/',plansApi)
buoyApi.route('/',onboardingApi)
buoyApi.get('/api/buoy/accounts/:id/portal-sharing',async c=>c.json(await sharingState(c.env.DB,c.get('actor'),c.req.param('id'))))
buoyApi.post('/api/buoy/accounts/:id/portal-sharing',async c=>c.json(await sharePlan(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw)),201))
buoyApi.delete('/api/buoy/accounts/:id/portal-sharing/:grant',async c=>{await jsonBody(c.req.raw);return c.json(await withdrawPlan(c.env.DB,c.get('actor'),c.req.param('id'),c.req.param('grant')))})
buoyApi.route('/',peopleApi)
buoyApi.route('/',privacyApi)
buoyApi.route('/',reviewsApi)
buoyApi.route('/',reportsApi)
buoyApi.route('/',forecastApi)
buoyApi.route('/',renewalsApi)
buoyApi.route('/',expansionsApi)
buoyApi.route('/',workspaceApi)
buoyApi.route('/',leaveApi)
buoyApi.route('/',meetingsApi)
buoyApi.route('/',hierarchyApi)
buoyApi.route('/',playApi)
buoyApi.route('/',usageAdmin)
buoyApi.route('/',noticeApi)
buoyApi.route('/',inappAdmin)
buoyApi.route('/',connectionsApi)
buoyApi.route('/',billingApi)
buoyApi.patch('/api/buoy/accounts/:id',async c=>{const actor=c.get('actor'),saved=await editScopedAccount(c.env.DB,actor,c.req.param('id'),await jsonBody(c.req.raw));await refreshAccountConsumers(c.env,actor);return c.json({id:saved.id,revision:(await account(c.env.DB,saved.id)).revision})})
buoyApi.get('/api/buoy/roles',async c=>c.json(await rolesState(c.env.DB,c.get('actor'))))
buoyApi.post('/api/buoy/roles/definitions',async c=>c.json(await saveRole(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
buoyApi.put('/api/buoy/roles/assignments',async c=>c.json(await assignRole(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
buoyApi.delete('/api/buoy/roles/assignments/:id',async c=>c.json(await clearAssignment(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))))
buoyApi.get('/api/buoy/surveys',async c=>c.json(await surveyState(c.env.DB,c.get('actor'))))
buoyApi.post('/api/buoy/surveys/responses',async c=>c.json(await recordResponse(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
buoyApi.get('/api/buoy/accounts/:id/nps-invitations',async c=>c.json(await invitationOutbox(runtimeBindings(c.env),c.get('actor'),c.req.param('id'))))
buoyApi.post('/api/buoy/accounts/:id/nps-invitations',async c=>c.json(await inviteContact(runtimeBindings(c.env),c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw)),201))
buoyApi.get('/api/buoy/revenue',async c=>c.json(await revenueState(c.env.DB,c.get('actor'),c.req.query('on'))))
buoyApi.get('/api/buoy/revenue/retention',async c=>{const actor=c.get('actor'),profile=await roleAccess(c.env.DB,actor),query=new URL(c.req.url).searchParams;return c.json(await(profile.restricted?scopedRetentionReport(c.env.DB,actor,query,profile):retentionReport(c.env.DB,actor,query)))})
buoyApi.get('/api/buoy/revenue/retention.csv',async c=>c.body(await scopedRetentionExport(c.env.DB,c.get('actor'),new URL(c.req.url).searchParams),200,{'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename=buoy-retention.csv'}))
buoyApi.get('/api/buoy/revenue/rates',async c=>{requirePerson(c.get('actor'));return c.json(await fxState(c.env.DB))})
buoyApi.post('/api/buoy/revenue/rates',async c=>c.json(await publishRates(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
buoyApi.post('/api/buoy/accounts/:id/revenue-reconciliation',async c=>c.json(await resolveRevenueReconciliation(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw)),201))
buoyApi.post('/api/buoy/accounts/:id/contract',async c=>c.json(await saveContract(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw)),201))
buoyApi.put('/api/buoy/accounts/:id/scorecard',async c=>c.json(await setScorecardAssignment(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))))
buoyApi.get('/api/buoy/scorecards',async c=>c.json(await scorecardState(c.env.DB,c.get('actor'))))
buoyApi.post('/api/buoy/scorecards/preview',async c=>c.json(await previewScorecard(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
buoyApi.post('/api/buoy/scorecards/publish',async c=>c.json(await publishScorecard(c.env.DB,c.get('actor'),await jsonBody(c.req.raw) as Record<string,unknown>&{revision:unknown;config:unknown}),201))
buoyApi.get('/api/buoy/adoption/consumers',async c=>c.json(await consumerState(c.env.DB,c.get('actor'))))
buoyApi.post('/api/buoy/adoption/consumers',async c=>c.json(await saveConsumer(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
buoyApi.get('/api/buoy/adoption',async c=>c.json(await adoptionState(c.env.DB,c.get('actor'),new URL(c.req.url).searchParams)))
buoyApi.get('/api/buoy/adoption/report.csv',async c=>c.body(adoptionCsv(await adoptionState(c.env.DB,c.get('actor'),new URL(c.req.url).searchParams)),200,{'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename=adoption.csv'}))
buoyApi.post('/api/buoy/adoption/definitions',async c=>c.json(await saveDefinition(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
buoyApi.put('/api/buoy/adoption/person-licenses',async c=>c.json(await savePersonLicense(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
buoyApi.put('/api/buoy/adoption/seats',async c=>c.json(await saveSeats(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
buoyApi.get('/api/buoy/fields',async c=>c.json(await fieldsState(c.env.DB)))
buoyApi.post('/api/buoy/fields',async c=>c.json(await saveField(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
buoyApi.post('/api/buoy/fields/preview',async c=>c.json(await previewField(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
buoyApi.put('/api/buoy/accounts/:id/fields',async c=>c.json(await saveValues(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))))
buoyApi.get('/api/buoy/custom-objects',async c=>c.json(await customObjectDefinitions(c.env.DB,c.get('actor'))))
buoyApi.post('/api/buoy/custom-objects',async c=>c.json(await createCustomObject(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
buoyApi.get('/api/buoy/accounts/:id/custom-objects',async c=>c.json(await accountCustomObjects(c.env.DB,c.get('actor'),c.req.param('id'))))
buoyApi.put('/api/buoy/accounts/:id/custom-objects/:objectId',async c=>c.json(await saveCustomObjectRecord(c.env.DB,c.get('actor'),c.req.param('id'),c.req.param('objectId'),await jsonBody(c.req.raw))))
buoyApi.get('/api/buoy/outcomes',async c=>c.json(await outcomeState(c.env.DB)))
buoyApi.post('/api/buoy/outcomes',async c=>c.json(await startOutcome(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
buoyApi.get('/api/buoy/outcomes/:id/report',async c=>c.json(await outcomeReport(c.env.DB,c.req.param('id'))))
buoyApi.get('/api/buoy/outcomes/:id/report.csv',async c=>c.body(outcomeCsv(await outcomeReport(c.env.DB,c.req.param('id'))),200,{'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename=playbook-outcomes.csv'}))
buoyApi.get('/api/buoy/segments',async c=>c.json(await segmentState(c.env.DB)))
buoyApi.put('/api/buoy/segments/tiers',async c=>c.json(await setTiers(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
buoyApi.post('/api/buoy/segments',async c=>c.json(await saveSegment(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
buoyApi.put('/api/buoy/accounts/:id/classification',async c=>c.json(await setClassification(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))))
buoyApi.get('/api/buoy/segments/:id/report',async c=>c.json(await segmentReport(c.env.DB,c.req.param('id'))))
buoyApi.get('/api/buoy/segments/:id/report.csv',async c=>{const report=await segmentReport(c.env.DB,c.req.param('id'));return c.body(reportCsv(report),200,{'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename=segment-report.csv'})})
buoyApi.get('/api/buoy/team', async c => c.json(await teamState(c.env.DB,c.get('actor'))))
buoyApi.put('/api/buoy/team/settings', async c => c.json(await saveTeamSettings(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
buoyApi.post('/api/buoy/team/preview', async c => c.json(await previewAssignment(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
buoyApi.post('/api/buoy/team/apply', async c => c.json(await applyAssignment(c.env.DB,c.get('actor'),await jsonBody(c.req.raw))))
buoyApi.get('/api/buoy/notifications', async c => c.json(await inbox(c.env.DB, c.get('actor'))))
buoyApi.get('/api/buoy/accounts/:id/champion-departures/:departureId',async c=>c.json(await departureEvidence(c.env.DB,c.get('actor'),c.req.param('id'),c.req.param('departureId'))))
buoyApi.put('/api/buoy/notifications/preferences', async c => c.json(await setPreferences(c.env.DB, c.get('actor'), await jsonBody(c.req.raw))))
buoyApi.post('/api/buoy/notifications/:id/dismiss',async c=>{
 const db=c.env.DB,actor=c.get('actor'),noticeId=c.req.param('id'),body=await jsonBody(c.req.raw)
 const profile=await roleAccess(db,actor),departure=await dismissDepartureAlert(db,actor,noticeId,body,profile)
 if(departure)return c.json(departure)
 if(profile.restricted)throw new Problem(404,'Departure alert not found.')
 return c.json(await dismissAdoptionAlert(db,actor,noticeId,body))
})
buoyApi.post('/api/buoy/notifications/:id/read', async c => {await jsonBody(c.req.raw); return c.json(await markRead(c.env.DB,c.get('actor'),c.req.param('id')))})
buoyApi.post('/api/buoy/accounts/:id/mentions', async c => c.json(await mention(c.env.DB,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw)),201))
buoyApi.get('/api/buoy/search',async c=>c.json(await search(c.env.DB,c.get('actor'),new URL(c.req.url).searchParams)))
buoyApi.get('/api/buoy/state', async c => c.json(await state(c.env.DB, c.get('actor'))))
buoyApi.post('/api/buoy/accounts', async c => c.json(await saveAccount(c.env.DB, c.get('actor'), await jsonBody(c.req.raw)), 201))
buoyApi.put('/api/buoy/accounts/:id', async c => c.json(await saveAccount(c.env.DB, c.get('actor'), await jsonBody(c.req.raw), c.req.param('id'))))
buoyApi.post('/api/buoy/accounts/:id/sentiment', async c => c.json(await recordSentiment(c.env.DB, c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw)), 201))
buoyApi.post('/api/buoy/accounts/:id/no-mail', async c => c.json(await recordStop(runtimeBindings(c.env), c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw)), 201));
buoyApi.get('/api/buoy/accounts/:id/activity',async c=>c.json(await accountActivity(c.env.DB,c.get('actor'),c.req.param('id'),new URL(c.req.url).searchParams)))
buoyApi.get('/api/buoy/accounts/:id/issues',async c=>c.json(await linkedIssues(c.env.DB,c.get('actor'),c.req.param('id'))))
buoyApi.post('/api/buoy/accounts/:id/issues',async c=>c.json(await linkIssue(c.env.DB,c.get('actor'),c.req.param('id'),(await jsonBody(c.req.raw)).url),201))
buoyApi.post('/api/buoy/accounts/:id/issues/:issueId/release',async c=>c.json(await releaseIssue(c.env.DB,c.get('actor'),c.req.param('id'),c.req.param('issueId'),(await jsonBody(c.req.raw)).shippedOn)))
buoyApi.get('/api/buoy/accounts/:id/risks', async c => {
 const actor = c.get('actor'), db = c.env.DB
 insist(actor.kind === 'person', 'A staff session is required.', 403)
 return c.json(await riskChecklist(db, actor, c.req.param('id'), now()))
})
buoyApi.post('/api/buoy/accounts/:id/risks', async c => c.json(await openRisk(c.env.DB, c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw)), 201))
buoyApi.post('/api/buoy/accounts/:id/risks/:riskId/approve', async c => {
 return c.json(await approveRiskRemedy(c.env.DB, c.get('actor'), c.req.param('id'), c.req.param('riskId'), await jsonBody(c.req.raw)))
})
buoyApi.post('/api/buoy/accounts/:id/risks/:riskId/discard', async c => {
 await jsonBody(c.req.raw)
 return c.json(await discardRiskDraft(c.env.DB, c.get('actor'), c.req.param('id'), c.req.param('riskId')))
})
buoyApi.get('/api/buoy/accounts/:id/health', async c => c.json(await healthOn(c.env.DB, c.req.param('id'), date(c.req.query('on') ?? today(), 'Health date'))))
buoyApi.get('/api/buoy/accounts/:id/health/history', async c => c.json(await accountScorecardHistory(
 c.env.DB, c.get('actor'), c.req.param('id'), c.req.query('before') ?? null, c.req.query('calculation') ?? null)))
buoyApi.get('/api/buoy/outreach', async c => c.json(await outreachSettings(runtimeBindings(c.env), c.get('actor'))))
buoyApi.put('/api/buoy/outreach', async c => c.json(await saveOutreachMail(runtimeBindings(c.env), c.get('actor'), await jsonBody(c.req.raw))))
buoyApi.get('/api/buoy/renewals/together', async c => c.json(await togetherState(runtimeBindings(c.env), c.get('actor'), new URL(c.req.url).searchParams)));
buoyApi.post('/api/buoy/renewals/together', async c => {
 // Leaving the page stops nothing half way: what was ticked is answered to the end.
 const answers = approveTogether(runtimeBindings(c.env), c.get('actor'), await jsonBody(c.req.raw));
 c.executionCtx.waitUntil(answers.catch(() => undefined));
 return c.json(await answers);
});
buoyApi.post('/api/buoy/renewals/:id/permission', async c => c.json(await permitRenewalMessage(c.env.DB, c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw)), 201));
buoyApi.get('/api/buoy/renewals/:id/letter', async c => c.json(await readOfferLetter(runtimeBindings(c.env), c.get('actor'), c.req.param('id'), letterAsked(c.req.query('letter')))));
buoyApi.post('/api/buoy/renewals/:id/letter', async c => c.json(await sendOfferLetter(runtimeBindings(c.env), c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw)), 201));
buoyApi.post('/api/buoy/outreach/lift', async c => c.json(await liftCarriedStop(runtimeBindings(c.env), c.get('actor'), await jsonBody(c.req.raw))))
buoyApi.get('/api/buoy/contact-requests', async c => c.json(await contactRequests(c.env.DB, c.get('actor'), c.req.query('accountId'))))
buoyApi.post('/api/buoy/contact-requests/:id/answered', async c => c.json(await answerRequest(c.env.DB, c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw))))
buoyApi.post('/api/buoy/outreach/:id/answer', async c => c.json(await recordAnswer(c.env.DB, c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw))))
buoyApi.put('/api/buoy/settings/staleness', async c => c.json(await setStaleness(c.env.DB, c.get('actor'), await jsonBody(c.req.raw))))
// PLAY-002: account CSM, manager, away cover, reminder timing and tasks as of a date.
buoyApi.put('/api/buoy/accounts/:id/owner', async c => c.json(await assignAccount(c.env.DB, c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw))))
buoyApi.put('/api/buoy/people/:id/manager', async c => c.json(await setManager(c.env.DB, c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw))))
buoyApi.post('/api/buoy/people/:id/away', async c => c.json(await setAway(c.env.DB, c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw)), 201))
buoyApi.put('/api/buoy/settings/tasks', async c => c.json(await setTaskTiming(c.env.DB, c.get('actor'), await jsonBody(c.req.raw))))
buoyApi.get('/api/buoy/tasks', async c => c.json(await tasksOn(c.env.DB, c.req.query('on'))))
buoyApi.post('/api/buoy/proposals', async c => c.json(await prepare(c.env.DB, c.get('actor'), await jsonBody(c.req.raw)), 201))
buoyApi.post('/api/buoy/proposals/:id/approve', async c => {await jsonBody(c.req.raw); return c.json(await approve(c.env.DB, c.get('actor'), c.req.param('id')))})
buoyApi.post('/api/buoy/tasks/:id/complete', async c => c.json(await completeTask(c.env.DB, c.get('actor'), c.req.param('id'), await jsonBody(c.req.raw))))
buoyApi.delete('/api/buoy/accounts/:id', async c => {
 const actor = c.get('actor'); requirePerson(actor, true)
 const current = await account(c.env.DB, c.req.param('id')), body = await jsonBody(c.req.raw)
 insist(body.confirmation === current.name, 'Type the account name to confirm erasure.')
 return c.json(await imports.erase(c.env.DB, actor, current.id))
})
buoyApi.get('/api/buoy/imports', async c => {requirePerson(c.get('actor'), true); return c.json(await imports.history(c.env.DB, c.get('actor')))})
buoyApi.get('/api/buoy/imports/:id', async c => {requirePerson(c.get('actor'), true); return c.json(await imports.job(c.env.DB, c.get('actor'), c.req.param('id')))})
buoyApi.post('/api/buoy/imports/:id/undo', async c => {requirePerson(c.get('actor'), true); await jsonBody(c.req.raw); return c.json(await imports.undo(c.env.DB, c.get('actor'), c.req.param('id')))})
buoyApi.get('/api/buoy/agents', async c => c.json({...await agentState(c.env.DB, c.get('actor')), hold: await holdState(c.env)}))
buoyApi.put('/api/buoy/agents/settings', async c => c.json(await setAgentSettings(c.env.DB, c.get('actor'), await jsonBody(c.req.raw))))
buoyApi.post('/api/buoy/agent-tokens', async c => c.json(await mintAgent(c.env.DB, c.get('actor'), await jsonBody(c.req.raw)), 201))
buoyApi.delete('/api/buoy/agent-tokens/:id', async c => {
 const actor = c.get('actor'); requirePerson(actor, true)
 await withdrawable(c.env.DB,'agent',c.req.param('id'))
 // AUDIT-001: the first revocation is recorded in the same transaction; a repeat adds nothing.
 await c.env.DB.batch([stmt(c.env.DB, 'UPDATE buoy_agent_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL', Date.now(), c.req.param('id')),
  auditIfChanged(c.env.DB, actor, 'agent.credential-revoked', `agent:${c.req.param('id')}`)])
 return c.json({status: 'revoked'})
})
buoyApi.get('/api/buoy/commands', c => c.json({commands: c.get('actor').agentPolicy?.scopes ?? COMMANDS, approval: 'An active owner or admin reviews and approves in the app.'}))
// BOUNDARY-004: a preparation carries only these fields; anything else (a price,
// discount, credit or term change) is refused and, for an agent, recorded.
const PREPARATION: Record<string, string[]> = {'playbook.prepare': ['title', 'dueDate'], 'renewal.prepare': ['outcome', 'reason', 'evidence']}
buoyApi.post('/api/buoy/commands', async c => {
 const body = await jsonBody(c.req.raw), actor = c.get('actor'), db = c.env.DB
 // Agent credentials reach this verb only through the shared MCP transport.
 insist(actor.kind==='person','Agent calls use the shared door.',403)
 if(body.command==='experiment.prepare')return c.json(await proposeExperiment(db,actor,object(body.input)),201)
 if(body.command==='experiment.report'){if(actor.kind==='person')requirePerson(actor);return c.json(await experimentReport(db,text(object(body.input).id,'Experiment',100)))}
 if (body.command === 'renewals.list') {
  const accounts = (await state(db, actor)).accounts
  return c.json({accounts: actor.agentPolicy ? projectAccounts(accounts, actor.agentPolicy) : accounts})
 }
 const fields = Object.hasOwn(PREPARATION, String(body.command)) ? PREPARATION[String(body.command)] : undefined
 if (!fields) return refuseRequest(db, actor, `command ${String(body.command)}`, 'Unknown command. Agents can prepare; people approve.', 400)
 const input = object(body.input), payload = object(input.payload)
 const extra = [...Object.keys(input).filter(key => key !== 'accountId' && key !== 'payload'), ...Object.keys(payload).filter(key => !fields.includes(key))]
 if (extra.length) return refuseRequest(db, actor, `account ${String(input.accountId)}`, `Agents cannot set ${extra.join(', ')}. A preparation carries only ${fields.join(', ')}; prices, discounts and other commercial terms change only by a person in the billing system.`)
 return c.json(await prepare(db, actor, {...input, kind: body.command === 'playbook.prepare' ? 'playbook' : 'renewal'}), 201)
})
buoyApi.get('/api/buoy/audit', async c => c.json(await audit(c.env.DB, c.get('actor'), new URL(c.req.url).searchParams)))
// BOUNDARY-001/002: the route list, read from the router itself.
buoyApi.get('/api/buoy/routes', c => c.json({routes: buoyApi.routes.filter(route => route.method !== 'ALL').map(({method, path}) => ({method, path}))}))
