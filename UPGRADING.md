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
before committing. `git merge --abort` abandons a merge still in progress.

Before promoting the merged source, use a private archive and compare the
restored account data and settings, then sign in as a narrower staff identity
and verify the precise access expected for that installation. See
[backup and restore](docs/backups.md) and [scoped staff profiles](docs/roles.md).
Keep the previous source and archive together until the upgraded installation
passes those checks. If you have already applied newer migrations, use the
previous source and its archive in a fresh installation to rehearse rollback.
