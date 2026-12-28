# Native agent door

Buoy serves customer success tools through `/mcp`. Business agents can
inspect one account, start and update onboarding, and record private recovery
work under company policy. They can also [run a published play](signed-plays.md) with explicit signed delegation. Existing proposals, experiment reports, cohorts
and permitted template outreach retain their own scopes.

The copy record pins agent-door to Base
`rer-v0.2.278` (`8a5c7310c9b7404551e078050b19ea5224831b74`), and Business
settings to `125433419f539aba1f49128403c7529ee4e62c25`. The package pin is
`@runeditrun/rer` 0.2.278. Buoy migration `0093_buoy_agent_rate.sql`
preserves local grants while widening the owner-selectable rate.

## Declared capabilities

`agent-surface.json` declares `tools`, `policy`, `pause`, `audit`,
`idempotency` and `resources`. Prompts, events and subscriptions remain
undeclared and return `capability_not_declared` on use. Native audit records
are available through person-session doors.

The transport accepts MCP 2026-07-28 and the 2025-11-25 initialize path. Discovery
names the installation, supported capabilities and limits. Current runtime
defaults are 600 requests per minute and a 1 MiB request body. Local bearer
grants additionally retain their own rate limits. Runtime limits do not stand
in for company policy or authorize a native action.

The shared door intersects credential scopes with current native grants for
`tools/list` and invocation. Policy answers also govern discovery. A listed
tool still checks its target account and revisions. Grant each action
separately. Policy rules select classes, so separate consent scopes
distinguish these standard operations. A signed Business access token lasts
at most 24 hours, which the resource metadata advertises as
`bearer_max_lifetime_seconds`. A token of more than 15 minutes also ends when
Buoy adopts a newer policy, a Pause included. Renew it through Business under
current consent. Local grant settings do not control this limit.

Migration `0094_agent_access_revocations.sql` retains signed bearer retirements.
Keep these denials in same-installation backups. Hold writes and close
Business bearer access on rollback to v0.1.11, which cannot enforce them.
Keep enforcement through the last denied expiry.

### Saved Business approvals

A sponsor has until the policy deadline: 30 days, or the shorter wait the
company chose. The preparing bearer's expiry does not end the request. A yes
is decided again under the policy and access in force at that moment. The
same idempotency key under a newer bearer returns the same request, then its
receipt. Retiring the preparing bearer closes its pending approvals. A
signed withdrawal closes all pending approvals for the listed consent or
agent once Buoy adopts it. Check the exact installation and policy head.
A token retirement alone leaves other bearers and future issuance possible.

A rejection, unpairing, Business Stop, local Pause and native Stop also close
pending holds. Unpairing writes nothing by itself: the first door request
without the Business trust closes them, so pairing again cannot revive one.
Resume and renewal cannot reopen them. For a confirmed refusal
with no effect, review current authority and inputs before asking again with a
new key. For an executing or uncertain decision keep the original key, check
the native record, audit and receipt with staff, and never reissue the work.

For private task creation, the approval check and the native writes share
one transaction. This covers `task.create`, including a staff playbook's
delegated step, the check-in playbook and tasks in `experiment.enroll`,
and a signed run's `playbook.advance`.

During an upgrade close agent admission, decisions and read retries, then
drain executions. Apply 0099 and 0100 together after 0098. Legacy unbound
pending Business holds close as `approval_unbound`. A drained execution
without a result becomes uncertain. Retain committed tasks and receipts.
Keep the forward schema, denials, triggers and history on rollback. Use
the prior Worker only in isolation for health checks until compatible
code and reconciled authority are in place.

## Tools and native actions

Each outreach request computes `external` for one known recipient.
Signed play enrollment and Stop compute `live` for service `playbook`.
Private publication and advance each compute `standard` and `live`. Sending a play message computes
`external` and `live`. Each class measures one. Recording a renewal outcome computes `commitment`,
as does replacing recorded terms or moving their dates. Each adds `money` when the yearly amount
changes. Saying whether a contract and a subscription are one agreement computes `commitment` too. See [first renewal](agents.md#from-an-empty-installation-to-a-decided-renewal). Other tools compute `standard`. Renewal listing counts visible native
accounts. Renewal retention counts the selected financial book. Renewal forecasting
counts distinct visible renewals in the current and compared books together.
Experiment enrollment counts enrolled tasks. The remaining tools measure one internal operation. Account and commercial evidence in this subset is not
classified as regulated identity or bank data. Agent arguments claiming a class
or confirmation cannot change classification.

| Tool | Grant scope | Native action | Clause metadata |
| --- | --- | --- | --- |
| `buoy.renewals.list` | `renewals.list` | Read the day's working list, a period's decisions, or renewal and billing evidence, or summarize term outcomes, outreach and renewal cash | AGENT-003, RENEW-001, SURFACE-001, SURFACE-007 |
| `buoy.renewals.update` | `renewals.update` | Update one assigned renewal's internal stage, forecast and risk reasons | RENEW-001, AGENT-003, SURFACE-002 |
| `buoy.renewals.forecast` | `renewals.forecast` | [Read private UTC renewal ARR and closed forecast error](renewal-forecast.md) within the sponsor’s current forecast scope | RENEW-004, SURFACE-001 |
| `buoy.renewals.retention` | `renewals.retention` | [Reconcile current decisions on terms due in a UTC window](renewal-retention.md) within the sponsor's financial report scope | RENEW-001, REPORT-001, SURFACE-001, SURFACE-007 |
| `buoy.outreach.send` | `outreach.send` | Request one permitted template for a renewal at risk or with a saved offer | AGENT-003, EMAIL-002, SURFACE-002 |
| `buoy.stops.read` | `stops:read` | [Read who said stop](#stops-from-every-tool), to Buoy or elsewhere, since a mark | EMAIL-002, SURFACE-002 |
| `buoy.stops.take` | `stops:write` | [Take stops said to another tool](#stops-from-every-tool). It only ever holds mail back | EMAIL-002, SURFACE-002 |
| `buoy.task.create` | `task.create` | Create a private follow-up on an account or open renewal recorded at-risk, the next step of any renewal, or a delegated playbook step | PLAY-001, PLAY-002, AGENT-001, SURFACE-002 |
| `buoy.task.complete` | `task.complete` | Record completion evidence on the agent's own private task | PLAY-002, AGENT-001, SURFACE-002 |
| `buoy.outreach.answered` | `task.complete` | [Record that a customer who asked for contact was answered](#customers-who-ask-for-contact). It writes to nobody | EMAIL-002, AGENT-001, SURFACE-002 |
| `buoy.playbook.prepare` | `playbook.prepare` | Prepare an inert at-risk account proposal | PLAY-001, AGENT-001, SURFACE-002 |
| `buoy.playbook.publish_private` | `playbook.publish_private` | [Publish manual private tasks on one assigned account](signed-plays.md#delegate-private-publication) | PLAY-001, PLAY-003, AGENT-005 |
| `buoy.playbook.publish_private_waits` | `playbook.publish_private_waits` | [Publish private tasks with elapsed waits](signed-plays.md#private-sales-follow-up-with-elapsed-waits) | PLAY-001, PLAY-003, AGENT-005 |
| `buoy.playbook.list` | `playbook.list` | [Find eligible versions and page through owned runs](signed-plays.md#recover-a-waiting-run) | PLAY-001, PLAY-003, AGENT-005 |
| `buoy.playbook.enroll` | `playbook.enroll` | Enroll one account without executing steps | PLAY-001, PLAY-003, AGENT-005 |
| `buoy.playbook.progress` | `playbook.progress` | Read a run, journal, next action and receiver reports | PLAY-001, PLAY-003, AGENT-005 |
| `buoy.playbook.advance` | `playbook.advance` | Run one branch, wait, private task, human gate or completion | PLAY-001, PLAY-003, AGENT-005 |
| `buoy.playbook.send` | `playbook.send` | Request one permitted published draft by the installation’s mail service or the play receiver | PLAY-001, PLAY-003, AGENT-005, EMAIL-002 |
| `buoy.playbook.stop` | `playbook.stop` | End one signed run | PLAY-001, PLAY-003, AGENT-005 |
| `buoy.renewal.prepare` | `renewal.prepare` | Prepare an inert renewal-outcome proposal | RENEW-001, AGENT-003, SURFACE-003 |
| `buoy.experiment.prepare` | `experiment.prepare` | Prepare exact matched cohorts for an optional additional check-in | AGENT-002, SURFACE-001, SURFACE-002 |
| `buoy.experiment.enroll` | `experiment.enroll` | Enroll the signed draft and create only its private check-in tasks | AGENT-002, PLAY-002, SURFACE-002 |
| `buoy.experiment.complete` | `experiment.complete` | Record evidence for one assigned private agenda | AGENT-002, PLAY-002, SURFACE-002 |
| `buoy.experiment.report` | `experiment.report` | Read the retained native experiment report | AGENT-002, SURFACE-001 |
| `buoy.workspace.snapshot` | `workspace.snapshot` | Read preparation state or count linked participation and returns | AUDIT-001, GOVERN-001, SURFACE-001 |
| `buoy.sponsor.read` | `sponsor.read` | Read only the customer executive sponsor status | AI-001, ACCOUNT-001 |
| `buoy.account.inspect` | `account.inspect` | Read one permitted account and current outcomes | ACCOUNT-001, PLAN-001, RENEW-001 |
| `buoy.onboarding.start` | `onboarding.start` | Start private onboarding | ONBOARD-001, AGENT-006 |
| `buoy.onboarding.reschedule` | `onboarding.reschedule` | Move an internal task date | ONBOARD-001, AGENT-006 |
| `buoy.onboarding.complete` | `onboarding.complete` | Complete an internal task | ONBOARD-001, AGENT-006 |
| `buoy.recovery.plan` | `recovery.plan` | Create a private success plan | PLAN-001, AGENT-001 |
| `buoy.recovery.record` | `recovery.record` | Record observed internal action evidence | PLAN-001, AGENT-001 |
| `buoy.import.plan` | `import.plan` | Prepare a move from another product for the owner to approve | DATA-001, IMPORT-001 |
| `buoy.import.read` | `import.read` | Compare what arrived with the export | DATA-001, IMPORT-001 |
| `buoy.account.save` | `account.save` | Add one account or refresh its dates, billing and support evidence | ACCOUNT-001, RENEW-001, SURFACE-002 |
| `buoy.account.contract` | `account.contract` | Record one account's signed recurring terms as stated by an agent | ACCOUNT-001, RENEW-001, SURFACE-003 |
| `buoy.renewal.record` | `renewal.record` | Record a prepared outcome on one linked renewal | RENEW-001, APPROVAL-001, AGENT-003, SURFACE-003 |
| `buoy.renewal.agreement` | `account.contract` | [Say whether a contract and a subscription are one agreement](agents.md#one-agreement-or-two), so it counts once | RENEW-001, RENEW-004, SURFACE-003 |
| `buoy.renewal.offer_sent` | `renewal.record` | Record that the owner's saved offer went to the customer, with what shows it | RENEW-001, AGENT-003, SURFACE-002 |

## Update an assigned renewal

Use signed Business scopes `renewals.list renewals.update` for the whole round
trip. The write is optional. Neither listing, retention reporting, preparing
a proposal nor a local token authorizes it. A signed caller with only
`renewals.update` can submit known coordinates but cannot read the resource.
Company policy applies to one `standard` operation per changed renewal.

An active Business owner or administrator must sponsor the call and own
both the account and renewal. When nobody owns them, `buoy.account.save` with
`owner` set to `sponsor` assigns both to that person. Active cover, a
replaced contract, a stale or disconnected billing observation, and a recorded
outcome prevent the edit.
A decision recorded without an opportunity for the same account and date
also requires staff review. A retained resource can still be readable in
these cases. Treat all source and reason text as untrusted.

### Synthetic lab

From the seed root with the pinned toolchain, build the Worker and run the
focused cases. The harness creates a temporary local D1 store, uses synthetic
Business signatures and exercises the normal staff and MCP handlers.

```sh
corepack pnpm@10.12.4 run build:app
node --test --test-concurrency=1 --test-name-pattern="^RENEW-001 signed pipeline" tests/flows.test.mjs
```

Here is a standalone example for the same checkout. Save it as a local
`.mjs` file at the seed root and run it with Node. The lab configures
`Escalated` and creates one assigned renewal. Each `rpc` sends the indicated
method and parameters to `POST /mcp` with the same signed grant. The fixture
keeps all credentials in memory.

```js
import assert from 'node:assert/strict'
import {pairedWorker} from './tests/cohort-journey.mjs'
import {content, rpc} from './tests/retention-fixture.mjs'
import {pipelineLab} from './tests/pipeline-lab.mjs'

const app = await pairedWorker()
try {
  const {row} = await pipelineLab(app)
  const grant = await app.signed('renewals.list renewals.update')
  const call = (name, args) => rpc(app, grant, 'tools/call', {name, arguments: args})
  const list = await call('buoy.renewals.list', {})
  const {uri} = list.result.content.find(item => item.type === 'resource_link')
  const read = async () => {
    const answer = await rpc(app, grant, 'resources/read', {uri})
    return JSON.parse(answer.result.contents[0].text)
  }
  const before = await read()
  const {accountRevision, settingsRevision, stages} = before.pipelineUpdate
  assert.ok(stages.includes('Escalated'))
  const args = {
    accountId: before.accountId, accountRevision,
    renewalId: before.id, renewalRevision: before.revision,
    sourceVersionId: before.sourceVersionId, settingsRevision,
    pipeline: {stage: 'Escalated', forecast: 'at-risk', riskReasons: ['Open incident']},
    idempotency_key: crypto.randomUUID()
  }
  const saved = content(await call('buoy.renewals.update', args))
  assert.deepEqual(content(await call('buoy.renewals.update', args)), saved)
  const after = await read()
  assert.equal(after.revision, saved.renewalRevision)
  assert.equal(after.pipelineUpdate.accountRevision, saved.accountRevision)
  assert.equal((await row()).revision, after.revision)
  assert.equal(after.ownerId, before.ownerId)
  assert.equal(after.expectedArrMinor, 73000)
  assert.equal(after.outcome, null)
  console.log(before.stage, before.forecast, after.stage, after.forecast, after.riskReasons)
} finally {
  await app.close()
}
```

Expect Upcoming and likely to become Escalated and at-risk with one reason.
ARR stays at 73,000 USD minor units. The receipt carries the new opaque
revisions. A repeated key recovers the receipt under current authority.
A changed request under that key conflicts. A fresh key with stale inputs
also conflicts. Reopen the resource before making a new decision.

Standard review records executed work. An approval hold waits for the
selected person and rechecks the assignments, settings, source and revisions
when they act. An update invalidates pending native outcome proposals.
No customer contact, payment, contract change or experiment follows.

### Reversal on the retained store

Withdraw the grant, reconcile holds and pause agent work. Check the old
`pipeline` entry in `GET /api/buoy/renewals` under an authorized staff
session. For an open record, use the staff editor or
`PUT /api/buoy/renewals/{id}` with its **current** `revision` and `ownerId`
and the previous `stage`, `forecast` and `riskReasons`. Review intervening
edits and the current configured stages first. This creates a new history
entry. Leave closed outcomes intact and reprepare any stale proposals.
For code rollback, pause schedules and delivery and freeze staff writes after
reconciliation. Run signed v0.1.16 in maintenance on the same D1 store,
including migration 0095. Preserve history, audit, usage, grants, decisions,
receipts, revocations and erasure custody. That Worker cannot remove saved
pipeline reasons from agent approvals and reviews on account erasure.
Return to compatible code before erasure. Verify current grants and open
work before resuming.

## Delegated account work

Use a signed Business credential with explicit consent for the needed scopes.
Each operation below measures one account under `standard`. A missing policy
answer refuses the call. Review records the executed action for the elected
reviewers. Approval waits for the named person at the supplied URL. A blocked
action stays blocked. Never use a staff session to bypass a decision.

Follow the [on-site agent guide](agents.md#delegated-account-work) for arguments
and sequence. The project and plan tools operate on private revisions. A live
portal grant prevents delegated project edits, and a live share or authenticated
goal confirmation prevents replacing that plan revision. Keep customer decisions
and consent separate from internal work.

### Private task authority

Grant `task.create` separately to a signed Business agent sponsored by an
owner or admin. See [the call sequence](agents.md#create-a-private-follow-up).
A task writes a new effective source row for the native task foreign key.
Its `delegatedTask` marker distinguishes it from reviewed proposals. Both
source identity fields name the agent for the sponsor. The activity view
shows task creation without a human approval event. The account revision
advances, so existing drafts can become stale and remain in history.
These sources are absent from the preparation witness and approved-task
outcome cohorts. They cannot be approved or shared in the customer portal.
Internal task counts and playbook run histories still reflect actual work.

Follow the next link in the Link response header for both approval and
review lists, including pages with no visible rows. Each decision checks
the current viewer and authority again.

The [signed task journey](../tests/private-task-journey.mjs) runs against the
built Worker. To reverse private task creation, pause writes, withdraw both task scopes and
disable affected playbooks. Keep D1, including audit, approvals, denials and
replay records. Retain migration 0095, which keeps assignment and handover notices silent for delegated tasks. Keep scheduling and delivery stopped
on the previous Worker, which treats delegated steps as ordinary proposal
steps and lacks the private reminder exclusion. Resume with a compatible
Worker on the same store after checking the outstanding work and authority.

### Complete your own private task

An owner or administrator can separately consent to `task.complete` through
Business. Grant `account.inspect` for the read and `task.create` for creation
as needed. A completion grant alone cannot create or list tasks. Creation
alone cannot finish one. Local tokens and staff sessions have no signed
completion authority. Native staff permissions remain unchanged.

Use `tools/call` at `/mcp`. In this example, `dock-1` is a synthetic at-risk
account. Replace each placeholder with the exact value from
`result.structuredContent`. Use fresh operation keys for new work.

1. Read the account and use its `revision` to create a private follow-up.
   A delegated playbook step works too, using the exact creation arguments
   from [the call sequence](agents.md#create-a-private-follow-up).

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"buoy.account.inspect","arguments":{"accountId":"dock-1"}}}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"buoy.task.create","arguments":{"accountId":"dock-1","accountRevision":"<revision from 1>","title":"Check incident notes","dueDate":"2027-01-06","idempotency_key":"<create operation>"}}}
```

2. Keep the returned `id`. Creation advanced the account revision. Read again
   with both `account.inspect` and `task.complete`. Match the exact ID in
   `completableTaskIds` to the task in `tasks`. Check its owner, due date and
   the latest account evidence. A similar title or account name is insufficient.

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"buoy.account.inspect","arguments":{"accountId":"dock-1"}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"buoy.task.complete","arguments":{"accountId":"dock-1","accountRevision":"<revision from 3>","taskId":"<id from 2>","outcome":"Triaged internally","evidence":"Internal note E-12","idempotency_key":"<completion operation>"}}}
```

3. Record only work actually observed. Provide a nonblank `outcome` (up to
   500 characters) and `evidence` (up to 1,000). The response contains
   `id`, `accountId`, `status: "completed"` and `completedAt`. Inspect again
   for the new revision. The task keeps its owner and disappears from the
   eligible list. Staff with access can see the creator and finisher in
   **Tasks**, the account activity timeline and `GET /api/buoy/tasks` as
   `createdBy` and `completedBy`. A person can still complete the task through
   the existing staff action. The signed tool records the acting agent for
   its sponsor, including when company policy required a person's approval.

The Worker checks the signed Business, client, agent and native sponsor IDs
stored at creation. Display names never grant authority. The original
assignee must remain active staff and today's handler. Cover suspends
eligibility. An account handover ends it, even after a transfer back.
Earlier tasks that have only a display label require staff completion.
The transaction checks the open task and its exact account, current revision,
assignment and running policy decision together. It records one
`playbook.completed` audit entry and advances the account revision. The
agent audit targets the native task ID.

After `revision_conflict` or `native_conflict`, inspect again before deciding
whether any work remains. After an interrupted reply, retry the exact same
arguments and operation key. If the call is still running, wait and retry.
A successful replay returns the saved receipt within the replay window, even
after restart. A changed request under the same key is refused. Current
authority, policy, Pause, Stop and revocations still apply. Erasing the
account removes the task and prevents replay of its receipt. Keep sensitive
prose out of operation keys and observe the door custody limits below.

Completing the task leaves playbook steps and sends alone. It grants no
proposal approval, customer contact, risk resolution, renewal outcome or
ARR credit. The task remains private even when linked to a shared plan.
It receives no reminders or escalation, unless it is open work brought over
from a previous product or a step of a renewal. It cannot enter an
approved-task outcome cohort. Internal workload counts still reflect the completion.

### Local proof and retained-store rollback

From the seed root with Node 22.20.0 and the pinned pnpm, run the following
commands.
The journeys use the emitted Worker, synthetic sign-ins, local D1 and a
mail sink for sign-in fixtures. They need no live provider.

```sh
corepack pnpm@10.12.4 install --frozen-lockfile
corepack pnpm@10.12.4 run build:app
corepack pnpm@10.12.4 run typecheck
node --test --test-concurrency=1 --test-name-pattern="^AGENT-001 (grant|delegated|private|verified)|^PLAN-001 customer portal|^PLAY-001 task offsets" tests/flows.test.mjs
```

The [completion journey](../tests/task-completion-journey.mjs) races two
different submissions, discards a reply, restarts with the same store and
checks the original timestamp and revision. The [assignment journey](../tests/task-assignment-journey.mjs)
checks handovers, cover, policy decisions, demotion, Stop, sharing,
reminders, outcome reporting and the assignee's view.

To roll back completion only, pause agent work, withdraw `task.complete`
and resolve pending requests before reverting to the creation-only Worker
at `1ed81641e4dcffa96538eead04d5625e0438efd2`. Keep D1 and migration 0095
in place. No migration was added. The previous Worker retains the native
completion, outcome and evidence but cannot display the new finisher label.
Tasks created on that build require staff completion. Return to this Worker
on the same store to see retained attribution. Recheck current authority
before resuming. Never restore withdrawn grants, reopen completed tasks or
clear audit and replay records to retry work. Preserve explicit revocations
and retirement records across both version changes.

### Renewal outreach

One of two routes carries a permitted message. `outreach.route` in the renewal
resource names it as `mail`, `receiver` or `none`, with `ready` and the
`reason` when it is not ready. A signed-in owner or administrator sees the
same under **Renewals, Customer messages** and at `GET /api/buoy/outreach`.

**The owner says yes to the first message.** Under a policy that names no
customer messages, such as one `*` rule that lets everything go, the first
renewal message by each route waits for the owner. The call answers
`approval_required` and nothing leaves. The owner chooses:

| Answer | What happens |
| --- | --- |
| Yes, and later ones of this kind | It goes once. Later renewal messages by that route go without asking. |
| Yes to this one only | It goes once. The next one waits again, unless company policy or a lasting yes decides it. |
| No, with a reason if they give one | Nothing goes. The agent reads the reason when it repeats the call. |

There are four kinds. A yes to one does not cover another.

| Kind | What a lasting yes allows |
| --- | --- |
| `buoy.outreach.mail` | The renewal check-in and review texts the owner approved, by this installation's mail service, to contacts with recorded permission. |
| `buoy.outreach.receiver` | The same two templates handed to the company's receiver. It holds the words and the address, so Buoy cannot show them and says so. |
| `buoy.outreach.mail-second`, `buoy.outreach.receiver-second` | A second message about a renewal by that route, to another person at that customer whom staff permitted after the first. |

**When the person leaves.** A renewal gets at most two messages. The second goes
only to somebody else: another contact, address and name than the first. It needs
a permission recorded after the first message was requested, and after any answer
to it. One from before does not count until staff record it again. The approval
says that it is the second message, who had the first and when. In the renewal
resource `delivery` is the latest message, `earlierDeliveries` lists any before it,
and `blocked` in `permissions` says why a person cannot be written to. A renewal
that took in another counts the messages of both, so after two of them it sends
none. A stop on either message holds outreach to the whole account. Once the first
person’s record is erased, Buoy cannot tell who is somebody else. Do not guess a
recipient or send a replacement yourself.

- Before calling, read `_meta["com.runeditrun/standing"]` on the tool in
  `tools/list`. `yes` is `needed`, `standing`, `not_needed`, `each_time` or
  `policy` for each kind. The receipt's `yes` says `once` or `standing`.
- A held call on a paired installation carries `business_request`. Pass its
  `arguments` unchanged to the tool it names at the Business. The owner then
  reads the title, the address and every word on their Today and answers there.
  Every held call that only the owner can answer carries it, whichever tool
  made it. Without a Business, the owner answers on this installation's
  `/agents` page.
- The owner takes a lasting yes back on `/agents`. The next message of that kind waits
  again, unless company policy decides it or the owner has given a newer lasting yes. See
  [after a take-back](#after-a-lasting-yes-is-taken-back).
- A lasting yes ends when the mail service refuses the message it was given
  with, for any cause but a used-up sending limit.
- A rule that names `external` and lets it go is already the yes, and nothing
  waits. A rule that asks each time, a daily limit and a block decide as written.
  Permission, opt-outs, Pause and Stop apply after every yes.
- A message in a play needs no such yes. The owner's published version is the
  yes for its own steps, and company policy still decides.
- If the wording changes, the contact opts out or permission is withdrawn while
  a request waits, a yes sends nothing and says why. The request then no longer
  shows on Today. It can still be answered on `/agents`.
- A request held by a version before 0.1.31 never reaches Today. The owner finds
  it on `/agents`. When a request was held by another version that words the same
  approval differently, a yes changes and sends nothing. The agent asks again with
  a new key.

#### After a lasting yes is taken back

A take-back also answers every yes that was pressed before it, even one that finishes
later. That message can still go once, but it leaves no lasting yes behind. Company
policy then decides the next message. Look for **Sending outside the company** on `/agents`,
and for a narrower rule for one app or agent, which wins.

| Company policy | The next message of that kind |
| --- | --- |
| Lets agents act in general, and has no rule that names it | Waits for the owner, unless they have given a newer lasting yes |
| **Allow** or **Allow, then review** | Goes out without asking |
| **Ask first** | Waits for whoever the rule names |
| **Block** | Is refused, and nobody is asked |

A take-back is not a stop for everything:

- A message the owner already approved can still go once, if policy and the contact's
  permission still allow it. One that was accepted for delivery cannot be recalled.
- This action schedules nothing. Messages of a published play do not use a lasting yes.
  Stop the run, or turn off playbook messages under **Renewals, Customer messages**.
- Waiting requests stay open. Choosing yes for later ones on one of them gives a new lasting yes.

To have every later message wait, the owner sets **Sending outside the company** to
**Ask first** before the take-back. To hold agents altogether, they pause them on `/agents`.

Before agents start again, the owner checks **Goes out without asking you**, the waiting
requests, the policy rules above and every message whose outcome is unknown. Never
repeat a message with an unknown outcome.

An agent can help with that. It reads `yes` for each kind in `tools/list` just before
it sends, and tells the owner when a kind they took back still says `standing` or
`not_needed`. It cannot give or take back a lasting yes. After
`standing_approval_withdrawn` it checks the renewal's `delivery` first. If nothing was
sent and the message is still wanted, it repeats the call with the same key.

Versions 0.1.31 to 0.1.39 can put a lasting yes back when an earlier yes finishes after the
take-back. Updating does not remove one that already came back, so look at the list once.

Migration `0103_agent_standing_approvals.sql` must be applied before this
version runs. Without its table these sends are refused. Versions 0.1.32 and
0.1.33 keep the first yes, a lasting yes and the offer fields of a text as this
one does, and neither has the [stops calls](#stops-from-every-tool). Version
0.1.31 keeps the first yes and a lasting yes too, but it cannot fill the offer
fields of a text and would send the word `undefined` in their place. Take those
fields out of the saved texts, or turn both **Customer messages** boxes off,
before going back. Versions before 0.1.43 do the same with `{{offer.quantities}}`
and `{{offer.priceBefore}}`: an approved text that names one leaves with the word
`undefined` in its place. The owner takes both out of the check-in and the review
text and saves, or turns both boxes off, before going back.

Migration `0106_buoy_outreach_second_person.sql` must be applied too. Versions
0.1.35 and 0.1.36 on the same store send the first message about a renewal as
before and never a second one. Where two went out they show both, take the answer
to either, and a stop from either still holds the whole customer.

**Through this installation's own mail service.** This is off until the owner
turns it on, including after an upgrade and in a copy restored at another
address. It uses the mail service that already sends sign-in links
([mail providers](providers.md#sign-in-mail)). There is nothing else to build.

1. The owner opens **Renewals, Customer messages**, writes the check-in or
   review text and saves it. Saving approves that exact wording. The text can
   use `{{contact.name}}`, `{{account.name}}` and `{{account.renewalDate}}`.
   `{{offer.price}}`, `{{offer.start}}` and `{{offer.end}}` give the offer saved
   on that renewal: the price of the whole term, its first and its last day.
   `{{offer.quantities}}` says how many of each product it is for, such as
   `12 × Workspace, 3 × Reports`. `{{offer.priceBefore}}` says what the running
   contract costs and for how long, such as `9,000 USD for 12 months`. Buoy takes it
   from the recorded contract, and nobody can type it into a link. One
   text then serves every customer. A field is never left blank, printed as zero or guessed: when an offer states no
   quantity, or the contract no price, no whole number of months or an open question
   about its sum, the text is held and `blocked` says why. Without a saved offer it is not sent, and
   neither is one whose terms were corrected after the offer was saved: save the
   offer again first. Once such a text is accepted, `next` asks the agent to record
   with `buoy.renewal.offer_sent` that the offer went out.
   Sign with the company name and postal address, and say how to answer.
   Renewal and playbook messages have separate switches.
2. An owner or admin opens the renewal and uses **Let Buoy write to someone about
   this renewal**: the person, the text and how they know. The agent gives them the
   link in `outreach.permit.page`. People brought over from another
   product are listed there, one choice for each address, without those who asked for no
   mail. Someone else can be named too. It records the contact,
   its address in the text field `email` and the permission of step 2 of the receiver
   route, with the account as their source. The same values can be kept by hand under
   **Customer contacts and users**.
3. The agent copies `templateRevision` with the other values from
   `outreach.permissions`. An entry's `blocked` says what holds it. `subject` and `body`
   are the exact words the contact would read. An approval request shows them
   with the contact's name, ID and address. Changed wording, name or date ends it.

Each mail has one recipient, no attachment, a link to ask for contact or opt
out, and the one-click unsubscribe headers that mail programs use. Opening the
link changes nothing. An opt-out stops later messages to that contact and
address on every account and by either route. It holds after the address changes
or the contact or account is erased, by a one-way hash of the address. A no-mail
request [moved in from another product](agents.md#move-a-company-from-another-product)
or [said to another tool of the company](#stops-from-every-tool) is kept the same way, and only the owner can lift these. A reply holds later mail to that account until staff
clear the permission and record it again. An active account owner can get a signal
when the customer answers on the message page. An answer by phone or mailbox
is recorded under **Customer messages**. A customer who asks for contact is also listed for the people who can act,
[whoever owns the account](#customers-who-ask-for-contact).

`accepted` means the mail service took the message. It does not show that it
arrived. `unconfirmed` means the answer was lost, so the message may have been
sent. Staff check the mail service. Buoy never repeats it, even under a new key.
`execution_failed` or `approval_uncertain` after a send means the same: Buoy
could not save the outcome, so the message may have been sent. Read the record,
ask staff to check the mail service or receiver, do not repeat the send with
the same key or a new one, and tell the owner.
`refused` means nothing was sent. `reason` is the mail service's own name for
the cause and `next` says what to do:

| `reason` | Meaning | Next step |
| --- | --- | --- |
| `business_mail_recipient_forbidden:outside_mail_off` | The owner has not turned on mail to customers in the mail service. | Keep the message as a draft. Send it with a new key once they have. |
| `business_mail_recipient_opted_out` | This person asked for no more messages. | Never write to them again. |
| `business_mail_recipient_did_not_ask` | This person answered “I did not ask for this” to an earlier mail. | Do not write to them again. |
| `rate_limited` or `provider_rate_limited` | The mail service's sending limit is used up for now. | Once it has ended, read the record again and send with a new key. |
| any other name | The cause as the mail service gave it. | Fix that cause, then send with a new key. |

The second and third hold that person and address on every account. A playbook
message refused with the first stays a draft on its step. Any other refusal ends
the run.

A local or demo
installation never sends customer mail. Provider fees, bounces, complaints,
send windows and daily caps are not tracked here.

**Through the company's receiver.** This route is used when the mail route is off.

1. Configure `BUOY_OUTREACH_URL` with the company's exact HTTPS receiver URL
   and `BUOY_OUTREACH_SECRET` with a dedicated random bearer secret of at least
   32 characters. URLs cannot contain credentials, a query or a fragment.
   Local mode also accepts HTTP loopback. Demo dispatch is disabled.
   The receiver must resolve the native contact, enforce current permission,
   suppression and send windows, deduplicate by delivery ID and use the
   corresponding approved, immutable template. Use a no-charge receiver.
2. On a current confirmed contract, record the at-risk forecast or save the
   offer of another term. For a linked
   customer contact with permission, record the exact value
   `<renewal-id>:check-in` or `<renewal-id>:review` in a manual text customer
   field keyed `renewal_outreach`. Cite the source and select the matching
   source account. Preserve other field values on PUT. Clear permission on
   withdrawal. Only staff with native customer-field authority can record it.
3. Use an owner or admin sponsor with `renewals.list` and `outreach.send`.
   Local send grants require all four data classes and explicit scope selection.
   Read `buoy.renewals.list`, then follow the `buoy://renewals/{id}` link. Use
   its `id`, `revision` and a current `outreach.permissions` entry in
   `buoy.outreach.send`. Supply a unique operation key.

```json
{"renewalId":"<id>","renewalRevision":"<revision>","contactRevision":"<contactRevision>","template":"check-in","idempotency_key":"<operation>"}
```

The receiver gets a JSON POST with `deliveryId`, `renewalId`, `accountId`,
`contactId` and `template`. Authenticate the bearer, use the matching
`Idempotency-Key` and protect the per-delivery `Buoy-Reply-Key` as a secret.
A 2xx means accepted. Redirects and other HTTP errors produce `http-error`.
An interrupted or uncertain request remains `unconfirmed`. Inspect the
delivery with the receiver if uncertain. The original operation key only
returns the saved answer and sends nothing. The unique claim of each of a renewal's
two messages prevents another send even under a fresh key.

When a response arrives, POST `{"deliveryId":"<id>","response":"replied"}`
to `/api/buoy/outreach/reply` using the reply key as bearer. Send only
`replied`, `cancelled` or `stop`. Repeats are idempotent. A stop supersedes
a prior response and suppresses future outreach on the account. A cancellation
response alone cannot close a renewal. Reopen the renewal resource to see
`outreach.delivery` and the separate approved outcome. For a linked decision
include `renewalId` and `resultArrMinor` in the `buoy.renewal.prepare` payload
with the outcome, reason and evidence. The existing person approval records
the decision.

Use the following `buoy.renewals.list` arguments to count outcomes. The cohort
contains handoffs requested in the UTC window by either route, including later responses and
approved decisions on those exact opportunities. The denominator counts
acceptance or a confirmed response. The numerator counts approved
renewals. Unresolved outcomes, churn, response categories, HTTP errors, mail
refusals with their reasons in `refusals`, and uncertain requests remain separate. This measures association only.

```json
{"cohort":{"metric":"outreach","template":"check-in","from":"2026-12-01","to":"2027-01-01"}}
```

A signed-in CS manager can read the same figures with
`GET /api/buoy/renewals/outreach?template=check-in&from=2026-12-01&to=2027-01-01`.
Only readable accounts with full commercial access contribute. Local agents
need account and billing classes for this report.

### Customers who ask for contact

A customer who presses **Ask us to get in touch** waits for a person. The request is
listed under **Customers who asked you to get in touch** in the Inbox and on the
account, and the first page says how many wait. It is there when nobody owns the
account and when its owner no longer works here. Buoy assigns nobody and sends
the customer no reply. The page confirms the request and says that no call or
time is arranged yet.

**Stop these messages** replaces the reply on that delivery. So do one-click
unsubscribe, a receiver `stop` and staff recording that message’s opt-out.
Any pending request on it is withdrawn. Do not contact anyone or mark it answered
on the strength of the earlier request. The stop and its time replace the reply and
its time, so a stop alone cannot tell you whether a request came first.

A stop on a different delivery holds renewal and playbook messages to the account
without closing this request. A no-mail instruction recorded separately against a
person or address also leaves requests open. Neither asking nor marking lifts any
stop. A survey preference applies to surveys. Company Stop controls agent activity.

Access stays as it is. Whoever can read an account sees its requests, and an account
outside someone's assigned profile stays hidden with its requests. Owners and admins can
mark any request as answered, and so can the account's current owner. Someone with an
assigned profile can mark those of the accounts they may edit. When the account changes
hands, this follows at once.

An agent sees what its sponsor sees:

1. Call `buoy.renewals.list` with scope `renewals.list` and an unrestricted owner
   or admin sponsor. Local grants need all four data classes (`account`, `billing`,
   `support`, `sentiment`). For the week starting 24 December 2026 UTC, use these
   `tools/call` arguments:

   ```json
   {"cohort":{"metric":"worklist","from":"2026-12-24","to":"2026-12-31"}}
   ```

   The window includes midnight on the 24th and excludes midnight on the 31st.
   It guides renewal selection. Open requests count regardless of when the customer
   asked or whether the account appears in the renewal rows. Read
   `result.structuredContent.cohort.contactRequests` alongside `rows`, longest wait
   first. If `contactRequestsOmitted` is positive, the first 50 are only part of
   the list. Have the owner review the rest in the Inbox (first 100, then check
   accounts or refresh as work is completed). `omitted` counts renewal rows
   separately. Empty arguments `{}` list accounts. The renewal resource
   `buoy://renewals/{id}` reads one renewal. Its `outreach.delivery` and
   `outreach.earlierDeliveries`, like a row’s `message-answered` signal, are evidence.
   A stop takes precedence in that signal even when a different request waits.
   A reply can remain there after someone dealt with it.

   Use each request's `accountId` to call `buoy.account.inspect` with scope
   `account.inspect` (for example, `{"accountId":"nobody"}`). Read
   `result.structuredContent.contactRequests` and match `requestId` and `askedAt`.
   The worklist names the account. Only owners and admins see `contactName` and
   `ownerActive` on the account read. Flag `ownerActive: false` for the owner first,
   including accounts with nobody assigned. `stopped: true` means that the customer
   asked for no more mail as well. A false flag grants no permission.
2. Recheck the exact request. If the name is missing, ask staff to review it
   without guessing who to contact. A person handles the request in line with
   the customer’s latest wishes. When stopped, never write.
3. **Mark as answered** in the Inbox, or `buoy.outreach.answered` with `accountId`,
   `requestId`, `askedAt`, what was done in `done` and a fresh `idempotency_key`.
   This needs `task.complete`, an owner or admin sponsor and the company’s
   policy decision. Retry an interrupted call unchanged.

The mark ends only that request. Later mail remains held until staff record fresh
permission, and an opt-out stays. Pressing twice before the mark makes one request.
Asking again on the page after the mark gives the same `requestId` a new `askedAt`.
A stop on that message prevents reopening. On HTTP `409` or MCP `native_conflict`,
read again. Never transfer an old answer to a new request.

The personal Inbox signal is history, even if unread. The active owner may also
get it by email or digest. A page request and a stop can both reach them after
withdrawal. A receiver reply creates no such signal. It has no event time to
distinguish a repeat from a fresh request after a mark, so check the receiver
for genuine new work. When staff record the first reply themselves,
it starts out dealt with. Repeating that entry cannot close a customer request.

Earlier marks remain in `notes` and in the person’s export and installation archive.
The [messages file](backups.md#take-your-records-to-another-product) shows the
current answer. Erasing the person clears the words, including copies in waiting
agent approvals, and expires those approvals. An open renewal request can remain
without a name. Erasing a playbook contact clears the reply and disables the link.
Removing the account removes its requests.

**After the update to 0.1.38, once.** An owner or admin checks the Inbox.
Older releases did not distinguish a customer request from a staff-recorded reply.
Review surviving replies, even where no owner heard of them. Mark work already
done from evidence. A superseded reply stays out of the list. No new grant is needed.

**Going back.** Version 0.1.38 adds one table, `buoy_contact_answers`. Take the usual
database backup first. Release 0.1.37 runs on the updated database and ignores the
table. It tells only an active owner about a request and shows no mark, so go through the
list before you go back. A mark that an agent asked for and that waits for a yes is refused
there and records nothing. After another update the marks are still there, and
only outstanding replies from in between are listed. `node tests/contact-request-undo.mjs PREVIOUS_BUILD [OLDER_BUILD]`
proves this on one store.

### Stops from every tool

Somebody who tells one tool of a company not to write to them hears from none.
Buoy checks at the moment of sending, so a message that was already prepared,
approved or waiting is held too. The refusal says when and where they said so,
and that nothing was sent. Another spelling of the address is the same person.

- **With a Business**, its mail relay is the one list. Buoy tells it every stop
  that Buoy hears: the link in a message, an answer from the receiver or recorded
  by staff, requests moved in with an address, and stops an agent takes. If the
  relay is down, the hourly job tells it later. Buoy asks the relay before each
  letter. A stop there cannot be taken back, so the relay still refuses after the
  owner lifts one here. When a Business is connected later, give the stops taken
  before once more: Buoy kept only a mark of a person it does not know, and can
  tell the relay when it reads the address again.
- **Without a Business**, stops travel with the agent. Before letters go out, and
  at least once each day, call `buoy.stops.take` with the stops of the other tools
  and `since`. The answer also holds what Buoy learned since that mark, without the
  rows you just gave. Keep the returned `mark` for the next round. Between two
  rounds a letter can still leave to somebody who has just told another tool.

Both calls need an owner or admin sponsor and no approval. A local credential can
carry `stops:read` and `stops:write` too. Up to 1,000 stops fit in one call:

```json
{"stops":[{"email":"ada@example.test","at":"2026-03-31","said_to":"Platter, the stop link in a message"}],"since":"","idempotency_key":"<operation>"}
```

The same or an earlier stop given again changes nothing, and a later one replaces
the day and words, counts as `taken` and is listed again after every earlier mark,
so a tool with a yes in between hears of it. `newer_yes` lists people for
whom the owner lifted a stop after that time: their yes stays. Buoy keeps a one-way
hash and names only an address it still holds. `address_unknown` counts the others,
such as an erased person. It counts marks, not people: one person can leave a mark for
their address and one for their name at a customer. With a Business it keeps the address of somebody it does
not know only until the relay has heard the stop.

A letter is every customer message, every playbook message or draft, every survey
invitation, and every reminder, notice or digest to a colleague. What a colleague
would have been mailed stays readable in Buoy. Sign-in links still go.

### Cohort summaries

On either read, omit `cohort` for the usual records. To request a summary,
pass one of the following `tools/call` argument objects. Use UTC calendar dates.
Each window includes its first midnight and excludes its last. The Worker
supplies `asOf` at read time. Reopen the same tool with the same arguments and
read `result.structuredContent.cohort`. The result is computed from retained
evidence and current permissions and mappings. Later evidence can change it.

**buoy.renewals.list** requires `renewals.list` and native pipeline access.
Local grants need the account class. Churn also requires billing access and
an owner or admin sponsor. The renewal and churn counts exclude Stripe.

```json
{"cohort":{"metric":"worklist","from":"2026-01-01","to":"2026-02-01"}}
{"cohort":{"metric":"notice_days","from":"2026-01-01","to":"2026-01-15"}}
{"cohort":{"metric":"decisions","from":"2026-01-01","to":"2026-01-10"}}
{"cohort":{"metric":"renewals","from":"2026-01-01","to":"2026-01-10"}}
{"cohort":{"metric":"churn","from":"2026-01-01","to":"2026-01-10"}}
```

- **Worklist**, **notice_days** and **decisions** return account rows for a day's
  work, the last days to give notice with who was told, and a period report. See [a week of renewals](agents.md#work-a-week-of-renewals).
  They need an owner or admin sponsor. Local grants need all four data classes.
  `notice_days` selects by last notice day and returns `noticeMail` and
  `mailConfigured` even with no rows. [Check the switch before importing](agents.md#check-weekly-staff-mail-before-importing).
  Decisions include outcomes recorded under company policy and are selected by approval date.
  Account erasure removes saved answers that name the account.
- **Renewals** counts each recorded contract's account, start and end combination
  once by due date. Only evidenced, approved renewals count, including expansion
  and contraction. An approved renewal is unresolved while the account's reported
  subscription does not show the new term. The denominator includes all due terms. Terms still open, judged or not,
  unresolved terms (including deferrals) and accounts without terms appear as
  `forecasts`, `unknown` and `missingAccounts`.
- **Churn** uses the last confirmed positive recurring coverage active immediately
  before `from`. Each account counts once. A native approved churn decision
  becomes effective at midnight after the inclusive contract end, only once
  that boundary has passed without continuing positive coverage. An expired
  term alone leaves the outcome unknown. A scheduled end contributes no loss.
  Coverage needs confirmed opening terms and dated, approved outcomes through
  the requested window.

**buoy.workspace.snapshot** requires a consenting Business grant with
`workspace.snapshot` and an owner or admin sponsor. Replace the example source
ID and event names with the authorized product source and its exact definitions.

```json
{"cohort":{"metric":"retained","sourceId":"example","event":"Report published","from":"2026-01-01","to":"2026-01-10","returnFrom":"2026-01-10","returnTo":"2026-01-15"}}
{"cohort":{"metric":"day7","sourceId":"example","signupEvent":"Registration completed","event":"Report published","from":"2026-01-01","to":"2026-01-14"}}
```

- **Retained** counts distinct original participants who repeat the same event
  in a later, non-overlapping window over all original participants.
- **Day seven** takes each person's first observed completed registration.
  A return needs meaningful activity on the UTC date seven days later.
  Signups enter the denominator after that full day ends. `immature` counts
  those still waiting, even if activity has already arrived.

Both require source-authorized, timestamped `track` or `event` records with
stable message IDs and reviewed user-to-person and account membership links.
A receipt without a producer timestamp cannot date a return. A participation
window without linked follow-up evidence leaves the numerator unavailable.
The product owner establishes which events mean participation,
completed signup and meaningful use. Complete coverage would require the
producer to attest delivery across both windows and registration firstness.
Buoy has no such guarantee. Observed counts remain partial. Anonymous traffic
and identify calls cannot supply these events.

Check `coverage` before using the numerator and denominator. `complete` covers
the retained native scope, including a possible zero. `partial` flags limited
evidence. `no_source` marks missing evidence and `read_failure` a failed source
read. Unavailable counts are null. A zero denominator has no rate. Scope,
native authority and policy refusals return MCP errors without counts.

### Run a synthetic week

`node tests/customer-week.mjs` plays five days for sixty invented customers
against the built Worker. It prints each morning's order, the week's decisions
in money, the next month and every agent call. Edit the customers in
`tests/customer-week-fixture.mjs`.

### Renewal cash

Call `buoy.renewals.list` with scope `renewals.list`, an unrestricted owner or
admin sponsor and both `account` and `billing` access. The tool reads retained
observations from reviewed Stripe customer bindings. It makes no provider
requests. Pass these `tools/call` arguments with UTC dates, start inclusive
and end exclusive.

```json
{"cohort":{"metric":"renewal_cash","from":"2026-08-01","to":"2026-12-01"}}
```

Read `result.structuredContent.cohort.native` by currency. Each row counts
payments and refunds and reports nonnegative `collectedMinor` and `refundedMinor`.
Their difference is `netMinor`. Use the whole window for cumulative cash or
repeat with adjacent months. A payment settled on October 1 and partly
refunded on November 1 contributes to October collections and November
refunds, even if the first payment attempt failed in August. ARR, forecasts,
approved outcomes and credit notes do not supply receipts.

Buoy matches subscription-cycle invoices to successful payment intents by
reference, currency and amount. The invoice’s `status_transitions.paid_at`
dates the payment. Successful refunds use their creation time and must link
through the charge to a verified payment, even if it settled before the
window. A conflicting charge, currency or payment reference cannot reverse
that receipt. Repeated observations of the same provider record count once
within its reviewed binding. No FX is applied.

Check `coverage` first. `no_source` means no reviewed Stripe observations and
`read_failure` means evidence could not be read. Both return an empty list.
Observed totals are `partial`. Check the counts to distinguish no verified
activity from payments and refunds that net to zero.
`missingAccounts` counts accounts without observations
and `reducedAccounts` counts stale or impaired sources. `unverified` counts
excluded invoices and successful refunds across retained evidence, including
older reads without settlement or attribution details. A later sync can
supply missing facts.

### Follow failed renewals

Use the same scope and permissions as renewal cash. Send these JSON-RPC
requests to `/mcp`, replacing the example URI with an exact returned link.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"buoy.renewals.list","arguments":{"cohort":{"metric":"renewal_recovery","from":"2026-08-01","to":"2026-09-01"}}}}
{"jsonrpc":"2.0","id":2,"method":"resources/read","params":{"uri":"buoy://observations/{id}"}}
```

Read `result.structuredContent.cohort.failures`. Each row identifies a cycle
invoice within its reviewed binding. The UTC window selects its first observed
failed payment, inclusive of `from` and exclusive of `to`. Stripe's retained
error has no attempt timestamp. Repeated observations of the failure count
once. A failed intent must match the open invoice and outstanding amount.
An attempt count or overdue invoice alone cannot establish failure.

Follow `failureUri` and `latestUri` with `resources/read`. Check freshness
and `reduced` before acting. Outcomes use retained evidence through `asOf`,
including movements after the window.

- `open` means the latest read still shows a failed payment on the open invoice.
- `collected` links the verified later payment in `paymentUri`. Each verified
  refund has its own `observationUri`. Compare `failedMinor` with the separate
  collected, refunded and net amounts in the invoice currency.
- `unknown` needs review. Examples include a missing latest invoice, a changed
  intent or an unverified settlement date. Cash amounts are null for open and
  unknown rows.

Coverage is partial even when every observed failure has a payment. A sync
can miss failures between reads. Use `renewal_cash` for settlement periods.
Neither metric establishes ARR, approves a renewal or attributes cash to outreach.

### Renewal evidence resources

Follow the MCP resource links in `buoy.renewals.list` using `resources/read`.
`buoy://renewals/{id}` carries the renewal revision, expected ARR as a yearly
rate in native currency, `amounts` with the signed term's own worth, the owner's
`offer` decision with its `offerHref` and the `suggestOfferHref` that
[fills in the form](/docs/agents#from-an-empty-installation-to-a-decided-renewal), the link
`outreach.permit.letter` to one page for the offer and its message, and the exact confirmed contract version or linked Stripe observation
used to compute it. If a subsequent Stripe observation was used to reconcile an
approved outcome, the renewal includes that observation's URI alongside the
expected amount, observed amount, and difference. The comparison URI is null
while provider evidence is pending.

`buoy://observations/{id}` reads a specific retained Stripe snapshot with its
original account revision, source reference and billing document. The previous
snapshot remains readable after a later sync. Both templates use
`renewals.list`, company policy and native staff access. Local credentials
need the `account` data class for confirmed-contract renewal records and the
`billing` class for Stripe observations. A billing-only credential discovers
the observation links. Stripe-backed renewal records require both classes.

`buoy://experiments/{id}` reads the native report under `experiment.report`.
Preparation includes this link when the current credential also grants report
access. The report shows the draft's actual status immediately after preparation.
[Signed private check-ins](experiments.md#signed-private-check-ins) require
separate Business grants under the original agent, client, consent and assigned
owner or administrator. The native leadership route remains available.

Clause metadata identifies the native slice a tool uses. It does not establish
completion of an umbrella clause. Preparation creates no approved task,
confirmed renewal, intervention enrollment or measured customer outcome. Only `buoy.outreach.send` and `buoy.playbook.send` contact customers,
through the installation's mail service once the owner turns that on, or
through their respective configured receivers. Existing internal notification
mail remains a separate native flow, with its own recipient permissions and
provider fees.

## Identity, policy and person actions

Business tokens use the installation's owner-claim trust and canonical `/mcp`
audience. Their sponsor resolves through the signed Business-to-native-person
binding; token email is not authority. A token whose email no longer matches
its bound native person is refused; an email change never moves the binding.
The native owner lifecycle claims the
owner and completes Buoy's ordinary `/setup` form. Local opaque credentials
continue to identify their issuing owner, current command scopes and four
data-class grants. Both credential paths retain the agent as the effect actor
and the current native person as sponsor. Suspended or revoked authority cannot
be recovered from an earlier saved principal.

One company-policy pipeline decides MCP calls and the former local
`/api/buoy/commands` operations. A new installation needs an explicit answer for each class used. The owner can answer at
`/agents` or Business adopts one through `/api/rer/agent-policy`. A local grant
cannot widen that policy, and company permission cannot widen native authority.
The owner can Pause through `/agents`; the existing native Pause control also
stops dispatch and guarded account writes.

Pause and a Business Stop also hold [Buoy’s own AI](https://github.com/just-every/run-buoy/blob/main/docs/ai-schedules.md#when-agents-are-paused-or-stopped),
playbook webhooks and onboarding follow-up. An agent is refused meanwhile, so it
cannot read that state itself. After a Stop, ask the owner to open **AI settings**:
only they can let that work go on, and your own access does not come back with it.

Under an all-autonomous policy, the permitted operation runs. Under a held
policy with standard set to review, standard operations run and enter
the review feed. That review is separate from native proposal approval. Owners,
admins and explicitly authorized staff still use their native approval doors;
these tools grant no person approval, provider account, erasure
or credential-management operation. No tool supplies native undo.

## Revisions, replay and accounting

Buoy revisions remain opaque strings. The two account preparation tools accept
the exact string as `expected_revision`; a mismatch refuses execution. Every
mutating MCP call requires `idempotency_key`. Replay returns the saved result
without repeating the effect, while changing a request under the same key
is refused within the replay window. Completed replay claims expire after 30 days.
Experiment preparation also preserves its native `operationKey`.

These operations incur no metered agent charge and exercise no provider-spend
cap. Shared provider-spend enforcement is not implemented; this subset grants
no paid action. Internal notification-provider fees remain outside the USD0
agent-operation ledger. A read, proposed experiment or task draft does not prove
provider execution, delivery, revenue retention or customer confirmation.

## Contract and verification scope

The manifest declares a native phase fixture and journey through public owner
and agent doors. They prepare fresh source-evidenced accounts, typed tenure and
matched cohorts and inspect retained proposals, attribution and inert outcomes.
The historical CORE receipt below predates the added signed account tools.
The focused Worker journeys cover those tools. Canonical
BASE-AGENT-001 through BASE-AGENT-013 requirements remain in CONTRACT.md; omitted
capability families retain explicit partial gaps rather than disappearing.

SURFACE-001 through SURFACE-009 remain partial. Full Core-job adapters, resource
templates, outside/commercial/access/provider classifications, change streams,
specialist handoffs and the joined CRM/billing/support/usage recovery week still
require implementation and their own proof. Native source copies and a small
tool registry do not establish those outcomes.

### Signed account proof and rollback

`tests/account-journey.mjs` exercises separate autonomous and standard-review
installations over the emitted Worker, with mail disabled. It checks native
state, a person-selected approval, changed policy, Pause, consent revocation
and replay after a fresh Worker starts on retained D1. `tests/agent-grant-journey.mjs`
checks first permission, limits and old scopes. Run both after building with
`node --test --test-concurrency=1 --test-name-pattern="^AGENT-001 (delegated|grant)" tests/flows.test.mjs`.

For rollback, stop writes, retain the migrated store and use the previous
Worker. Keep migration 0093 applied. The earlier build can read existing
renewals but lacks the new tools and recovery fields. Avoid editing recovery
plans on that build because it can discard unfamiliar fields on save.
Restore the newer Worker against the same store to read the retained plan,
project, audit and replay state. Do not restore earlier grants or clear claims.

## Historical CORE conformance

That historical run used Base `2135c394939f4a737adabdc8003b0e667b31ac5a`.

On 29 October 2026, `BUOY_VERIFY_SUITE=agent-door pnpm exec rer verify --json`
with the installed rer 0.2.91 passed 588/588 BASE-AGENT points, including
Buoy’s native specialist journey. Build, run-site build, typecheck and the
existing native governance journey passed. The fixture proves real native
preparation, matching, dual attribution, changed-argument replay refusal and
stale opaque-revision refusal. This is evidence for the declared CORE slice,
not a completion claim for the full customer-success contract.

Owner erasure removes every saved answer that names the account from executed
approvals and call receipts, whichever tool produced it. It also removes pipeline summaries,
held pipeline edits and the affected approved renewal resource contents. For signed plays, contact erasure invalidates the reply authorization and
removes rendered draft previews, including reviews queued after erasure.
Account erasure drops the run, expires pending work and removes saved
play read results. Other retained door arguments,
approvals and audit still need broader account/contact custody mapping. No agent erasure or
privacy tool is enabled by this adoption; broader custody proof remains owed.
A waiting message request keeps the words, name and address it shows until it is
decided, and erasure of the contact or account clears them and closes it. The door
forgets a call's arguments once it is decided. For recorded terms and outcomes the
approval keeps the account, proposal, term dates and source reference, so the record
can still name who approved it. Account erasure removes those too.

`agent_door_standing_approvals` holds the owner's lasting yes to a kind of customer
message, and its take-back: `id`, `business`, `installation`, `owner`,
`native_owner`, `surface`, `rule`, `classes`, `granted_at`, `granted_by_approval`,
`revoked_at` and `revoked_by`. It names no customer, so contact and account erasure
leave it. It travels in archives and exports and counts only for the installation
and company it was given in. Look at `/agents` after a restore.

Installation-bound door policy, grants, saved calls and approvals are excluded
from portable transfers, while audit evidence remains retained.

The preparation-state witness has its own `workspace.snapshot` Business scope.
Existing local credentials retain their issued command grants and cannot
use that witness or the signed account scopes. Assigned native profiles receive no proposal or experiment
metadata beyond their existing scoped account projection.

The earlier production-Worker walkthrough used Avery Chen (owner), Blair Morgan (Business
admin) and Casey Rivera (member), admitted through signed owner claim and real
native invitations. Owner/admin/member calls retained their native sponsor ids
through their signed native bindings. With 0.2.91, each token email must also
match its currently bound native person; earlier identical-email admission is
no longer supported. Unknown, inactive and expired principals were
refused; a native admin promotion alone did not make a Business editor. Named
owner approval executed once, rejection did not execute, consent revocation
expired queued work without changing the native proposal witness, and Pause
refused the next call. Agents, pending/executed/rejected/expired approvals,
blocked/unavailable states, native audit, account attribution and notifications
were exercised at 1440px and 390px. Account evidence controls retain 44px targets.
