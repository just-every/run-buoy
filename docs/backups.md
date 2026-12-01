# Backup, restore and upgrade

The owner creates an installation archive from the checkout’s command line.
Download a Workspace CSV when you need current rows for a spreadsheet. Use an
installation archive when you need to restore records, their history and
configuration. Use the reviewed **Move in** screen for supported JSON source
formats. [Export current rows from a saved view](https://github.com/just-every/run-buoy/blob/main/docs/fields.md#list-search-and-export-values).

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
