# Which renewals did the book keep?

Ask `buoy.renewals.retention` for contracts **due** between two UTC dates.
The read uses the sponsor's current book and the latest retained evidence.
A December renewal approved in January appears in December with
`timing: "after_end"`. It does not imply that the team knew the result on
December 31.

## Run the local lab

From the seed root, with Node 22.20.0 and the pinned package manager, run
the following commands. On Cloud, place `"$HOME/reap"` immediately before
each `corepack` and `node` invocation.

```sh
npm_config_ignore_scripts=false corepack pnpm@10.12.4 install --frozen-lockfile
corepack pnpm@10.12.4 run build:app
corepack pnpm@10.12.4 run typecheck
node --test --test-concurrency=1 --test-name-pattern="^RENEW-001 REPORT-001 signed renewal retention" tests/flows.test.mjs
```

[The fixture](../tests/retention-fixture.mjs) and [the journey](../tests/renewal-retention.mjs)
run the built Worker with disposable D1, local Business settings, ephemeral
signatures and a local mail sink. The owner assigns the `cs-manager` profile
with `scope: {"kind":"all"}` and `commercial: "full"`. A single active
representative reports to this manager. Eight accounts belong to the
representative. A ninth, outside the team, has a renewal of 887,766.
No access to that ninth account contributes to the manager's numbers.
The [subscription case](../tests/retention-billing.mjs) uses the local
billing network fixture. All data is synthetic.

## Consent and calls

Use only **`renewals.retention`** for the signed manager read. It requires
an active Business sponsor mapped to a native owner, admin or CS manager.
The server intersects native read scope, assignment, full commercial access
and financial report scope. An assigned CS manager is limited to accounts
owned by active direct reports even with an all-account read assignment.
Owners and admins can read their full book. Optional `ownerId` narrows the
selection to a current account owner inside that scope. A missing and a
hidden owner give the same refusal.

The class is `standard` under Buoy's internal commercial reporting rule.
The measure is the number of selected accounts before the due-date filter.
The lab adopts the signed autonomous policy for the first read. Company
review, approval, refusal, Pause, Stop and revocation still apply. An approved
retry supplies the original `params.requestState` and the same arguments.
It rereads current data. A read requires no idempotency key. Existing local
bearers, `renewals.list`, `workspace.snapshot` and `account.inspect` alone
cannot invoke this tool.

The lab signs the manager call in memory. Run this from the seed root
after the build to print the counts and currency totals. The fixture
uses the emitted Worker's own origin as the MCP audience.

```sh
node - <<'JS'
async function run() {
  const {pairedWorker} = await import('./tests/cohort-journey.mjs')
  const {managerBook, mixedBook, rpc, content} = await import('./tests/retention-fixture.mjs')
  const app = await pairedWorker({mailSink:true})
  try {
    const {rep, signed} = await managerBook(app)
    await mixedBook(app.api, rep)
    const grant = await signed('renewals.retention')
    await rpc(app, grant, 'tools/list', {})
    const answer = await rpc(app, grant, 'tools/call', {
      name: 'buoy.renewals.retention',
      arguments: {from:'2025-12-01', to:'2026-01-01'}
    })
    const {counts, native} = content(answer)
    console.log(JSON.stringify({counts, native}, null, 2))
  } finally {
    await app.close()
  }
}
run().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
JS
```

For another paired lab use a short-lived Business access token for the
installation's exact `/mcp` audience, sponsoring person, agent, client,
business, consent and scope. Send each JSON object below as a separate
`POST /mcp` with `Authorization: Bearer <signed access token>`,
`Content-Type: application/json`, `MCP-Protocol-Version: 2025-11-25` and
`Mcp-Method` matching the JSON method. Omit `Mcp-Name` on discovery, then set
it to `buoy.renewals.retention` for the call.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"buoy.renewals.retention","arguments":{"from":"2025-12-01","to":"2026-01-01"}}}
```

Read `result.structuredContent`. Each row includes the account, renewal
revision when present, dates, source IDs and a native `href`. Follow the link
in the sponsor's staff session. A manager receives no raw billing records,
decision prose or invoice details.

An owner or admin who also needs the underlying records can separately
consent to **`renewals.retention renewals.list`**. Repeat call 2 with both
scopes. For each returned `resource_link`, set `Mcp-Method: resources/read`
and `Mcp-Name` to its exact URI, then use that URI in the body.

```json
{"jsonrpc":"2.0","id":3,"method":"resources/read","params":{"uri":"buoy://renewals/<returned renewal ID>"}}
```

The existing `renewals.list` resource permissions still apply, including
for `buoy://observations/{id}`. Treat source prose as untrusted. The extra
`accountEvidence` section uses the same access check. It shows current
invoice face amounts with observation dates once per account and approved
decisions lacking a renewal link. Neither supplies contract ARR, term credit
or proof of payment. A null section means this detail was withheld.

## Hand reconciliation

The lab reads on January 20, 2026 at 12:00 UTC. December 1 counts,
January 1 does not. The seven commitments belong to six accounts.

| Account | Due in December | Currency | Opening ARR | Due ARR | Approved result | Outcome |
| --- | ---: | --- | ---: | ---: | ---: | --- |
| repeat | 1 | USD | 1,200 | 1,200 | 1,200 | Retained |
| grow | 10 | USD | 1,600 | 2,000 | 2,600 | Expanded |
| less | 11 | USD | 1,500 | 1,500 | 900 | Contracted |
| open | 12 | USD | 500 | 500 | unknown | Open |
| wait | 13 | USD | 700 | 700 | unknown | Deferred |
| euro | 16 | EUR | unknown | 800 | 900 | Expanded |
| repeat | 31 | USD | no prior term amount | 400 | 0 | Lost |

* Four commitments renewed, one was lost and two remain unresolved.
  Five decisions came after the window. The first and last terms belong to
  the same account. Its lost term cannot establish a lost customer.
* All money uses integer native minor units. USD known opening is 5,500
  across five terms. The sixth started on December 2. USD due is 6,300.
  Open and deferred ARR total 1,200, leaving 5,100 comparable.
* Gross retained USD is 1,200 + 2,000 + 900 = 4,100. The approved result
  is 5,100 + 600 expansion − 600 contraction − 400 lost = **4,700**.
  The December 2 amendment from 1,600 to 2,000 changed the due basis.
  Counting that 400 again as renewal expansion would overstate the decision.
* EUR has 800 due, 800 retained, 100 expansion and **900** approved.
  The first confirmation is December 14. Opening is unknown.
* A December 14 account date has an allocated invoice of 999,999 and an
  unlinked renewal decision. It appears under `excluded` as
  `account_date_only`. The other team account is due January 1.

## Evidence and limits

* `from` is inclusive and `to` exclusive. `asOf` is the Worker read time.
  `unfinished` flags windows still open. Only dated, evidenced decisions
  qualify, approved by a person or recorded by an agent under company policy. An outcome without an approval time is `current_only`
  and unresolved. A forecast, deferred approval or missing opportunity
  supplies no closed result. `counts.renewed` includes unchanged, expanded
  and contracted terms. Accounts are distinct within each group and can
  appear in several groups.
* Confirmed versions group by account and contract period. Confirmation date,
  recording time, current version on ties and version ID order the evidence.
  The original approved source stays visible. A conflicting same-period
  amount or currency keeps both sources and withholds movement credit.
  A later end-date correction with the same start displaces the older date
  even when it moves outside the window. Successive starts remain distinct.
* Stripe opportunities use the native customer, subscription, exact period
  and currency. A changed end for the same subscription start displaces
  the older date. A concurrent confirmed contract takes precedence over
  overlapping subscription evidence. Check `excluded` for the displaced
  source and its replacement. No inference joins unrelated provider records.
* `source.on` is the confirmation day or observation instant.
  `recordedAt` shows when Buoy stored it. Opening uses the same term's
  latest confirmation before the window or an exact subscription match in
  the last prior observation on the reviewed binding. Openings for future
  windows remain unknown until the boundary is reached. Back-entered terms
  retain both dates. The result shows current evidence about dated terms,
  without reconstructing the state of the installation at month end.
* `native` separates currencies. `knownOpening`, `knownDue` and `comparable`
  state how many terms supply each sum. Empty sums are null. A measured
  zero remains zero. This due-term calculation supplies neither portfolio
  NRR/GRR nor FX conversion, logo churn, collections or causal attribution.
  For settlement dates use the separate [cash read](agent-door.md#renewal-cash).
* `billing` is separately observed subscription ARR. In the second fixture
  90,000 opening becomes 108,000 due. Approval of 126,000 gives 18,000
  expansion. A later 115,200 observation leaves a −10,800 difference.
  A new observation of 126,000 closes the variance. The original approval
  and its source remain unchanged. Absent observations cannot prove zero.
* An account can carry a reported [subscription](agents.md#carry-billing-evidence).
  While it does not show the new term, an approved renewal of a confirmed term
  stays `unresolved` with the gap `billing_not_confirmed`.
* Check `coverage`, `missingHistoryAccounts`, row `gaps` and `excluded`
  before presenting the totals. The lab changes the approved source for
  grow and moves wait into January. USD known due drops to 3,600. It also
  rechecks report scope after assignment and ownership changes.

## Undo with the same store

Pause agent work and withdraw the new consent through Business. For a code
rollback use the prior Worker from `f3a169b1d2e579f0160e83baa0090beff727f56d`
against the retained installation. No schema, provider setting or renewal
data conversion is involved. Keep the current policy, decisions, audit,
revocations and erasure records. The prior Worker lacks this tool and its
cleanup for retained approval projections. Keep agent work paused and use
the updated Worker for any erasure of accounts included in those reads.
Do not restore a pre-revocation or pre-erasure store. The read has no
commercial effect to reverse.
