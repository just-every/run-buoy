# Native agent door

Buoy mounts one MCP endpoint at `/mcp` for a customer success operator. Its
current surface is six tools over five native agent operations: account reads,
inert playbook and renewal proposals, matched-experiment preparation and retained
experiment reports. The sixth tool reads preparation state and linked participation cohorts.
These tools do not cover the full customer-success registry in CONTRACT.md.

The shared agent-door and Business settings source comes from Base
`125433419f539aba1f49128403c7529ee4e62c25`, the revision behind
`@runeditrun/rer` 0.2.190. The copy record lists the retained Buoy adaptations.
Buoy applies `0089_agent_door_replay_custody.sql` and `0090_business_retired.sql`
through its ordinary D1 migration lifecycle.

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

## Tools and native actions

All six tools compute `standard`. Renewal-list facts count the visible native
accounts; the other tools measure one internal operation. Account and commercial evidence in this subset is not
classified as regulated identity or bank data. Agent arguments claiming a class
or confirmation cannot change classification.

| Tool | Grant scope | Native action | Clause metadata |
| --- | --- | --- | --- |
| `buoy.renewals.list` | `renewals.list` | Read renewal and billing evidence, count confirmed term outcomes or total renewal cash | AGENT-003, RENEW-001, SURFACE-001, SURFACE-007 |
| `buoy.playbook.prepare` | `playbook.prepare` | Prepare an inert at-risk account proposal | PLAY-001, AGENT-001, SURFACE-002 |
| `buoy.renewal.prepare` | `renewal.prepare` | Prepare an inert renewal-outcome proposal | RENEW-001, AGENT-003, SURFACE-003 |
| `buoy.experiment.prepare` | `experiment.prepare` | Prepare exact matched cohorts for an optional additional check-in | AGENT-002, SURFACE-001, SURFACE-002 |
| `buoy.experiment.report` | `experiment.report` | Read the retained native experiment report | AGENT-002, SURFACE-001 |
| `buoy.workspace.snapshot` | `workspace.snapshot` | Read preparation state or count linked participation and returns | AUDIT-001, GOVERN-001, SURFACE-001 |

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
{"cohort":{"metric":"renewals","from":"2026-01-01","to":"2026-01-10"}}
{"cohort":{"metric":"churn","from":"2026-01-01","to":"2026-01-10"}}
```

- **Renewals** counts each person-confirmed account, start and end combination
  once by due date. Only evidenced, approved renewals count, including expansion
  and contraction. The denominator includes all due terms. Open forecasts,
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

### Renewal cash

Call `buoy.renewals.list` with scope `renewals.list`, an unrestricted owner or
admin sponsor and both `account` and `billing` access. Use UTC dates with an
inclusive start and exclusive end.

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

The read matches Stripe subscription-cycle invoices to successful payment
intents and uses the invoice paid time. Successful refunds use their creation
time and must link to a verified payment. Repeated observations of the same
provider record count once within its reviewed binding. No FX is applied.

Check `coverage` first. `no_source` means no reviewed Stripe observations and
`read_failure` means evidence could not be read. Both return an empty list.
Observed totals are `partial`. Zero means no verified movement in that
currency in the window. `missingAccounts` counts accounts without observations
and `reducedAccounts` counts stale or impaired sources. `unverified` counts
excluded invoices and successful refunds across retained evidence, including
older reads without settlement or attribution details. A later sync can
supply missing facts.

### Renewal evidence resources

Follow the MCP resource links in `buoy.renewals.list` using `resources/read`.
`buoy://renewals/{id}` carries the renewal revision, expected ARR in native
currency, and the exact confirmed contract version or linked Stripe observation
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

Clause metadata identifies the native slice a tool uses. It does not establish
completion of an umbrella clause. Preparation creates no approved task,
confirmed renewal, intervention enrollment or measured customer outcome. These
tools read retained evidence and write local drafts; they expose no billing,
model, customer-message or connector execution. Existing internal notification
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
`/api/buoy/commands` operations. A new installation has no answered company
policy, so tools are unavailable until the owner supplies a complete policy at
`/agents` or Business adopts one through `/api/rer/agent-policy`. A local grant
cannot widen that policy, and company permission cannot widen native authority.
The owner can Pause through `/agents`; the existing native Pause control also
stops agent dispatch and guarded preparation commits.

Under an all-autonomous policy, the permitted operation runs. Under a held
policy with standard set to review, these same inert operations run and enter
the review feed. That review is separate from native proposal approval. Owners,
admins and explicitly authorized staff still use their native approval doors;
these six tools grant no person approval, account edit, commercial change,
erasure or credential-management operation. No tool supplies native undo.

## Revisions, replay and accounting

Buoy revisions remain opaque strings. The two account preparation tools accept
the exact string as `expected_revision`; a mismatch refuses execution. Every
mutating MCP call requires `idempotency_key`. Replay returns the saved result
instead of creating another draft, while changing a request under the same key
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
Their source presence alone is not a passing conformance receipt; the measured
CORE receipt below covers this declared subset. Canonical
BASE-AGENT-001 through BASE-AGENT-013 requirements remain in CONTRACT.md; omitted
capability families retain explicit partial gaps rather than disappearing.

SURFACE-001 through SURFACE-009 remain partial. Full Core-job adapters, resource
templates, outside/commercial/access/provider classifications, change streams,
specialist handoffs and the joined CRM/billing/support/usage recovery week still
require implementation and their own proof. Native source copies and a small
tool registry do not establish those outcomes.

## Measured CORE conformance

Runtime copies are pinned to Base `2135c394939f4a737adabdc8003b0e667b31ac5a`.

On 29 October 2026, `BUOY_VERIFY_SUITE=agent-door pnpm exec rer verify --json`
with the installed rer 0.2.91 passed 588/588 BASE-AGENT points, including
Buoy’s native specialist journey. Build, run-site build, typecheck and the
existing native governance journey passed. The fixture proves real native
preparation, matching, dual attribution, changed-argument replay refusal and
stale opaque-revision refusal. This is evidence for the declared CORE slice,
not a completion claim for the full customer-success contract.

Retained door arguments, outcomes, approvals and audit are not yet mapped into
Buoy’s account/contact custody and erasure boundaries. No agent erasure or
privacy tool is enabled by this adoption; broader custody proof remains owed.
Installation-bound door policy, grants, saved calls and approvals are excluded
from portable transfers, while audit evidence remains retained.

The preparation-state witness has its own `workspace.snapshot` Business scope.
Existing local credentials retain their original five command grants and cannot
use that witness. Assigned native profiles receive no proposal or experiment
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
