# Run an approved retention play

Use a signed Business delegation to select and operate a published manual
play on **one assigned account**. The native playbook, account and customer
records remain authoritative. This example compares a private follow-up
with an adoption intervention on an account due in 30 days.

## Manager lab

Use synthetic records only. From the seed root with Node 22.20.0, Corepack and the pinned dependencies, build the Worker and run the focused checks.

```sh
export npm_config_ignore_scripts=false WRANGLER_SEND_METRICS=false
corepack pnpm@10.12.4 install --frozen-lockfile
corepack pnpm@10.12.4 run build:app
corepack pnpm@10.12.4 run typecheck
node --test --test-concurrency=1 tests/signed-play*.test.mjs
```

The following command exercises the emitted Worker with disposable D1 and
the local Business signer. [The fixture](../tests/signed-play-fixture.mjs)
creates a staff session, calls native HTTP endpoints, and sends each `ok`
call through signed `tools/call` at `/mcp` as `buoy.playbook.<verb>`.
The only play network route is intercepted at the Worker boundary and sent
to a loopback receiver. It never opens a provider account or contacts a
customer. Keep the receiver's per-request credentials inside the fixture.

```sh
node - <<'LAB'
(async () => {
  const assert = require('node:assert/strict')
  const {lab, key, publishPlay, task, branch, draft, wait} =
    await import('./tests/signed-play-fixture.mjs')
  const l = await lab()
  try {
    const accountId = 'adoption'
    const p = await l.setup(accountId, [task, {...branch, otherwise: 3}, draft, wait])
    await publishPlay(l.api, l.owner, accountId, [task], 'Private follow-up')
    const read = (verb, args) => l.ok(verb, args)
    const change = (verb, args) => l.ok(verb, {...args, idempotency_key: key()})
    const list = await read('list', {accountId})
    assert.equal(list.plays.length, 2)
    const selected = list.plays.find(row => row.enroll.playbookId === p.book.id)
    const {runId} = await change('enroll', selected.enroll)
    const progress = () => read('progress', {accountId, runId})
    const step = async (verb, kind) => {
      const {next} = await progress()
      assert.equal(next.tool, 'buoy.playbook.' + verb)
      assert.equal(next.kind, kind)
      return change(verb, next.args)
    }
    const {taskId} = await step('advance', 'task')
    assert.equal((await l.api('/state')).tasks[0].id, taskId)
    await step('advance', 'branch')
    assert.equal((await step('send', 'email-draft')).status, 'accepted')
    const before = (await progress()).handoff
    assert.equal(before.receiverReportedDeliveryAt, null)
    assert.equal(before.response, null)
    assert.equal((await l.reply(0, 'delivered')).status, 204)
    assert.equal((await l.reply(0, 'replied')).status, 204)
    await step('advance', 'wait')
    await change('stop', (await progress()).stop)
    const final = await progress()
    const native = await l.api('/playbooks?accountId=' + accountId)
    assert.equal(native.runs.find(row => row.id === runId).status, 'exited')
    console.log({requests: l.requests.length, handoff: final.handoff.status,
      reportedDelivery: Boolean(final.handoff.receiverReportedDeliveryAt),
      response: final.handoff.response, run: final.status,
      decisions: (await l.api('/state')).decisions.length})
  } finally {
    await l.close()
  }
})().catch(error => { console.error(error.message); process.exitCode = 1 })
LAB
```

Expect one request, `accepted`, reported delivery `true`, `replied`,
`exited` and zero decisions. Before enrollment the two eligible choices
appear in `plays`. The selected version then moves to `runs`. The first
step creates a private task and changes the account revision. The branch
tests whether renewal is within 90 days. The message uses the published
subject and body with native account and contact values. The final wait
remains inert until a fresh authorized call or Stop.

The [usage case](../tests/signed-play-evidence.test.mjs) instead evaluates
`adoption.current.eventCount`. A native authenticated intake event for a
reviewed person and group changes the branch, invalidates the old request
and skips the message. The [policy cases](../tests/signed-play-policy.test.mjs)
exercise pending approval, withdrawal, assignment, role, erasure and a
simultaneous staff Stop. They also erase a contact while the receiver
is answering and verify that the later review keeps no draft preview. The [restart case](../tests/signed-plays.test.mjs)
loses the HTTP response and reopens the retained store in a new Worker.

## Recover a waiting run

Use the same signed delegation throughout. The sponsor must still be the
assigned owner or administrator. Keep `playbook.publish_private` for private task-only versions
and `playbook.publish_private_waits` for timed private versions. Each `buoy.playbook.list` returns live eligible `plays` plus up to
100 `runs`, newest start first and ascending run ID for equal starts. Only
the run summaries are paginated. The last page has `nextRunCursor: null`, even when full.

Here `call` invokes the named MCP tool with the given arguments, returns
`structuredContent` on success and throws on refusal. Use your account ID
and the playbook ID from the original enrollment receipt.

```js
async function findWait(call, accountId, playbookId) {
  let args = {accountId}
  let waiting
  for (;;) {
    const page = await call('buoy.playbook.list', args)
    waiting ??= page.runs.find(r =>
      r.playbookId === playbookId && r.status === 'waiting')
    if (page.nextRunCursor === null) break
    if (!page.nextRunCursor) throw Error('Paging unavailable. Check the Worker version.')
    args = {accountId, runCursor: page.nextRunCursor}
  }
  if (waiting) return call('buoy.playbook.progress', {accountId, runId: waiting.runId})
}
```

For 100 later completions, expect the wait on page two. If you already
know the run ID, go directly to progress. Check the account, playbook,
version, journal and due time against the original plan. In this example
the approved version has a wait named `delay` followed by a delegated
private task named `prepare`. Supply its original `versionId`. Inspect
each returned step and keep each request and decision before proceeding.
A held action needs its own approval.

```js
const run = await findWait(call, accountId, playbookId)
if (run?.accountId === accountId && run.playbookId === playbookId &&
    run.versionId === versionId && run.status === 'waiting' &&
    run.next?.tool === 'buoy.playbook.advance' &&
    run.next.kind === 'wait' && run.next.step === 'delay') {
  const target = {accountId, runId: run.runId}
  await call('buoy.playbook.advance', {...run.next.args, idempotency_key: crypto.randomUUID()})
  const ready = await call('buoy.playbook.progress', target)
  if (ready.versionId === versionId && ready.next?.tool === 'buoy.playbook.advance' &&
      ready.next.kind === 'task' && ready.next.step === 'prepare') {
    const receipt = await call('buoy.playbook.advance',
      {...ready.next.args, idempotency_key: crypto.randomUUID()})
    const final = await call('buoy.playbook.progress', target)
    if (!receipt.taskId || final.status !== 'completed' ||
        !final.journal.some(event => event.taskId === receipt.taskId)) {
      throw Error('Reconcile the original decision and task with staff.')
    }
  }
}
```

Keep the exact write request for reconciliation. A missing next step can
mean a hold, a wait or lost eligibility. Do not re-enroll to resume.
An empty history says nothing about staff or other delegations. Their
active runs and recent starts still block entry. A handoff or an uncertain
result establishes no delivery. Check original receipts and receiver
reports before any further action. Never resend with a new key.

Copy the cursor unchanged. On a cursor conflict, discard the traversal
and start with just `accountId`. Check current access first on denial.
Pages are live reads. A different scope set, handover, changed list
context or offers (including a weekly cutoff), or changed visible run
summary or revision can invalidate the cursor. Never combine pages across
a restart. This check covers the list evidence. Read progress for current
journal and receiver details. A change after the last read is still possible.

### Undo paging

Follow [Upgrade and isolated return](#upgrade-and-isolated-return).
Retain known account and run IDs. The staff run list and signed 0.1.21
list show at most 100 runs. A missing ID never proves absence. The old
signed tool rejects cursor input. Use the previous Worker only for
isolated health checks. On compatible code, discard old cursors, start
a new traversal and reconcile known IDs with progress under current
authority. See the [local measurements](play-history-checks.md#local-history-cost).

## Delegate private publication

An installation owner or Business administrator must hold the account.
Give the agent the ID and revision of an existing segment that includes it.
The company can add `playbook.publish_private` once to the signed Business
consent alongside `playbook.list playbook.enroll playbook.progress playbook.advance playbook.stop`.
Choose the policy for both standard and live actions. With autonomous
execution the agent can publish successive versions without a staff
publisher. Review and approval still apply whenever the company elects
them. The publication scope grants no other tool. Local tokens, older
consents and `playbook.send` confer no private publication authority.

Read the account revision with `buoy.playbook.list`. Call
`buoy.playbook.publish_private` with arguments like these, substituting
the current IDs and a new write key.

```json
{
  "accountId": "<assigned account>",
  "accountRevision": "<current account revision>",
  "config": {
    "name": "Private onboarding check",
    "reentryDays": 7,
    "enabled": true,
    "agentAudience": {
      "segmentId": "<existing segment>",
      "segmentRevision": "<current segment revision>"
    },
    "steps": [
      {"id": "usage", "kind": "task", "title": "Review adoption notes", "delegated": true, "dueDays": 2}
    ]
  },
  "idempotency_key": "<new write key>"
}
```

Keep names and titles generic. They remain in playbook history. The server
sets the sponsor as run owner and requires manual entry. Choose a whole
number of days from 1 through 365 in `config.reentryDays`. Omitting it
selects 30 days on both publication and replacement. Repeat the value
when editing a weekly play to keep it weekly.
Use 1–32 delegated tasks in order, each with a unique step ID and a due
offset of 0–365 installation calendar days. The whole version must qualify.
No message, wait, branch, approval step, webhook, child, field change or
automatic trigger can accompany these tasks. Private tasks generate no
notices or reminders.

Publication returns `playbookId`, `versionId`, `enabled` and the effective
`reentryDays`. It creates no segment, enrollment or task. To replace
your version, include
`"replace": {"playbookId": "...", "versionId": "..."}` at the top level
with the last receipt's exact IDs. Send the full config again. Set
`enabled` to false to free a slot. Up to 50 playbooks may be enabled
across the installation. History stays available. Re-enabling requires
capacity and creates a new version. No existing run switches versions.
Staff publishing over a version ends the agent's editing authority.

List again and follow the separate enrollment and advance calls below.
Even a segment containing many accounts authorizes only the named account
on this version. Keep the new scope on private reads, enrollment, advance
and retries. Buoy checks the Business, agent, client, consent, sponsor
version, account handovers, active segment entry and current version.
A transfer back does not revive an earlier assignment. After withdrawal
or a replaced version, stop any open run. Staff can always use the native
Stop action. For a lost response, check the original decision, stored
receipt and current definition before doing anything else. Never replay
a call during upgrade or recovery.

### Private sales follow-up with elapsed waits

For an internal sales review, have the company grant
`playbook.publish_private_waits` in signed Business consent. Confirm the
issuing service supports that exact scope and check for
`buoy.playbook.publish_private_waits` in `tools/list`. If it is absent,
the operator must arrange issuer support and fresh consent. Buoy cannot
issue it locally. An assigned installation owner or active Business
administrator must sponsor the work. A manager title alone gives no access.
Staff still set the assignment and supply the existing segment ID and
revision from `GET /api/buoy/segments`. Choose standard and live policy
in the company settings. Check the order and seconds in any elected review
or approval at `/agents`.

Keep that scope alongside each separately authorized operation below.
Use the same Business, agent, client, consent and sponsor. The task-only
grant and the timed grant each read and revise only their own private
version type. Start a new definition to change types.

1. Read `buoy.playbook.list` with `accountId`. Use the publication example
   above with the returned account revision, your segment, a generic name
   and the following replacement for `config.steps`. Call
   `buoy.playbook.publish_private_waits` with a fresh write key.

   ```json
   [
     {"id":"check","kind":"task","title":"Review sales notes","delegated":true,"dueDays":0},
     {"id":"pause","kind":"wait","title":"Allow time for review","seconds":60},
     {"id":"review","kind":"task","title":"Check internal next steps","delegated":true,"dueDays":1}
   ]
   ```

2. Save the publication receipt. List again and verify the version and
   seconds. Submit its exact `enroll` object to `buoy.playbook.enroll`
   with a fresh key. Save the run ID. Enrollment creates no task.
3. Read `buoy.playbook.progress` with the account and run IDs before
   each action. Use the returned `next.args` and a fresh write key only
   when it names `buoy.playbook.advance`. Advance once for the first task
   and again to start the wait. Elapsed time starts on that second write,
   independent of task completion. Check `dueAt` in UTC. Before then
   `next` is null. At or after that time, check progress again. Advance
   once to finish the wait and separately to create the second task.
   Someone must return and make those signed calls. No automatic wake-up,
   enrollment, reminder or customer contact occurs.
4. After interruption, [recover the original run](#recover-a-waiting-run).
   Check its exact version, position and journal. A missing next step
   after the deadline can mean lost eligibility. Check assignment,
   segment entry and policy. Use the independent `playbook.stop` scope
   with the current stop object or have staff Stop the run.

Use 3–32 total steps and at least one wait. Each wait requires a unique
ID, title and 1–31,536,000 whole seconds directly between two delegated
tasks. No adjacent, first, last, conditional or approval waits, branches,
jumps, ordinary tasks, external steps or other actions qualify. The same
task offsets, manual entry, 1–365 day re-entry interval, 50 enabled
playbook limit and exact replacement rules above apply. A replacement
never moves an open run. See the [isolated .22 backout](private-waits-checks.md#isolated-return-to-022)
for this change.

### Run a weekly check

For the example above, a run starting Monday at 09:00 UTC can run again
the next Monday at 09:00 UTC if it has completed or exited. Each day is
24 elapsed hours. A late finish or Stop after the cutoff permits immediate
reconsideration. Task due dates and whether somebody finished the task
are separate from run status. Stop leaves tasks in place.

1. Compare the interval in the publication review with the receipt and
   the staff definition under **Multi-step playbooks**. A pre-update
   receipt may lack the interval. Read the saved definition.
2. Call `buoy.playbook.list` with the account ID. Check `plays[i].reentryDays`
   on the eligible private version. During the interval or while a run
   remains active, expect no offer for that play. Check `runs` and use
   `buoy.playbook.progress` with the account and run IDs.
3. At or after the cutoff, list again. Submit the exact `plays[i].enroll`
   with a fresh write key to `buoy.playbook.enroll`. Check the interval
   and version in any enrollment review. Use progress and then
   `buoy.playbook.advance` with the returned next arguments and its own
   write key. One advance creates the example task and completes the run.
   No timer enrolls the account. A competing request may win, so inspect
   the run before doing more work.

The current version's interval applies to previous starts for this playbook
and account. Shortening can make an ended play eligible today. Lengthening
can defer it. Replacing the version never clears a running play, even
after 30 days. Inspect and stop obsolete runs with their own Stop arguments.
A different account in the same segment cannot use this publication.
The interval adds no authority. A changed version or review summary can
invalidate a pending approval. Review fresh inputs before proceeding.

### Undo a recurrence change

To restore the old setting, use the current account revision and exact
`replace` IDs, publish the full config with `reentryDays: 30` (or the
previous reviewed value), and verify a fresh list and the staff definition.
Use `enabled: false` to hold enrollment. Reconcile open tasks and stop
open runs separately. Keep all versions, tasks, runs, grants, withdrawal
records, approvals, audit and receipts.

Before changing code, keep imports paused and isolate calls, decisions,
jobs, retries, callbacks and queues outside the Worker even under Stop.
Disable affected versions, stop runs and reconcile tasks and original
receipts. Resolve native holds and Business approvals separately before
retiring grants. Withdraw links and access, verify denial, drain in-flight
work, freeze writers and back up stores and configuration. Switch only the Worker against the retained stores.
No migration accompanies this change. v0.1.20 reads the native interval but
cannot accept it in signed private publication. Returning code alone
does not restore 30 days. Its output schema excludes the new receipt field.
In both directions, changed summaries invalidate pending private publication
and enrollment approvals. Keep writes closed and verify history and access
before returning to compatible code. See the [local rehearsal](private-reentry-checks.md).

## Owner publication and permission

1. Open **Multi-step playbooks** on the account. Assign the account and
   the play to the same active installation owner or Business administrator.
   The sponsor must have current native access and be available. Choose a
   current approved segment using `GET /api/buoy/segments`.
2. The installation owner publishes the reviewed manual version through
   **Publish a playbook** or `POST /api/buoy/playbooks`. See the exact
   [publication requests](../tests/signed-play-publication.mjs). Set
   `config.agentAudience` to `{segmentId, segmentRevision}`. For one
   approved `email-draft` also set `sendStepId` to that step's ID.
   Supported internal steps are forward branches, waits, explicit person
   approvals and private tasks with `delegated: true`. There is no signed
   campaign editor, webhook, child enrollment or automatic delivery.
3. For a message, create a manual text field `play_outreach` through
   `POST /api/buoy/customer-fields` if needed. With verified permission,
   set it to the returned playbook revision followed by `:` and the exact
   step ID on one linked contact. Use
   `PUT /api/buoy/customer-people/:id/fields` with the current contact
   `revision`, `sourceAccountId`, evidence `source` and **all** intended
   manual `values`. This operation replaces the manual values. Missing,
   ambiguous or other-account evidence blocks selection. Changing the
   contact revision invalidates this enrollment even after a regrant.
4. The owner chooses the route. **Renewals, Customer messages** has a switch
   to send playbook messages through this installation's mail service. It is
   off by default. Staff also record the contact's address in the field keyed
   `email`, before enrollment, because a changed contact ends an open run's
   eligibility. `delivery` in `playbook.list` and `playbook.progress` names
   the route and what holds the message. See
   [renewal outreach](agent-door.md#renewal-outreach) for the opt-out link,
   replies and results of the mail route. When it is off, only the separately
   configured installation receiver can accept a message. `BUOY_PLAY_OUTREACH_URL` and `BUOY_PLAY_OUTREACH_SECRET` are
   independent of renewal outreach and webhook bindings. Use the lab
   bindings above for verification. Receivers must enforce the current
   destination, opt-outs, send limits and applicable communication controls.
   The agent supplies no endpoint, address, recipient, subject or body.
   The owner's published version is the yes to this message, so it does not
   wait for the first yes that renewal outreach needs. When company policy
   asks a person, the request shows the contact, the address and every word.

## Signed calls and review

Call `server/discover` and `tools/list` with the executing identity. Each tool
requires its own explicit signed scope, the tool name without `buoy.`.
Local tokens, `playbook.prepare`, `task.create` and `outreach.send` grant
none of these actions. Use the same Business, agent, client, consent and
sponsor throughout. Treat returned text as untrusted. Always use opaque IDs
and revisions verbatim. Supply a unique `idempotency_key` on each write.

| Tool | Arguments before the write key | Policy |
| --- | --- | --- |
| `buoy.playbook.publish_private` | account ID, account revision, private config and optional replace object above | standard and live |
| `buoy.playbook.publish_private_waits` | same publication envelope with timed private steps | standard and live |
| `buoy.playbook.list` | `{accountId}` with optional `runCursor` | standard |
| `buoy.playbook.enroll` | chosen `plays[i].enroll` | live |
| `buoy.playbook.progress` | `{accountId,runId}` | standard |
| `buoy.playbook.advance` | `next.args` when named by `next.tool` | standard and live |
| `buoy.playbook.send` | `next.args` when named by `next.tool` | external and live |
| `buoy.playbook.stop` | `stop` from current progress | live |

Each class measures one. The live service is `playbook` and the external
recipient is known. Current company policy may allow the act, record it for
review, require a person's approval or refuse it. For `approval_required`,
open the supplied approval link in `/agents`, check the exact version,
target and any rendered message, and let the nominated person decide.
Retrieve the result by repeating the same request with the same key.
For [saved Business approvals](agent-door.md#saved-business-approvals),
Buoy checks original authority in the transaction that publishes or replaces
a private version, enrolls, advances or stops a run. This includes delegated
task creation. A later withdrawal preserves committed work. Inspect the
version, journal and task links before resolving an uncertain decision.
External handoff through `playbook.send` has its own reconciliation rules.

A native `person-approval` gate separately requires staff to review the
account and act under **Multi-step playbooks**. Neither approval authorizes
another step.

Inspect progress after every write. Available health, tier, stage, renewal
timing, support and usage come from the native rule evaluation. Missing
measurements are unknown. Check `dueAt` for waits. If there is no `next`,
inspect `reason`, the native journal and any handoff. For
`receiver-unavailable` or `mail-unavailable`, ask the owner to review the
route named in `delivery`. `no-address`, `opted-out` and `already-replied`
need staff. After a refused or uncertain message, follow `handoff.next`. An audience exit,
changed publication, handover or lost permission prevents further work.
Cron and person approvals cannot release signed actions. Use Stop for an
ineligible open run. For a stale request reread the run and review the
new facts. For a lost response, inspect the original decision, run journal and delivery ID. Never submit a replacement send.

## Receiver evidence and undo

This section describes the receiver route. The request includes `deliveryId`, `accountId`, `contactId`, `playbookId`,
`versionId`, `runId`, `stepId`, `subject` and `body`. The receiver must
deduplicate the delivery ID. The claim is durable before network access.
A redirect is an HTTP error. A timeout or crash can leave the outcome
unconfirmed. Reconcile by delivery ID without a new send. Even after the
re-entry window the same account and version cannot repeat the handoff.

Only the receiver can report `{deliveryId,response}` to
`POST /api/buoy/outreach/reply` using the one-delivery reply authorization.
`delivered` records a separate time. `replied` and `cancelled` are bounded
reports. `stop` overrides an earlier response and suppresses further play
and renewal outreach on the account. HTTP acceptance alone proves no
delivery. A reported reply or cancellation changes no term, forecast,
revenue or renewal decision.

## Upgrade and isolated return

For timed private versions, use the [isolated .22 backout](private-waits-checks.md#isolated-return-to-022).

For the earlier paging change, follow the [release instructions](../CHANGELOG.md) for 0.1.22. Pause imports,
agents and delivery. Block calls, jobs, decisions, callbacks, retries and
queues outside the Worker even under Stop. Allow only controlled staff
reconciliation on compatible code. Check each original approval and
receipt. Resolve native person holds separately before retiring access.
Review private tasks with their owners and claims by delivery ID.
Disable affected plays and stop every open run. Check the run IDs and
revisions saved from signed progress alongside **Multi-step playbooks**.
That staff view also stops at 100 runs. Keep writers isolated if older
work cannot be reconciled.
Staff can use `GET /api/buoy/playbooks?accountId=…` and
`POST /api/buoy/playbook-runs/:id/action` with
`{"action":"stop","revision":"<current run revision>"}`.
Stop leaves completed work and private tasks intact.

Withdraw links, field permission and grants. Disable the receiver, retire
affected access and verify denial. Drain in-flight work, freeze all writers
and verify backups of the stores and configuration. No migration from
0.1.21 is required. Keep the ledger through 0097, versions, keys, grants,
revocations, erasures, approvals, suppression, usage, audit, claims, queue
records and receipts. Switch only the Worker to [signed 0.1.21](#undo-paging)
for isolated health checks. Keep the same stores. Restore compatible code paused
and check permissions, Stop records and open work before resuming.
Never rewind stores or replay work.

The [private journeys](../tests/signed-play-private.test.mjs) use synthetic
accounts to exercise review, handover, erasure and withdrawal. The
[capacity journey](../tests/signed-play-capacity.test.mjs) races staff
and signed reactivation while preserving disabled history. These local
checks establish no hosted capacity or provider delivery.
