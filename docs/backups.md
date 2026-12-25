# Backup, restore and upgrade

The owner creates an archive of a local installation from the checkout’s command
line. A deployed one is [saved with an export](#back-up-the-deployed-database-before-an-update).
Download a Workspace CSV when you need current rows for a spreadsheet. Use an
installation archive when you need to restore records, their history and
configuration. Use the reviewed **Move in** screen for supported JSON source
formats. [Export current rows from a saved view](https://github.com/just-every/run-buoy/blob/main/docs/fields.md#list-search-and-export-values).

## Take your records to another product

The archive restores Buoy and nothing else reads it. To go on in another
product, or back in the one you came from, the owner opens **Backups** and
downloads seven CSV files. An owner's signed-in client can read each one at
`GET /api/buoy/company-files/<name>.csv`. Each row names the customer by ID.

| File | Holds |
| --- | --- |
| customers | Whether a contract is in force today, the recorded outcome with the last day of the terms it is about, owner, last covered day, notice days, latest invoice and support tickets. A customer who was moved in also has the product they came from, with their ID and contract amount there. Without recorded terms that is their only price |
| people | Contacts recorded here and those brought over, with **Asked for no mail** and **Asked for no surveys** |
| contracts | Each line of each contract version, with its reference. Only lines **in force** are today's income |
| renewals | Every renewal with its decision, evidence, offer and signature, and the terms confirmed on it. A blank **Renews by itself** is unknown, not a no |
| work | Tasks, done and open, and carried work nobody has started |
| notes | Carried notes and health scores, judgements, handovers, and what was done for a customer who asked for contact |
| messages | Messages requested, their delivery status, the current answer and its time, and when that request was dealt with |

Hand over `people` first: a request for no mail or no surveys has to hold in the
next product too. The last covered day is still covered, so a product that keeps a
renewal date as the first day of the next term needs the day after.

Read four things with care. A customer who gave notice stays **in force** until the last
covered day, so read **Recorded outcome** beside it: `churned` there means they leave
then. Blank means that nobody has recorded an answer. A customer without recorded terms, such as one who runs
month to month, is in `customers` alone. An agreement paid by card is in `renewals`,
not in `contracts`, unless somebody recorded its order too. A line marked `replaced` is
an earlier version of the record, not a contract that ended.

Downloading the files stops nothing. To make Buoy quiet, in this order:

1. Under **Renewals**, **Customer messages**, turn off messages to customers.
2. Under **Agents**, pause the agents.
3. Under **Accounts**, **Task reminders and cover**, turn off the weekly mail about
   last notice days. Reminders of open tasks have no switch. They go on until the task
   is done.
4. Keep Buoy running while a customer may still answer. The links in messages already
   sent work only as long as it runs, and a stop pressed there does not reach the next
   product by itself. Download `messages` and `people` once more before you close it.

Before transferring open work, compare `messages` with **Customers who asked you
to get in touch**. Only `Answer` = `replied` with a blank **Dealt with at** stands
for an open request. A `stop` replaces the answer and its time on that message.
A blank final column on a stop gives you no work to transfer. The row cannot show
whether the customer asked first. Earlier work can still appear in `notes`.
Carry every suppression forward, even when a different message has an open
request. Neither file gives permission to write.

These stay behind: payments one by one, which Buoy does not record, custom
fields, segments, playbook definitions, approvals and the audit log. Workspace
views export custom fields. The archive keeps the rest. An address that said
stop after its contact was removed is stored only as a one-way hash and cannot
be listed. Text that a spreadsheet would run as a formula starts with an
apostrophe. Each download is recorded in the audit log.

## Back up the deployed database before an update

A company's agent can do this itself, from this checkout after `rer install`,
with the Cloudflare access that belongs to the installation. `rer deploy` names
the database `buoy-production-db`: the word in the middle is the environment.
`npx wrangler d1 list` shows the name if yours is another.

The quick way back comes first. Note the bookmark this prints:

```sh
npx wrangler d1 time-travel info buoy-production-db
```

It is a point to restore to, not a copy to keep, and Cloudflare keeps it only for
a limited time. A copy to keep is an export, with the day in its name:

```sh
mkdir -p exports
npx wrangler d1 export buoy-production-db --remote --output exports/2026-12-31.sql
```

- Pick a quiet moment. Buoy answers nothing while the export runs.
- The export holds every customer record, and sessions and hashed credentials
  too. Keep the file and the download link that wrangler prints private.
- Secrets are not in it: `SESSION_SECRET`, `INSTALLATION_KEY`, `SETUP_TOKEN`,
  `MAIL_API_KEY`, `BUOY_OUTREACH_SECRET`, `BUOY_PLAY_OUTREACH_SECRET` and the keys
  of a model provider. Keep them in your secret manager. Without the same
  `INSTALLATION_KEY` and `SESSION_SECRET`, saved provider credentials cannot be read.
- Buoy keeps no files in object storage, so there is nothing else to fetch.
- Somebody erased later is still in an older export. Delete old files under your
  retention rule.

To read or compare an export, put it into an **empty** database, never into the
one in use:

```sh
npx wrangler d1 create buoy-restored
npx wrangler d1 execute buoy-restored --remote --file exports/2026-12-31.sql
```

This was tried once on a local database: tables, triggers and rows came back the
same. It has not been tried on a deployed one. To bring the installation itself
back, use the bookmark under the rules below. Do not connect the app to another
database by hand.

## Hosted upgrades and recovery

**Do not return to an earlier Worker using a pre-fix record with hidden
secrets**, even if you believe they are unchanged. This supersedes the
Worker and bindings advice in the signed Buoy 0.1.7 changelog. A later
launcher cannot add missing proof.

Before upgrading and before each change, retry or restore, run
`command -v rer` and `rer --version` in the deployment job. Check that an
independently verified, released launcher with the settings continuity fix
is installed first on that job’s PATH. Stop if you cannot confirm this.
Never bypass the launcher by calling the checkout pin directly.

Rehearse migrations on a restored copy. Pause writes and scheduled work,
record the serving Worker version and binding names privately and take a
D1 Time Travel bookmark immediately before upgrading. Use the bookmark
for hosted preflight. The archive steps below are for local recovery or
transfer. Take an [export to keep](#back-up-the-deployed-database-before-an-update)
before the pause, not as part of preflight. Restoring a bookmark
discards later D1 writes, requires the owner’s authority and excludes R2
and Durable Objects.

Keep the same stores, forward schema and migration ledger. In a local
trial with synthetic data, Buoy 0.1.6 could read renewals on the 0.1.7
schema but lost owner verification. A successful rehearsal, signed source,
exact previous Worker ID and bookmark cannot establish secret inheritance.

For any return with hidden secrets, require a recorded upload acknowledgement
that the new Worker inherited all secrets from that exact predecessor
without replacement. Match the prior source SHA and Worker ID to the receipt.
The launcher must also verify the serving version, settings, bindings and
adjacent version history before acting, including on retries.

**If evidence is incomplete, settings changed or recovery stalled, stop.**
Keep the serving Worker, settings, data, receipt, journal and private backups
intact. Refer the case privately to the deployment maintainer. Never switch
Workers or detach resources manually, restore old bindings or redeploy
an old checkout.

## Save the adapted installation

Stop local writers. If preview is running, stop it with
`rer preview --stop`. From the checkout root:

```sh
rer dev --stop
rer export --output exports/buoy.rer
git rev-parse HEAD
git status --short
```

Keep the archive private in `exports/` or at an absolute path outside the
checkout. Store a copy away from the computer. Record the full commit ID
of the adapted edition beside the archive. Preserve that commit in a private
repository or Git bundle. If the source is dirty, capture the intended source
changes on a private branch before treating the archive as reproducible.
Keep uncommitted example overlays or equivalent versioned inputs with the
edition source. Keep deployment and local secrets in your secret manager.

## Know what travels

The archive carries account data, field definitions and values with history,
segments and their membership history, approved tasks, historical approval
labels, saved view definitions, import custody, undo history and erasure
tombstones. Import artifacts that the installation still retains can include
the original uploaded bytes. Keep required external documents and artifacts
separately. Treat the archive as sensitive customer data.

Source branding, styles, wording and custom source code travel with the Git
revision. Private settings, native operators, sessions, outbox mail and
credentials are excluded. Establish the new owner and recreate the invitations,
roles, provider settings and credentials the restored installation needs.
Historical labels record prior actions. Workspace views still refer to their
original creators. A fresh owner can read shared views and can recreate the
personal or shared definitions they need to manage. Before export, keep a
private copy of the filters, columns and sort order of any personal view
you plan to recreate.

## Restore into an empty checkout

From a clone with access to the saved revision, use a detached worktree. Replace
the placeholders with the saved commit and absolute archive path.

```sh
git worktree add --detach ../buoy-recovery <saved-commit>
cd ../buoy-recovery
rer install
rer import --input /absolute/path/to/buoy.rer --yes
rer setup --owner-email owner@example.com
rer dev
```

Restore any separately saved source overlays before running `rer setup`. Import
before setup or dev creates the owner. Confirm first-run setup and compare the
restored records, custom field values and history, workflow rules and approvals
to the saved installation. Recreate the viewers and operator-owned views the
team needs. Compare a new CSV to the pre-backup CSV if one was saved as a
reconciliation check.

Import validates the archive and requires an empty destination. Damaged archives
and nonempty destinations are refused. Local transfer is supported. For an older
backup, inspect the [erasure guidance below](#account-deletion-and-old-backups)
before restoring.

## Rehearse a source upgrade

1. Save the archive and adapted source revision. Keep the original checkout and
   archive available while you test.
2. Prepare a separate worktree for the candidate edition. Merge the upstream
   revision into a private copy of your adapted source branch and reconcile
   customizations against the candidate. Keep the product and D1 binding
   identifiers and previously applied migration files intact. Add schema
   changes as new numbered migrations. If your work changes edition-owned files,
   regenerate `sources.lock.json` with `node scripts/edition-authoring/cli.mjs lock`
   and check it with the same CLI's `check` command.
3. In the empty candidate checkout, run the restore sequence above starting
   with `rer install`. Check the branding, records, current picklist values,
   search, exports, membership and previously approved work. Run targeted
   tests and `rer verify` with dev stopped.
4. If the archive is refused for migration history, schema or data changes,
   repeat recovery at the saved source revision. For a migration that
   changes existing rows, rehearse the candidate source and migrations in that
   restored checkout, verify the results, then export a new archive from the
   migrated installation. Preserve the original archive and source while you
   resolve a refusal.
5. If the original installation accepted writes during rehearsal, take a
   final backup with its writers stopped and repeat the validated procedure
   against that backup before switching users.

## Reset only after saving what matters

`rer reset --yes` removes local database and storage state, the owner and
sessions, outbox, private settings and installer bookkeeping. It retains
source, dependencies and exported archives. Review the inventory and save
anything you need before confirming reset.

## Account deletion and old backups

Deleting an account removes its live work, decisions and retained normalized
import evidence. Nonpersonal erasure receipts and replay tombstones remain.
Keep older exports under your team’s retention policy.

An old backup can contain records erased after it was taken. Where a later
archive of the same installation carries erasures, use
`rer import --input /path/to/older.rer --journal /path/to/later.rer --yes`.
If the journal refuses the older archive, use a later backup that reflects
those erasures.

For transfer flags and private state, see the
[local operations guide](https://github.com/just-every/run-buoy/blob/main/RUN-LOCALLY.md).
