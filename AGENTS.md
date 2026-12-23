# Buoy: agent instructions

Buoy is a Run Edit Run seed at just-every/run-buoy with the run site run-buoy.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on Buoy

- To take an update, read [Update Buoy](docs/updating.md) before you merge: what each
  newer version closes, asks and changes, and why the backup comes first, from
  the old checkout.
- For hosted work, follow [hosted upgrades and recovery](docs/backups.md#hosted-upgrades-and-recovery)
  before upgrading and before each change, retry or restore. Use the verified
  fixed launcher first on the job’s PATH. Never invoke the checkout pin
  directly for these operations or restore hidden secrets from a pre-fix record.
- Before you update a deployed copy, [back up its database](docs/backups.md#back-up-the-deployed-database-before-an-update).
- Use `rer-setup.json` for `OWNER_EMAIL`, branding and mail settings. Supply the
  company name and optional staff-facing description and offer names through
  `company` in the private answers file. Keep installation-specific
  `src/branding.json` and `src/first-run.json` when merging an update.
- Open `/app` for Renewals, `/app/import` for reviewed move-in, `/agents`
  for company policy and `/mcp` for the declared agent tools.
- Read `CONTRACT.md` and [Adapt Buoy](ONBOARDING.md#adapt-buoy). Keep native
  account IDs, exact renewal revisions, source evidence and erasure custody.
  Move customer records through the reviewed import, with preview and undo.
- Match the caller’s live account, field and action permissions in every
  server handler. Keep agent grants limited to their declared scopes and
  data classes. Human approval binds the exact revision before applicable
  commitments or messages. Keep local email suppressed.
- Run `pnpm typecheck` and the affected journeys. Keep the published test
  budget and regenerate the contract documents before locking sources.

Lander-Regenerate: node src/base/contract-docs.mjs write
