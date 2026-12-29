# Matched retention experiments

An experiment offers an optional additional customer success check-in. It keeps every contracted service and price unchanged. There is no customer message transport, automatic service change or commercial change in this experiment. By default, an active owner or administrator acts as CS leadership and approves the frozen experiment and success metric. A company can separately delegate private agenda work through signed Business consent. Existing assigned profiles remain denied until ROLE-001 supplies explicit authority for this door.

First record active recurring terms and a typed custom date field for when each customer relationship began. Field entry requires a source reference through the existing account field door. Installation creation time is never substituted for customer tenure.

Prepare with `POST /api/buoy/experiments`, or the explicitly granted `experiment.prepare` command on `POST /api/buoy/commands`. The input is:

```json
{
  "name": "Optional recovery check-ins",
  "segmentId": "the-existing-segment-id",
  "tenureField": "custom.customer_since",
  "pairs": 16,
  "windowDays": 30,
  "successMetric": "renewed",
  "intervention": "additional-check-in",
  "operationKey": "a-new-operation-key"
}
```

The planner uses current members of the named segment. It requires known, unsatisfied baseline health and no prior renewed decision, active recorded ARR, currency and a nonfuture customer-since date. It matches exact segment membership, health band and numerical score when available, ARR in native minor units and currency, and whole UTC-day customer tenure. Missing factors never become zero. It randomly shuffles within exact strata, assigns one intervention and one holdout per pair, and persists both assignments and source revisions. If there are too few exact matches, it refuses the whole experiment. The report includes eligible, excluded and unmatched counts. Two to fifty pairs and one to 365 whole UTC days are supported. These limits describe current capacity, not a scale acceptance claim.

## Leadership review

Read `GET /api/buoy/experiments/ID`, or use the explicitly granted `experiment.report` command with `{"id":"ID"}`. Review every matching factor and the success metric before `POST /api/buoy/experiments/ID/approve` with the returned `revision` and a leadership approval `reference`. Only existing owners and administrators can approve. Agent credentials cannot approve. A changed account revision, segment membership or current matching factor refuses approval; prepare a fresh experiment with a new operation key. Reusing an operation key with identical input returns the same experiment; changed input is refused.

Approval atomically records leadership evidence, freezes both observation windows and creates intervention-only enrollments in a pinned manual playbook. Each generated task separately waits for the existing human playbook approval before it becomes work. The task offers an optional extra check-in and explicitly preserves contracted services. Holdouts receive no experiment task and keep their ordinary service. Replay preserves the original approver, assignments, observation timestamps and work. Other interventions, withholding a service, price fields and unknown input properties are refused.

## Signed private check-ins

Use this route when the work consists of reviewing evidence and writing an internal agenda. The sponsor must be the current Business owner or administrator assigned to **every account in both arms**. Unassigned accounts and active cover prevent execution. Use the same Business, agent, client, sponsor and consent throughout. An administrator must have an active native operator and a current Business admin binding. An invitation alone grants no authority. The roster can still say invited after sign-in until the next team sync. Older drafts and drafts made by a person or a local credential stay on the leadership route.

In `/agents`, the company can allow standard work, send it to review, hold it for person approval or block it. Review records executed work. A hold leaves the request pending and applies the current authority and evidence checks again before execution. Withhold the two new grants to keep the existing person route. Local agent tokens and ordinary task grants cannot perform these actions.

### Calls through /mcp

Use `tools/call` with a signed Business credential. The following JavaScript assumes `call(name, arguments)` returns the successful structured content. For a held call, wait for the elected person's decision and retry with the same arguments and key. Stop on refusal.

```js
const draft = await call('buoy.experiment.prepare', {
  ...input, operationKey: crypto.randomUUID(), idempotency_key: crypto.randomUUID()
})
const experiment = {id: draft.id, revision: draft.revision}
const enrolled = await call('buoy.experiment.enroll', {
  ...experiment, idempotency_key: crypto.randomUUID()
})
for (const task of enrolled.tasks) {
  // Write the internal agenda from the retained account evidence first.
  const {outcome, evidence} = await prepareAgenda(task, draft.assignments)
  await call('buoy.experiment.complete', {
    ...experiment, accountId: task.accountId, accountRevision: task.accountRevision,
    taskId: task.id, outcome, evidence, idempotency_key: crypto.randomUUID()
  })
}
const report = await call('buoy.experiment.report', {id: draft.id})
```

Use the preparation input above with the installation's segment and field. Each tool needs the scope after `buoy.`. The caller supplies `prepareAgenda` and retains the exact call arguments for retries. For example, a private agenda might identify unresolved support issues, their internal owners and the questions to review. Record the actual agenda or its internal evidence reference. Completion records the work supplied by the agent. Buoy cannot independently verify the truth of free text.

Enrollment counts one standard item per enrolled account. A two-pair experiment creates two private tasks due in seven installation calendar days and leaves two comparison accounts untouched. Each completion counts one standard item. The signed revision binds the stored pairs, sources, segment version and membership intervals. Enrollment and completion recheck both arms, active ARR and its reference, health, tenure, renewed decisions, assignment and account revisions. A stale or incomplete experiment needs fresh review. Never substitute a new revision to bypass a refusal.

The manual playbook finishes its only step when it creates a task. The task remains open until staff or the separately authorized agent records its outcome and evidence. No message, assignment notice, reminder, customer portal access or renewal decision follows. The native report records agent attribution and the signed operation reference. Check the corresponding decision in `/agents` for policy and any person approval.

### Local lab and rollback

After the pinned frozen install and `pnpm run build:app`, run the following from the seed root with the pinned Node version.

```sh
node --test --test-concurrency=1 --test-name-pattern='^AGENT-002 ' tests/flows.test.mjs
```

The lab uses the emitted Worker, local D1, synthetic signed Business calls and native staff endpoints. It covers autonomous and reviewed repeats, approval holds, scope and assignment loss, replay and erasure.

To withdraw delegation, revoke the consent and reconcile pending approvals. Before rollback, pause agents, schedules and delivery and freeze staff writes. Keep D1 and its migration history through 0095, including both cohorts, task sources, approvals, audit, erasure, revocation and replay records. Use signed v0.1.15 in maintenance only. Its ordinary agent task tools cannot take over these tasks. An authorized staff session can still close one while agents are paused. Restore compatible code, check current permissions and review outstanding tasks and recorded completions before resuming.

## Observations and custody

A disputed baseline cannot establish eligibility. Once enrolled, an account
stays in its assigned group. If a renewal is disputed, its report keeps the
evidence and withholds the rate difference and interval. A separate verified
renewal inside the observation window can still count. See [Playbook outcomes](outcomes.md).

Both health and renewal are measured even when only one is the approved success metric. PLAY-004 captures first observed healthy evidence and new approved renewed decisions within the inclusive UTC observation window; task completion invents neither. Existing Playbook outcomes screens show the two frozen cohorts, source records and observed rates. The experiment API and agent report add the intervention-minus-holdout rate difference, actual sample sizes and a descriptive 95 percent Newcombe interval based on Wilson score bounds. Values use proportions, so 0.50 means 50 percentage points. Open windows remain provisional; an absent observation is not a verified negative outcome. The report names small samples, selection, missing outcomes, contamination and unmeasured confounding, and states the independent binary observation assumption. Pair dependence and multiple comparisons are not adjusted. No interval is a causal guarantee, and a health increase never proves retained revenue.

New experiment command grants are opt-in. Existing credentials and default new grants retain only their original three commands. Experiment preparation and reading require all four current data classes, inherit credential expiry, revocation, minute reservations, the owner kill switch and durable attempt outcomes, and incur no metered agent charge. No external provider is introduced. API approval and reporting use the existing full owner and administrator account authority; ROLE-001 inherits scoped access before extending this door to other profiles. Existing single-recipient internal notifications keep their ordinary provider behavior.

Account erasure cascades to the experiment baseline, enrollment and outcome evidence. The report labels surviving sample sizes and the possibility that erasure changes estimates. Imports cannot undo an account with experiment dependencies. Installation archives retain experiment definitions and historical assignments as product data; they do not grant restored agent credentials. Earlier downloads remain separately owned.
