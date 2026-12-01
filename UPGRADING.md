# Track and upgrade a Buoy adaptation

Keep the last seed revision as an ancestor of your business branch. Commit the
business changes separately from database contents and private configuration.
Record both the seed revision and the business commit used for each backup. An
installation archive cannot recreate your source changes or staff assignments.

## Review the incoming release

In your business repository, `upstream` should point to the Buoy seed. Fetch the
next release and inspect it from the last seed revision you integrated:

```sh
git fetch upstream tag v0.1.5
git diff --stat v0.1.4..v0.1.5
git diff v0.1.4..v0.1.5 -- migrations/core scripts/installer/local.mjs rer-setup.json
git diff --name-status v0.1.4..HEAD
git merge --no-commit --no-ff v0.1.5
git diff --name-only --diff-filter=U
git diff --cached --stat
```

Substitute your actual two seed revisions. Review the staged result even if
there are zero conflicts. Git only checks text. Check the resolved setup
manifest, exact package pins and lockfile, branding shown in the running app,
and the portability table policy. A new table can change what is exported even
when your application patch applies cleanly. Preserve all already-applied
migration filenames and bytes, including business migrations. If two pending
migrations collide, rename or rewrite only one that has never been applied.
Resolve conflicts file by file and inspect the result against both parents
before committing. When the setup manifest changes, set `setup.sha256` in
`rer-project.json` to the digest of the resolved `rer-setup.json` and run
`rer check`. If `sources.lock.json` conflicts, retain one generated version
temporarily, then regenerate it from the resolved source with
`node scripts/edition-authoring/cli.mjs lock` and check it with
`node scripts/edition-authoring/cli.mjs check`. Use `git merge --abort` to
abandon a merge still in progress.

Rehearse with a copy installed from the previous business commit and its
private archive. Stop that checkout's server, install the merged source, and
run the following from the rehearsal checkout:

```sh
rer install
rer setup --owner-email owner@example.test
rer dev
```

Use that installation's saved owner and origin. Setup applies newly added
local migrations while keeping the existing owner and data. A normal `rer dev`
on an already configured checkout does not repeat setup. Compare the accounts,
custom fields, workflow settings and recorded decisions with the original.
Sign in as a narrower staff identity and check both permitted and denied
access. Test a separate fresh restore to exercise recovery with a new owner and regranted
staff access. See
[backup and restore](docs/backups.md) and [scoped staff profiles](docs/roles.md).
Keep the previous source and archive together until the upgraded installation
passes those checks. If you have already applied newer migrations, use the
previous source and its archive in a fresh installation to rehearse rollback.
