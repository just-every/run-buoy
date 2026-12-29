# Forecast renewal ARR through a signed manager

Use `buoy.renewals.forecast` with just the signed Business scope
`renewals.forecast`. A native owner, administrator or assigned CS manager with
full commercial access can sponsor the call. The same current account scope
as the staff forecast applies to both sides, including team or segment
restrictions. Reassigning a renewal alone cannot grant account access.
Local tokens, listing, retention reporting and pipeline consent grant no
forecast access.

## Call the tool

In a paired lab, use the installation's exact `/mcp` audience and a short-lived
signed grant. Send each object separately to `POST /mcp` with the bearer
in Authorization, `Content-Type: application/json`,
`MCP-Protocol-Version: 2025-11-25` and `Mcp-Method` equal to the JSON method.
For calls also send `Mcp-Name: buoy.renewals.forecast`.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"buoy.renewals.forecast","arguments":{"period":"month","start":"2026-01-01"}}}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"buoy.renewals.forecast","arguments":{"period":"quarter","start":"2026-01-01"}}}
```

Use the first day of a UTC calendar month or quarter. Both endpoints are
inclusive. The Worker sets `window.on` and the period closes the following
UTC day. Compare `result.structuredContent` with the same sponsor's
`GET /api/buoy/renewals/forecast?period=month&start=2026-01-01` or
`GET /api/buoy/renewals/forecast?period=quarter&start=2026-01-01`.
The tool accepts no account selector, evaluation date or snapshot ID.
It returns no customer rows, notes, staff names, source IDs or resource
links, even with extra grants. The door keeps its normal audit attribution
and approval receipts.

## Read the totals

`summary.currencies` has one entry for each currency the customers pay in, in
its own minor units. It needs no exchange rate, so a company that keeps none
reads its forecast there. The entries are never added up. An offer the owner saved
changes no amount until its answer is recorded, so a sum at the new prices differs. Fields named `Usd` are
USD cents, converted per renewal with its renewal-date rate
and native half-up rounding, and null while a rate is missing. Counts are renewals. The report covers
generated opportunities and makes no inference about cash or collections.

| Field | Interpretation |
| --- | --- |
| `summary.currencies` | For each `currency`: `count`, `expectedMinor`, `worstMinor`, `atRiskMinor`, `actualCount`, `actualMinor`, `signedTermCount`, `signedTermMinor`, `inQuestionCount`, `inQuestionMinor`, `notOfferedMinor` and `endedMinor`, by the same rules as the USD figures below |
| `summary.currencies[].confirmed` | Comparable recorded contracts, their yearly rates before and after renewal, and the movements below |
| `summary.expectedUsdMinor` | Open expected ARR plus known closed actuals, without probability weighting. Every ARR here is a yearly rate: USD 420.00 a month signed for three months counts 504000 |
| `summary.signedTermUsdMinor`, `summary.signedTermCount` | What the signed terms are worth in all, 126000 in that example, and how many renewals it covers. Compare the count with `summary.count` |
| `summary.notJudgedCount` | Open renewals nobody has forecast. They count in expected ARR and neither as commit nor at risk |
| `summary.notOfferedCount`, `summary.notOfferedUsdMinor` | Unanswered renewals the owner decided not to offer another term, and their ARR. They bring zero to expected, worst and at-risk ARR |
| `summary.endedCount`, `summary.endedUsdMinor` | Unanswered renewals whose recorded terms already ended, and their ARR. They bring zero to the same figures until an outcome is recorded |
| `summary.inQuestionCount`, `summary.inQuestionUsdMinor` | Subscriptions that may be the same agreement as a recorded contract, and their ARR. They are in no other figure until somebody [answers](renewals.md#one-agreement-counted-once) |
| `summary.worstUsdMinor` | Downside using commits plus known closed actuals |
| `summary.atRiskUsdMinor` | Open at-risk ARR, already included in expected ARR |
| `summary.actualCount`, `summary.actualUsdMinor` | Count with a USD actual and the total only when all have one |
| `retained` | For a closed window, the latest weekly evaluation on or before its end, with its original forecast, count and gaps |
| `accuracy` | Signed actual minus retained forecast and absolute error, only for a complete matching closed book |

Renewals set aside this way stay in `summary.count` and in the signed term
figures. A renewal that is both counts once, as not offered. The end of a
Stripe billing period sets nothing aside, because the subscription can run on.

## Compare recorded contracts

In **Confirmed renewal changes**, or in each currency's `confirmed`, start
with `comparable` out of `contracts`. Use `resolvedDueArrMinor` before and
`resultArrMinor` after. Both cover the same `renewed` and `churned` terms.
An empty set has null amounts. A confirmed loss gives zero after.
`retainedArrMinor` adds the smaller amount in each pair. Add
`expansionArrMinor` to get the result. Starting from the before amount,
add expansion and subtract `contractionArrMinor` and `lostArrMinor` once.

`unresolvedSources` counts missing or conflicting original rates. The
effective paper for the same agreement, start and end must agree with
the source at approval in both currency and yearly rate. Changing only
the line frequency with the same annual total preserves the pair. A
different end date leaves a final decision on its original period.
See the [worked correction](renewal-comparison.md).

The full forecast includes generated opportunities and can include
subscription observations. This comparison covers recorded contracts
only. The [due-term report](renewal-retention.md) can include a term
without a generated renewal and can have a narrower account scope.
Check the dates and visible accounts before comparing the two. Portfolio
retention measures account balances at two boundaries.

## Read a week or a closed period

After a deferral, a correction supplies the open rate once in the corrected
due period. A rate change on unchanged dates works the same way. The
`deferred` gap stays visible and the actual stays unknown. A deferral
without a correction still has no expected amount. An offer alone changes
neither amount. For example, a USD 3,600 corrected annual rate and another
open USD 1,000 give USD 4,600 expected. Approving a linked USD 3,300 renewal
changes that total to USD 4,300. Only one of the two now has an actual. An
earlier weekly snapshot keeps its own dates, terms and rates.

One agreement is in every figure once, also when a contract and a subscription
both state it. `inQuestionCount` above zero means that the total can still
rise by `inQuestionUsdMinor`. `inQuestionMinor` names the same sum in the currency
the subscription bills, also without an exchange rate. This tool names no
customer: find the questions in the working list and answer them with
`buoy.renewal.agreement`, which needs the `account.contract` consent, or give
them to the owner.

Both count in two cases only: somebody answered that they are two agreements, or
their terms share no more than one day, as when a contract is over before the
subscription begins. A weekly snapshot taken before Buoy 0.1.35 keeps what it
counted then, so `retained` and `accuracy` for such a week can still hold one
amount twice.

A confirmed term with an outcome a person approved, or an agent recorded under
company policy, supplies its actual. While a subscription reported on the account
does not show the new term, the actual stays null with `missing_actual`. A Stripe
subscription needs a later billing observation. A missing value stays null,
including money on an empty book. A known churn result or a book with no commits can
genuinely contribute zero. `gaps` distinguishes `missing_fx`, `stale_billing`,
`billing_unavailable`, `missing_actual` and `deferred`. A later disconnection
does not erase an already observed actual. Check the gaps alongside it.

If account and named approvals disagree, or a same-period correction
disputes the original currency or yearly rate, the term
stays in `count` and drops out of `actualCount`. Look for `missing_actual`
and the explanation in `definition`. The full actual and accuracy stay null.
The staff view keeps the rate and approved result as history. For a week
that predates the check, Buoy considers only contract versions and account
answers recorded by capture time. Later corrections affect the live book.
The original snapshot remains unchanged.

`comparison` distinguishes `empty`, `open`, `no_snapshot`, `cohort_changed`,
`forecast_unavailable`, `incomplete_actuals` and `comparable`. Equal counts
alone cannot establish the same set of renewals. Subsequent rate changes
can affect current USD totals. The comparison describes retained evidence
and today's visible book. It cannot reconstruct what was known at close or
establish why results changed.

## Reproduce the local lab

From the checkout with the pinned tools and Cloud reaper, build and run
the focused journeys with synthetic records. Only the network edges use
fixtures. The Worker runs on disposable D1.

```sh
mkdir -p "$HOME/tmp"
export PATH="$HOME/.toolchain/node_modules/.bin:$PATH" COREPACK_HOME="$HOME/.corepack"
export TMPDIR="$HOME/tmp" npm_config_ignore_scripts=false
"$HOME/reap" corepack pnpm@10.12.4 install --frozen-lockfile
"$HOME/reap" corepack pnpm@10.12.4 run build:app
"$HOME/reap" corepack pnpm@10.12.4 run typecheck
"$HOME/reap" node --test --test-concurrency=1 --test-name-pattern='^RENEW-001 RENEW-004 signed forecast' tests/flows.test.mjs
```

To see just the manager results, run this after the build. The fixture
uses local sign-in and keeps the signed credential in memory. The owner
prepares the weekly evidence and separately approves the outcome.

```sh
"$HOME/reap" node - <<'JS'
async function lab() {
  const {pairedWorker} = await import('./tests/cohort-journey.mjs')
  const {managerBook, fixture} = await import('./tests/retention-fixture.mjs')
  const {compare, scope} = await import('./tests/forecast-lab.mjs')
  let time = Date.parse('2026-01-31T23:59:58Z')
  const app = await pairedWorker({clock: () => time, mailSink: true})
  try {
    const {rep, assign, signed, session} = await managerBook(app)
    await assign('cs-manager', 'full', {kind: 'team'})
    const {account, term, close} = fixture(app.api)
    await account('lab', '2026-01-31', rep)
    await term('lab', '2026-01-31', 73000)
    const grant = await signed(scope)
    const report = period => compare(app, grant, {period, start:'2026-01-01'}, session)
    console.log(await report('quarter'))
    await app.api('/renewals/forecast/snapshots', 'POST', {})
    time += 4000
    console.log(await report('month'))
    await close('lab', '2026-01-31', 'renewed-with-contraction', 51000)
    console.log(await report('month'))
  } finally {
    await app.close()
  }
}
lab().catch(() => { process.exitCode = 1 })
JS
```

The quarter starts with 73,000 expected. January closes with incomplete
actuals. Approval gives 51,000 actual, −22,000 signed error and 22,000
absolute error. The [pipeline journey](../tests/forecast-signed.mjs)
also uses separate signed listing and update grants on an assigned renewal.
The move from likely to at risk takes at-risk ARR from zero to 73,000 while
expected ARR stays 73,000. A separate February renewal contributes 27,000
to the quarter only.

## Company decisions and undo

The class is `standard`. Usage counts each visible renewal once across the
current and compared books. A hold spends no usage. Approval binds the window,
figures and visible revisions through an opaque target. After approval, repeat
the same arguments and copy the pending response’s `result.requestState`
into `params.requestState` alongside `params.arguments`. An unchanged retry consumes no second reservation.
Changed evidence while pending gives `approval_evidence_changed`. A changed
book or figures on an approved retry gives `native_conflict`. Start a new
request without `requestState` for a new decision. Pause, revocation and
Business Stop still apply.

The read creates no snapshot, override, proposal, update, contact or billing
action. For rollback, pause schedules, delivery and agents. Reconcile
outstanding holds and staff edits, withdraw forecast consent and freeze writes.
Use signed v0.1.17 at `ce3326cd0640827a260f948a26d78e0786c41258` for
maintenance only on the same stores. Keep the schema through 0095, snapshots,
rates, outcomes, approvals, policy, audit, usage, grants, receipts, revocations
and erasures. Never rewind the store or replay requests.

The prior Worker cannot clear saved forecast approvals on account erasure.
Restore compatible code before any erasure or resumption. Recheck current
authority and pending work. Erasure drops saved forecast projections because
aggregates carry no account index. It preserves decisions and receipts.
