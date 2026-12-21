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
sets the sponsor as run owner, manual entry and a 30-day re-entry interval.
Use 1–32 delegated tasks in order, each with a unique step ID and a due
offset of 0–365 installation calendar days. The whole version must qualify.
No message, wait, branch, approval step, webhook, child, field change or
automatic trigger can accompany these tasks. Private tasks generate no
notices or reminders.

Publication returns `playbookId`, `versionId` and `enabled`. It creates no
segment, enrollment or task. To replace your version, include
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
Stop action. To retry a lost response use the same key and arguments.
A replay returns the original receipt without restoring the version.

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
4. Only the separately configured installation receiver can accept a
   message. `BUOY_PLAY_OUTREACH_URL` and `BUOY_PLAY_OUTREACH_SECRET` are
   independent of renewal outreach and webhook bindings. Use the lab
   bindings above for verification. Receivers must enforce the current
   destination, opt-outs, send limits and applicable communication controls.
   The agent supplies no endpoint, address, recipient, subject or body.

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
| `buoy.playbook.list` | `{accountId}` | standard |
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
A native `person-approval` gate separately requires staff to review the
account and act under **Multi-step playbooks**. Neither approval authorizes
another step.

Inspect progress after every write. Available health, tier, stage, renewal
timing, support and usage come from the native rule evaluation. Missing
measurements are unknown. Check `dueAt` for waits. If there is no `next`,
inspect `reason`, the native journal and any handoff. For
`receiver-unavailable`, ask the owner to review the dedicated binding. An audience exit,
changed publication, handover or lost permission prevents further work.
Cron and person approvals cannot release signed actions. Use Stop for an
ineligible open run. For a stale request reread the run and review the
new facts. For a lost response, inspect the original decision, run journal and delivery ID. Never submit a replacement send.

## Receiver evidence and undo

The request includes `deliveryId`, `accountId`, `contactId`, `playbookId`,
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

To withdraw work, pause agents, revoke the signed consent and disable the
playbook. Open **Multi-step playbooks** and choose **Stop this run** on
each active run. Staff can also use `GET /api/buoy/playbooks?accountId=…`
and `POST /api/buoy/playbook-runs/:id/action` with
`{"action":"stop","revision":"<current run revision>"}`. Withdraw the
field permission and disable the dedicated receiver. Stop prevents future
steps. Review existing private tasks with staff and reconcile claimed
requests with the receiver. Retain D1, migration `0096`, history, receipts,
suppression, approvals and audit. Keep signed runs excluded from automation
in any forward fix. Do not roll the store back, erase evidence as an undo,
or rely on older code to honor the delegation boundary.


For the upgrade from v0.1.18 and for maintenance rollback, follow the
[release instructions](../CHANGELOG.md). Keep every writer paused on
v0.1.18. Its scheduler cannot recognize delegated runs and its renewal
outreach cannot see play opt-outs. Leave callbacks disabled and retain
the original receiver evidence for reconciliation on compatible code.

## Private publication verification and return

Checked on Mon Dec 21 04:41:36 UTC 2026 (`date -u`) against Buoy v0.1.19
at `18eaca7dfae00f14d9f6370f745fe8b4455a2ff1`. These are local Worker
checks using disposable accounts, the development Business signer and
network interception. They cover the private publication change only.
They establish no provider delivery, live trust, hosted capacity or
complete PLAY-001, PLAY-003 or AGENT-005 acceptance.

The following commands ran from the seed with the Linux child reaper at
`$HOME/reap`. The unchanged base was built first, before editing the seed.
The return test uses its emitted modules, migration directory and the
same pinned dependencies.

```sh
export PATH="$HOME/.toolchain/node_modules/.bin:$PATH" COREPACK_HOME="$HOME/.corepack"
export npm_config_ignore_scripts=false WRANGLER_SEND_METRICS=false TMPDIR="$HOME/tmp"
mkdir -p "$HOME/tmp" "$HOME/buoy-base"
"$HOME/reap" corepack pnpm@10.12.4 install --frozen-lockfile
"$HOME/reap" corepack pnpm@10.12.4 run build:app
cp -R dist "$HOME/buoy-base/"
ln -s "$PWD/node_modules" "$HOME/buoy-base/node_modules"
git archive 18eaca7dfae00f14d9f6370f745fe8b4455a2ff1 migrations/core | tar -xf - -C "$HOME/buoy-base"
```

On the changed tree, with new files staged before locking, each command
below exited zero. Node was 22.20.0. The signed test selection passed 17
cases, then the private file passed all six after adding the two-account
case. The filtered flow run passed 11 cases. No test was skipped.

```sh
"$HOME/reap" corepack pnpm@10.12.4 run build:app
"$HOME/reap" corepack pnpm@10.12.4 run typecheck
"$HOME/reap" node --test --test-concurrency=1 tests/signed-play*.test.mjs
"$HOME/reap" node --test --test-concurrency=1 tests/signed-play-private.test.mjs
"$HOME/reap" node --test --test-concurrency=1 --test-name-pattern='^(PLAY-00[13]|AGENT-001 private follow-up|AGENT-002 signed private check-ins|AGENT-002 approved matched)' tests/flows.test.mjs
"$HOME/reap" node tests/private-play-return.mjs "$HOME/buoy-base"
"$HOME/reap" corepack pnpm@10.12.4 run delivery:spec
"$HOME/reap" corepack pnpm@10.12.4 run check:deployment-spec
node scripts/verify-test-budget.mjs
node src/base/contract-docs.mjs write
node src/base/contract-docs.mjs check
node scripts/edition-authoring/cli.mjs changes
node scripts/edition-authoring/cli.mjs lock
node scripts/edition-authoring/cli.mjs check
git diff --check
git diff --cached --check
```

- The declared signed journey checks the actual tool, scopes, policy
  classes, owner, exact manual version and absence of automatic runs.
  Private requests verify blocked, reviewed, approved and autonomous
  publication. Mixed steps, owner overrides and other grants fail.
  Handover, demotion, segment withdrawal, erasure, Pause and Business
  Stop prevent further effects. Retrying task creation preserves one
  private task and produces no notification or commercial change.
- The capacity test retains 55 disabled staff definitions and a disabled
  signed definition, races three writes at 49 enabled, then races signed
  and staff reactivation. It checks one winner, 50 enabled, 111 versions,
  111 publish audits and the old run's pinned task.
- The return test starts with a completed v0.1.19 run. It applies
  migration `0097`, publishes, enrolls, advances once and restarts.
  It replays the receipts, stops the run, disables the book and pauses
  agents before opening the same D1 store on v0.1.19. Coming forward
  again preserves both tasks, both private versions, the stopped revision
  and audit. Even after resuming, the outstanding step is refused.

For maintenance, stop writers, revoke the delegation, stop private runs
and publish disabled versions before returning to v0.1.19. Retain D1
including `0097`, receipts, decisions and task history. Keep writers and
agents paused on that build. It cannot enforce the new private publication
rules or count active capacity correctly. Resume on compatible code only
after checking the stored versions, Stop records and current grants.
Review already created tasks with staff. Stop does not reverse completed
work. Archive import was outside this retained-store exercise.
