# Which renewals did the book keep?

Start with **what came due**, then ask how much of that yearly rate carried
forward and how much was extra. `buoy.renewals.retention` reads the current
book and the evidence available now. A December term approved in January
counts in December. The team may have had no answer on December 31.

## Read the figures

1. Choose UTC dates. Include `from` and stop **before** `to`. Match each
   `dueOn` to the account, contract start, source and renewal ID. Two terms
   for one account count twice under `commitments` and once under `accounts`.
   A date on the account alone is insufficient.
2. Check `timing` and `bucket` together. `decidedByEnd` and `decidedLater`
   count resolved terms only, including losses. A decision to wait can have
   a date and still be unresolved. `after_end` includes approvals on `to`.
3. Read one `native` currency at a time. Annual recurring revenue (ARR) is
   a yearly rate in minor units, even for a short term. Compare `knownDue`
   with the number due, then check how many have a reliable pair of amounts
   (`comparable`). `unresolvedArrMinor` sums only **known** amounts still open.
   A missing sum is `null`. A measured loss can have a result of zero.
4. For each comparable pair, carry forward the smaller of the two amounts.
   Their sum is `retainedArrMinor`. Only the excess over due is expansion.
   Add expansion to the amount carried forward to get `resultArrMinor`.
   Equivalently start with `resolvedDueArrMinor`, add expansion and subtract
   contraction and loss once. `counts.retained` counts unchanged terms only.
   `counts.renewed` also counts expansions and contractions.

Opening ARR describes the same terms before the window, where known. An
amendment can change the amount due before a renewal. Subtracting the
opening sum from the result mixes that change with the renewal and may
even compare different sets of terms. These figures describe renewals due.
For retention across the whole starting portfolio, see [Revenue](revenue-reporting.md).

## Try two quarters without setting up Buoy

From the checkout root with Node 22.20.0, install the pinned dependencies
once if needed. Run the [invented book](../tests/retention-book.mjs) and
its [checks](../tests/retention-read.test.mjs). These call `dueBook`, `counts`
and `nativeTotals` in memory. No build, account, Worker or database is needed.

```sh
npm_config_ignore_scripts=false corepack pnpm@10.12.4 install --frozen-lockfile
node tests/retention-book.mjs
node --test --test-concurrency=1 tests/retention-read.test.mjs
```

The `first` read is on April 3, 2026. The July 3 visit shows `again` (the same
January–March window) and `following` (April–June). All figures are in
**native minor units**. For example, USD 96,000 here means $960 a year.

| Paper | First visit | What to count on return |
| --- | --- | --- |
| Reed R1 | March 1, USD 40,000 reduced to 30,000 | Same term, 30,000 kept and 10,000 contracted |
| Clay C1 | March 31, USD 96,000 approved at 120,000 on April 1 | Still March, 96,000 kept and 24,000 expansion. The corrected April 30 date C2 is excluded |
| Mint M1 | February 28, EUR 60,000 deferred | Its correction M2 is due April 1 at EUR 54,000, still unresolved. Find M1 under the earlier window's exclusions |
| Clay C3 | No such paper yet | A separate May–June term due June 30 at USD 120,000. It has no renewal result of its own |

Both visits give **USD 126,000 carried forward** (30,000 + 96,000) and
**USD 150,000 resulting ARR** (126,000 + 24,000) for January–March. One
answer arrived later. The number due falls from three to two because Mint
moved. April–June has two commitments and no comparable pair in either
currency. Clay's second 120,000 is due on a new term. Counting it as
another win would double count the approval.

For another invented case, change the dates and figures in this small
example. Supply papers in descending confirmation order, including earlier
versions. The last date in `read` is the day of the visit. A paper takes
an ID, start, end and yearly rate in USD minor units. You can add the
confirmation day and options such as `{currency:'EUR', corrects:'2025-01-01'}`
when a correction names an earlier start. Group each account's papers in
one `entry`. Give `opportunity` the exact paper behind the answer. Omit
the answer for an open opportunity. Use one renewal record per start and
end pair. Repeated confirmations belong in the list of papers.

```sh
node --input-type=module <<'JS'
import {entry, opportunity, paper, read} from './tests/retention-book.mjs'
const term = paper('A1', '2025-06-01', '2026-05-31', 45000)
const answer = opportunity(term, 'renewed-with-expansion', 52000, '2026-06-02')
const book = [entry('Aster', [term], [answer])]
console.dir(read(book, '2026-05-01', '2026-06-01', '2026-06-10'), {depth:null})
JS
```

Expect one May term, one later answer, 45,000 USD minor units retained
and 7,000 expansion. The examples use separate sets of records for each
visit. Changing the read date alone cannot recreate an earlier book.
For example, Mint first has just M1 and its `deferred` record. The later
example includes both papers and both records, with `opportunity(revised)`
representing the open M2. The [two sets of inputs](../tests/retention-book.mjs)
are in `quarters()`.

## Reconcile a return visit

* Use the same dates and owner filter. Compare the read times (`asOf`),
  membership, `missingHistoryAccounts`, row `gaps` and `excluded` with the
  earlier report. Even an unchanged count can hide different terms. Without
  the earlier evidence you cannot say what was known then, or attribute a
  change in totals to renewals alone.
* A corrected end date moves an open or deferred term, including across a
  boundary. A `deferred` gap on an open row can refer to the earlier paper.
  A wait missing its approval date or evidence stays `unverified_decision`.
  If the corrected term has a new opportunity, use its own ID. The earlier
  deferral supplies no result on it.
  With one final answer, keep its original date, revision and paper, even
  when only the date changed. Look in `excluded` in the window of the
  displaced date. `replacementId` points to the source used for the count,
  which can be the older paper.
* `duplicate_opportunity` means there was another record for this agreement.
  A single verified final answer can still count, including one after a
  deferral. When a correction joins two periods with competing final answers,
  count one unresolved term on the corrected date. Look for
  `conflicting_decisions` in `excluded` under the original dates to identify
  both renewals and sources. Neither wins.
* On a single due term, `conflicting_decisions` in `gaps` means the account
  and named approvals disagree. The due amount stays in unresolved ARR.
  The original `outcome` and `approvedArrMinor` are evidence only.
  `resultArrMinor` is null. Compare both approvals under **Renewal decisions**
  on the account before reporting a result.
* A conflicting amount or currency for the **same period** leaves the old
  `source`, the `conflictingSource` and any verified `approvedArrMinor`
  visible. With `conflicting_source`, both `dueArrMinor` and `resultArrMinor`
  are null. The pair contributes to neither sum. Another paper with the
  same annual rate and currency can still support the comparison.
  Compare with [Forecast](renewal-forecast.md#compare-recorded-contracts)
  on the same permitted accounts and due dates.
* Check whether the next paper corrects earlier terms or covers a new
  term. A correction can name an earlier start. Older papers can also
  overlap under the [recorded term rules](revenue-reporting.md). A genuine
  successor has its own due date and can appear before it has a renewal ID.
  Match the starts and sources even if two terms end on the same day.

## Separate signed integration lab

The following integration checks are separate from the read-only exercise.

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
  const {managerBook, mixedBook, rpc, content, window} = await import('./tests/retention-fixture.mjs')
  const app = await pairedWorker({mailSink:true})
  try {
    const {rep, signed} = await managerBook(app)
    await mixedBook(app.api, rep)
    const grant = await signed('renewals.retention')
    await rpc(app, grant, 'tools/list', {})
    const answer = await rpc(app, grant, 'tools/call', {
      name: 'buoy.renewals.retention',
      arguments: window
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
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"buoy.renewals.retention","arguments":{"from":"2053-12-01","to":"2054-01-01"}}}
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

The lab reads on January 20, 2054 at 12:00 UTC. December 1, 2053 counts,
January 1, 2054 does not. The seven commitments belong to six accounts.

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

* `unfinished` flags windows still open. Only dated, evidenced decisions
  qualify, approved by a person or recorded by an agent under company policy.
  An outcome without an approval time is `current_only` and unresolved.
  Accounts are distinct within each group and can appear in several groups.
* Within a period, the last recording of the same paper can correct its
  confirmation date. Confirmation date, recording time, current version on
  ties and version ID order the remaining evidence.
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
  before presenting the totals. A later confirmation of 2,200 for grow
  disputes the original 2,000. Its 2,600 approval stays visible but drops
  out of the result. Moving wait to January removes another 700 from
  December. USD known due falls to 6,300 − 2,000 − 700 = **3,600**.
  Of that, 500 is open, leaving 3,100 comparable and 2,100 retained.

## Local reversal and older records

The in-memory exercise leaves no records to undo. The report reads retained
versions and decisions in place, including older duplicate opportunities.
It requires no data conversion. Reversing a source patch in a disposable
checkout only changes that checkout. **Never put an older reader on a
newer live store.** It may count a decision twice. Keep the compatible
reader and the recorded history while investigating a discrepancy.
