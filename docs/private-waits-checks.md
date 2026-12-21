# Timed private publication checks

Local synthetic rehearsal stamped 2026-12-21T11:21:27Z with
`date -u +%Y-%m-%dT%H:%M:%SZ`. The starting Worker was signed 0.1.22
source at `1016e1f7cc9fd623f6fe5105ff6b758eb4a06c77`.
See [manager instructions](signed-plays.md#private-sales-follow-up-with-elapsed-waits).

## Scope and evidence

- The new tool and matching signed scope cover manual private versions
  containing elapsed waits. Publication, selection and execution check
  the entire version. History, receipt access and replacement distinguish
  versions by the presence of a wait in the immutable document. Existing
  task-only consent keeps its old schema and powers. Independent Stop
  still requires the original delegation and current account authority.
- Discovery now requests both scopes and exercises both declared tools.
  The native journey keeps its one-task assertion and additionally checks
  the timed version's exact three steps, order, owner and lack of enrollment.
  The original private denial test is unchanged.
- The new signed tests verify grant separation in both directions, no
  automatic work, a 60-second wait at 59,999 and 60,000 milliseconds,
  separate task receipts and no duplicate or notice. They reject mixed
  actions, bad placement, conditions and invalid durations. They cover
  held and reviewed publication, erasure, revoked consent, withdrawal
  during approval, independent Stop and an assigned administrator losing
  access on handover. Migration 0098 extends account erasure to the new
  tool's review and approval records, including late inserts.
- The standalone rehearsal starts on populated .22, applies 0098 locally,
  stops the candidate process during a one-second wait and recovers the
  original run and deadline in a fresh emitted Worker. It finishes the
  wait and second task, disables the play, pauses agents and opens the
  same store with .22 and then the candidate. It checks refusal while
  paused, retained versions, run, tasks and trigger, and the original
  final receipt after return.
- All signatures and accounts were synthetic. The local Worker harness
  uses disposable D1, a controlled clock for boundary checks and a real
  clock for restart. No issuer change, live grant, external provider,
  deployment, production migration, full suite or CI run was attempted.

## Isolated return to 0.1.22

1. Follow [hosted recovery](backups.md#hosted-upgrades-and-recovery).
   Pause agents and imports. Isolate calls, approval decisions, jobs,
   callbacks, queues, retries and delivery outside the Worker even under Stop. Allow only
   controlled reconciliation on compatible code. Resolve pending decisions,
   check receipts and task IDs, stop open runs and disable timed definitions.
   Keep the original run IDs and versions. Stop leaves existing tasks intact.
2. Reconcile effects and claims by delivery ID. Resolve native person holds
   separately from Business approvals before retiring access. Withdraw
   links and affected grants and verify denial. Drain in-flight work,
   freeze writers and verify backups of configuration and all stores.
   Keep the migration ledger through 0098, erasure triggers, keys, grants, erasures, queues, evidence, delegations,
   revocations, approvals, audit, versions, events, tasks and receipts.
3. Switch only the Worker to the exact .22 base above for isolated health
   checks. Keep it paused and inaccessible to callers. That build lacks
   the new permission distinction and may expose timed history under
   task-only consent. Never allow .22 to operate on that retained history.
4. Return to compatible code while still isolated. Verify the retained
   records, Stop state, erasure and current grants. Reconcile every
   outstanding run before considering access. Never rewind the store,
   remove the migration, re-enroll to recover or replay writes during undo.

## Commands and results

Run from the seed root with the supplied Linux reaper. Save the unmodified
build before editing. The prior root contains the base migrations and
uses the same frozen dependencies.

```sh
npm install --prefix "$HOME/.toolchain" --registry=https://registry.npmjs.org --no-audit --no-fund node@22.20.0
export PATH="$HOME/.toolchain/node_modules/.bin:$PATH" COREPACK_HOME="$HOME/.corepack" npm_config_ignore_scripts=false
node -v
corepack pnpm@10.12.4 --version
"$HOME/reap" corepack pnpm@10.12.4 install --frozen-lockfile
mkdir -p ~/tmp
export TMPDIR="$HOME/tmp" WRANGLER_SEND_METRICS=false
"$HOME/reap" corepack pnpm@10.12.4 run build
cp -r dist ~/base-dist
mkdir ~/prior22
ln -s ~/base-dist ~/prior22/dist
ln -s "$PWD/node_modules" ~/prior22/node_modules
git archive HEAD migrations/core | tar -x -C ~/prior22

# Candidate
"$HOME/reap" corepack pnpm@10.12.4 run build
"$HOME/reap" corepack pnpm@10.12.4 run typecheck
node scripts/build-deployment-spec.mjs
node scripts/build-deployment-spec.mjs --check
"$HOME/reap" node --test --test-concurrency=1 tests/signed-play-discovery.test.mjs tests/signed-play-private.test.mjs
"$HOME/reap" node --test --test-concurrency=1 tests/signed-play-waits.test.mjs tests/signed-play-recurrence.test.mjs tests/signed-play-capacity.test.mjs tests/signed-play-history.test.mjs
"$HOME/reap" node tests/private-waits-undo.mjs "$HOME/prior22"
"$HOME/reap" node --test --test-concurrency=1 --test-name-pattern='^AGENT-001 private|^PLAY-001 task offsets' tests/flows.test.mjs
node scripts/verify-test-budget.mjs
node src/base/contract-docs.mjs write
node src/base/contract-docs.mjs check
node src/base/contract-docs.mjs check-prose
# Stage new files before locking
node scripts/edition-authoring/cli.mjs lock
node scripts/edition-authoring/cli.mjs check
git diff --check
git diff --cached --check
```

The initial `"$HOME/reap" node --test tests/signed-play-waits.test.mjs`
exited 1. The new stale-write assertion expected a run conflict. Creating
the second task changes the account revision first, so the assertion now
requires `revision_conflict` and verifies the two exact task IDs.

All listed final commands exited 0 with Node v22.20.0 and pnpm 10.12.4.
Discovery and prior private publication passed 7 cases. Waits, recurrence,
capacity and history passed 12. The selected task and calendar flows passed
4. The standalone restart and retained-store rehearsal passed. The published
Verify budget remains 168/200. The contract prose check reported no errors
or warnings.
