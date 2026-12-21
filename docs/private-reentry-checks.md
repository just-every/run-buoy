# Private play re-entry checks

Local Worker rehearsal on 2026-12-21T06:55:24Z (`date -u +%Y-%m-%dT%H:%M:%SZ`).
Base v0.1.20 was `ed07d5fe441c82765ab664312d19e8264093ebb6`.
See [manager calls and undo](signed-plays.md#run-a-weekly-check).

## What changed

The signed publisher previously forced 30 days. The optional field now
goes through native definition validation and into the version document.
The receipt, eligible private play and publication and enrollment summaries
show the effective days. The version ID already binds the selection and
the Worker rechecks it on execution. Both the audience query and the
transactional enrollment guard use the same native start-time cutoff and
active-run exclusion. No scheduler, schema, grant or action changes.

## Evidence and limits

- New signed journeys advance a real delegated task in each run. One
  account finishes, another in the same segment stops before a second
  step. Both end a day after starting. At seven days minus one millisecond,
  Buoy withholds both offers and refuses both enrollment calls. At exactly seven days each lists its
  own version and accepts just one of two concurrent writes with distinct
  keys. Four runs leave four task IDs, no notifications and no outbound
  requests. The scheduled handler creates no run.
- New assertions cover discovery, rejected types and bounds, 1 and 365
  in held requests, stale publication and enrollment approvals, changed
  arguments under the same key, and active protection after 31 days and
  replacement. Returning to an omitted interval applies 30 days to the
  prior start. Shortening to seven days can admit a previous run immediately.
- The undo script publishes weekly, completes one task, and replaces the
  version with a disabled 30-day version. It closes the Worker and opens
  the same D1 store first with the base build and then with the changed
  build. Signed list and progress and direct read-only checks verify one
  completed run, the same task and both version intervals.
- No existing assertion changed. An initial development run of
  `"$HOME/reap" node --test tests/signed-play-recurrence.test.mjs` exited 1
  when the simulated week expired the staff session. The final test reads
  durable task IDs and both notification tables directly after checking
  signed journals. It leaves session expiry intact.
- Tests use local workerd, synthetic Business signatures, the existing
  controllable test clock and disposable storage. No hosted rollback,
  live trust, provider delivery, full suite or CI run was attempted.
  The focused files run separately from the published Verify budget.

## Commands

The shell used the supplied Linux child reaper. Save the base build before
editing, using a fresh destination. Keep the same pinned environment for
the candidate. Run from the seed root.

```sh
npm install --prefix "$HOME/.toolchain" --registry=https://registry.npmjs.org --no-audit --no-fund node@22.20.0
export PATH="$HOME/.toolchain/node_modules/.bin:$PATH" COREPACK_HOME="$HOME/.corepack" npm_config_ignore_scripts=false
node -v
corepack pnpm@10.12.4 --version
"$HOME/reap" corepack pnpm@10.12.4 install --frozen-lockfile
export WRANGLER_SEND_METRICS=false TMPDIR="$HOME/tmp"
mkdir -p ~/tmp
"$HOME/reap" corepack pnpm@10.12.4 run build
cp -r dist ~/base-dist

# With the candidate sources
"$HOME/reap" corepack pnpm@10.12.4 run build
"$HOME/reap" corepack pnpm@10.12.4 run typecheck
"$HOME/reap" node --test --test-concurrency=1 tests/signed-play-recurrence.test.mjs tests/signed-play-private.test.mjs tests/signed-play-capacity.test.mjs
"$HOME/reap" node tests/private-reentry-undo.mjs "$HOME/base-dist"
"$HOME/reap" node --test --test-concurrency=1 --test-name-pattern='^AGENT-001 private|^PLAY-001 task offsets' tests/flows.test.mjs
node scripts/verify-test-budget.mjs
node src/base/contract-docs.mjs write
node src/base/contract-docs.mjs check
# Stage new files before locking
node scripts/edition-authoring/cli.mjs lock
node scripts/edition-authoring/cli.mjs check
git diff --check
git diff --cached --check
```

All commands above exited 0 in the final run. Node reported v22.20.0 and
pnpm reported 10.12.4. The play files passed 11 cases, the selected flows
passed four and the standalone undo rehearsal passed. The published
budget was 168/200. Contract generation changed zero documents.
