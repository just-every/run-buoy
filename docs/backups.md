# Backup and restore

The owner creates a local archive from the checkout’s command line. Opening **Backups** in the app explains the commands; it does not create an archive.

## Save a backup

Stop the local app so nothing can write during export. If preview is running, stop it with `rer preview --stop` too. From the checkout root:

```sh
rer dev --stop
rer export --output exports/buoy.rer
```

Wait for the command's final export receipt. If export reports that an active
operation owns the state, stop the operation in the named checkout and retry.
Closing the browser leaves the dev process running. For a rehearsal,
`rer dev --foreground` keeps it in the terminal where you can stop it with
Ctrl-C.

Keep the archive private and record the release commit beside it. Store a copy outside the checkout before losing or replacing the computer. Exports belong under `exports/` in the checkout, or at an absolute path outside it; do not put an archive in a publicly served directory.

## Know what the archive includes

The installation archive is the domain-data handoff. Use an account or report
CSV separately when the recipient needs spreadsheet rows. CSV covers the chosen
report and cannot restore an installation. An archive retains native records,
business settings such as reminder timing, custom field history, decisions and their recorded actors, import
custody (including originals still retained by Imports), undo history and
erasure tombstones. Evidence references travel with the archive. Collect any
referenced files you need from the systems that hold them.

Use this command from the checkout root to read the archive's table inventory,
counts and excluded table names without printing any record contents:

```sh
node --input-type=module - exports/buoy.rer <<'JS'
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
const input = createReadStream(process.argv[2])
const lines = createInterface({ input, crlfDelay: Infinity })
for await (const line of lines) {
  const archive = JSON.parse(line)
  if (archive.kind !== 'manifest') throw new Error('Archive manifest is missing')
  console.table(archive.tables.map(({ name, count }) => ({ name, count })))
  console.log('Excluded tables', archive.excludedTables)
  console.log('Required settings', archive.requiredConfiguration)
  break
}
input.destroy()
JS
```

This reads the inventory only. The restore command verifies the archive. Keep a
private recovery record alongside it with the exact business source commit and
local settings you will need to re-enter. List staff by mailbox with their
product profile, scope, explicitly shared accounts and named grants so the
fresh owner can [assign them before sign-in](https://github.com/just-every/run-buoy/blob/main/docs/roles.md#add-a-narrower-staff-member).
Also list external connections that need fresh authorization. Native operators,
assignments, sessions, private settings, mail and credentials are excluded.
A new owner may need to recreate a saved view tied to a former identity.

## Restore into an empty installation

Use a fresh clone of your installation's source repository at the recorded
business commit. Before starting `dev`, run from that checkout:

```sh
rer install
rer import --input /path/to/buoy.rer --yes
rer setup
rer dev
```

Replace `/path/to/buoy.rer` with the saved archive’s actual path. Enter the new owner mailbox in the setup prompt, or use the documented `--owner-email` flag. Open the private **RER_OPEN** link, confirm **Finish setup**, then inspect the restored accounts, field values, workflow settings and
historical decisions. Review staff scopes and external integrations before
using the restored installation. Read the import receipt for any tables skipped or safety changes applied.
To compare every archived table and its rows after re-export, run:

```sh
rer dev --stop
rer export --output exports/restored.rer
rer archive diff /path/to/buoy.rer exports/restored.rer
```

Review each reported difference. A fresh installation can add its own audit
records, and newer source can add tables or migrations.

Import validates the archive and requires an empty destination. Damaged archives and nonempty destinations are refused. Restoration does not merge the archive into an active installation. Local transfer is supported; remote transfer is unsupported and fails visibly.

## Reset only after saving what matters

`rer reset --yes` is destructive. It removes local database and storage state, owner and sessions, outbox, private settings and local installer bookkeeping. It retains source, dependencies and exported archives. Review the command’s declared inventory and export any records you need before confirming reset.

For a deliberate replacement of the current local installation, stop the app, export, reset, import the saved archive, then run setup and dev again. A fresh clone is the clearer restoration path when you want to preserve the current installation for comparison.

## Account deletion and old backups

Deleting an account removes its live work, decisions and retained normalized import evidence. Nonpersonal erasure receipts and replay tombstones remain. Deletion cannot remove copies that were already exported or documents in other systems.

Keep old archives under your team’s retention policy. Restoring an older archive into a different empty installation restores its historical contents, including records that existed at the time of export.

The repository’s [local operations guide](https://github.com/just-every/run-buoy/blob/main/RUN-LOCALLY.md) explains supported transfer paths, private state and reset behavior.
