# Verify Buoy

[CONTRACT.md](../CONTRACT.md) is the current acceptance and status source; [ACCEPTANCE.md](../ACCEPTANCE.md) is generated from it. The former hand-written acceptance source is archived in [CHANGELOG.md](../CHANGELOG.md).

From the checkout root, regenerate and check contract documents before locking:

```sh
node src/base/contract-docs.mjs write
node src/base/contract-docs.mjs check
node scripts/edition-authoring/cli.mjs lock
rer check
rer build --site
rer verify
```

The carried-done assertion audit is in [DONE-AUDIT.md](contract/DONE-AUDIT.md). Verify runs the product suites on the exact candidate commit; a historical receipt does not establish a later commit.

Run `node scripts/verify-test-budget.mjs` to check the 200-test cap using the same counter as CI.
It counts Node test and subtest declarations once per file, plus one journey per standalone test script invocation in the Verify plan.

The `signed-plays` shard guards signed plays that reach customers or create work: consent and
delivery, evidence, company policy with Stop and opt-outs, and private publication. Running all nine
signed-play files in Verify would pass the 200-test cap. Run the other five after
a change to their subject, namely capacity, discovery, history, recurrence and waits:

```sh
node --test --test-concurrency=1 tests/signed-play-{capacity,discovery,history,recurrence,waits}.test.mjs
```

Buoy runs Verify on branch pushes. Use the Verify workflow's manual dispatch for an on-demand run.
