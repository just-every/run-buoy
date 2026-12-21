# Signed playbook history checks

Local rehearsal on 2026-12-21T09:01:11Z (`date -u +%Y-%m-%dT%H:%M:%SZ`).
Base 0.1.21 was `4ad60a8ffc974023b604c48fca475434bc6b2ed4`.
See [manager traversal, resume and undo](signed-plays.md#recover-a-waiting-run).

## Reproduction and changed assertions

On the base build, the first test below established a native wait through
signed MCP. With 99 newer completions its ID was last. At 100, only the
completions appeared, the offer remained absent, and enrollment with a
new key returned `native_conflict`. The first new cursor assertion then
failed with undefined instead of null (exit 1). The old enrollment check
already considered all starts and active runs for the account and playbook.

Only new tests add assertions. The waiting run, private publication, tasks,
permissions and decisions use the built Worker. The bulk fixture inserts
synthetic completed run and delegation rows for a second play in disposable
D1, in reverse ID order at a shared timestamp. It does not execute hundreds
of tasks or manufacture journal or delivery evidence for them.

- Recover the wait on page two. Repeat the read, replay the enrollment
  receipt, wait until due, advance and replay the task receipt. Verify one
  task and a completed journal. The pre-advance cursor must fail.
- Check exactly full final pages at 100 and 200. Compare all 202 IDs in
  order across three pages. Check restart instructions after insertion,
  a changed boundary, different account or delegation, changed grants,
  publication, contact withdrawal, Stop and assignment away and back.
  Check denial during reassignment, after consent revocation and under
  Business Stop. Check invalid types and lengths at the tool boundary.
- Add and remove the private publication grant across pages. Require a
  fresh traversal, check private history and prior receipt isolation, and
  preserve the independent Stop scope. Check the private offer one
  millisecond before and exactly at seven days. A prior receipt still
  names the first run. An active second run blocks another week later.

During development the signed test also exited 1 on an incorrect expected
client-change refusal and a timestamp tie with the private run. The door
reports an idempotency conflict for a changed client. The initial undo
test exited 1 because the fixture clock preceded real Worker enrollment.
The fixture now dates completions one millisecond after the latest stored
start, preserving ties among all fillers. Existing tests are unchanged.

## Scope and undo evidence

Each page reads the ordered, authorized run projection and validates
assignment, source and offered entry conditions in one D1 batch. The
cursor binds the position to that projection, including revisions, plus
the delegation, handovers, role revision, scopes and current list fields.
A changed visible result requires restarting. A cursor confers no access.
A page carries at most 100 summaries. Validation reads and hashes the
visible history in memory on each multi-page call, so cost grows with
history. Hosted capacity and very large histories were not measured.
The list cannot establish a frozen journal, continuous authority between
calls, or receiver outcomes. Concurrent changes after a read can still
invalidate an action.

The undo script closes the candidate and opens the same disposable store
under the base and then the candidate. Both preserve the first 100 rows,
all 101 delegations, zero tasks, the waiting journal and original enrollment
receipt. Only the candidate returns the continuation to the last ID.
There is no migration. This exercises local code rollback only. No hosted
change, live trust, provider traffic, full suite or CI run was performed.
Network substitutes are confined to the existing test boundary.

## Commands

Run at the seed root with the supplied Linux child reaper. Keep the
unmodified build in a fresh directory before changing runtime sources.

```sh
npm install --prefix "$HOME/.toolchain" --registry=https://registry.npmjs.org --no-audit --no-fund node@22.20.0
export PATH="$HOME/.toolchain/node_modules/.bin:$PATH" COREPACK_HOME="$HOME/.corepack"
node -v
corepack pnpm@10.12.4 --version
npm_config_ignore_scripts=false "$HOME/reap" corepack pnpm@10.12.4 install --frozen-lockfile
"$HOME/reap" corepack pnpm@10.12.4 run build
cp -r dist ~/base-dist
mkdir -p ~/tmp
export TMPDIR="$HOME/tmp" WRANGLER_SEND_METRICS=false npm_config_ignore_scripts=false
# Reproduction with the new boundary test against that base
"$HOME/reap" node --test tests/signed-play-history.test.mjs

# Candidate
"$HOME/reap" corepack pnpm@10.12.4 run typecheck
"$HOME/reap" corepack pnpm@10.12.4 run build
"$HOME/reap" node --test --test-concurrency=1 tests/signed-play-history.test.mjs tests/signed-play-recurrence.test.mjs tests/signed-play-private.test.mjs tests/signed-play-policy.test.mjs tests/signed-play-evidence.test.mjs tests/signed-play-discovery.test.mjs tests/signed-plays.test.mjs tests/signed-play-capacity.test.mjs
"$HOME/reap" node --test tests/signed-play-history.test.mjs
"$HOME/reap" node tests/play-history-undo.mjs "$HOME/base-dist"
node scripts/verify-test-budget.mjs
node src/base/contract-docs.mjs write
node src/base/contract-docs.mjs check
node src/base/contract-docs.mjs check-prose
# Stage new files before regenerating the source lock.
node scripts/edition-authoring/cli.mjs lock
node scripts/edition-authoring/cli.mjs check
git diff --check
git diff --cached --check
```

Node reported v22.20.0 and pnpm reported 10.12.4. Setup, frozen install
and both builds exited 0. The base regression exited 1 as described above.
The candidate commands exited 0. The eight focused files passed 25 cases.
The three new cases also passed separately after tightening the fixture
to use the second play's own segment entry and varying only the private
grant. The retained-store script passed. Contract prose had no warnings
or errors. The published Verify budget stayed at 168/200.

For the original wait-only manager example, `"$HOME/reap" node "$HOME/play-guide.mjs"`
exited 0. This temporary local harness ran both JavaScript blocks from
[Recover a waiting run](signed-plays.md#recover-a-waiting-run) inside the
signed lab with `history(l, accountId)`, `add(100)` and `l.tick(61000)`.
It checked the original run ID, a task as the next step and no outbound
calls. After the documentation edits the same build command and
`"$HOME/reap" node --test tests/signed-play-discovery.test.mjs` also
exited 0.

## Local history cost

On the 0.1.22 build the extended guide also checked the playbook and
version, advanced the wait, and requested the private task. A local
sponsor approved it in Chromium at 1440 and 390 pixels in separate
fixtures. Both ended with one task matching the completed journal,
101 total runs and no outbound calls. The recovery grant included
neither enrollment nor sending.

In a separate local fixture, a signed caller traversed one waiting run
and tied synthetic completions on a second play. Each traversal reached
null with the expected distinct IDs in order. For each size, a separate
read of the same ordered history SELECT and bindings in local D1 measured
rows read and JSON projection size. This excludes the other queries for
authority, account evidence, eligibility and audit.

| Visible runs | Pages | Projection bytes per page | D1 rows read per projection | Traversal time | Sampled peak RSS |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 101 | 2 | 21,861 | 303 | 0.17 s | 226 MiB |
| 1,001 | 11 | 216,261 | 3,003 | 1.27 s | 250 MiB |
| 5,001 | 51 | 1,080,261 | 15,003 | 8.77 s | 367 MiB |

The largest structured page was 14,219 bytes. Every page still reads
the full projection and hashes it for multi-page histories. At 5,001
runs that means 255,051 projected summaries across 51 requests. The
100-run response cap does not bound memory or query work. Prefer direct
progress when the run ID is known. Discard partial results on failure.

These are single local observations on a shared Mac with short synthetic
IDs. RSS samples every 60 ms cover the whole workerd process including
local D1, other runtime allocations and earlier fixture sizes. They can
miss peaks and cannot measure a hosted isolate's heap. Time includes
signed calls and sampling. No hosted limit, larger dataset, concurrency
or production throughput is established.
