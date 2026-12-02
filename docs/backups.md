# Backup and restore

The owner creates a local archive from the checkout’s command line. Opening **Backups** in the app explains the commands; it does not create an archive.

## Save a backup

Stop the local app so nothing can write during export. If preview is running, stop it with `rer preview --stop` too. From the checkout root:

```sh
rer dev --stop
rer export --output exports/buoy.rer
```

Keep the archive private and record the output of `git rev-parse HEAD` beside it. Store a copy outside the checkout before losing or replacing the computer. Exports belong under `exports/` in the checkout, or at an absolute path outside it; do not put an archive in a publicly served directory.

## Know what the archive includes

The archive contains domain records, historical approval identity labels, imported normalized evidence, any original upload bytes Buoy retained, undo history and erasure tombstones. Evidence references can point to files that still live in other systems.

It excludes native operators, sessions, customer portal grants, agent credentials, outbox mail and private settings. Restoring establishes a new owner and fresh local configuration. Historical approval labels remain as part of the domain record. Recreate required staff, customer and agent access deliberately after restoration.

## Restore into an empty installation

Use the [repository’s restore procedure](https://github.com/just-every/run-buoy/blob/main/README.md#backup-restore-and-erasure) to import in isolation at the recorded company commit and check for erasures that followed the backup. Once import succeeds, set up the new owner, confirm **Finish setup**, then inspect the restored accounts and historical decisions.

Import validates the archive and requires an empty destination. Damaged archives and nonempty destinations are refused. Restoration does not merge the archive into an active installation. Local transfer is supported; remote transfer is unsupported and fails visibly.

## Reset only after saving what matters

`rer reset --yes` is destructive. It removes local database and storage state, owner and sessions, outbox, private settings and local installer bookkeeping. It retains source, dependencies and exported archives. Review the command’s declared inventory and export any records you need before confirming reset.

For a deliberate replacement of the current local installation, stop the app, export, reset, import the saved archive, then run setup and dev again. A fresh clone is the clearer restoration path when you want to preserve the current installation for comparison.

## Account deletion and old backups

Deleting an account removes its live work, decisions and retained normalized import evidence. Nonpersonal erasure receipts and replay tombstones remain. Deletion cannot remove copies that were already exported or documents in other systems.

Keep old archives under your team’s retention policy. Restoring an older archive into a different empty installation restores its historical contents, including records that existed at the time of export.

The repository’s [local operations guide](https://github.com/just-every/run-buoy/blob/main/RUN-LOCALLY.md) explains supported transfer paths, private state and reset behavior.
