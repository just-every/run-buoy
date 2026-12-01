# Buoy setup adapter

Run `rer dev` from an existing Buoy checkout to install the pinned
dependencies, prepare the local owner and start the app. For a real owner,
follow [Run it locally](RUN-LOCALLY.md#install-for-a-real-owner).

For business data move-in, sign in as the owner and open **Imports** at
`/app/imports`. Upload a supported source file, review the plan and its
differences, then approve that exact plan to apply it. Reconcile the result
against native data and use Undo from the same history when needed. See
[Move into Buoy](docs/move-in.md) for supported formats and
[Backup and restore](docs/backups.md) for installation `.rer` archives.

First-party setup runs through `rer setup` using the shared onboarding
lifecycle. The public command's flags, effects, state handling and exits are
defined in [SEED-COMMAND-CONTRACT.md](SEED-COMMAND-CONTRACT.md).

## Edition-owned inputs

Buoy owns these setup inputs:

- `rer-setup.json`, the single source of setup fields, groups, defaults,
  managed secrets and ordered setup steps;
- `scripts/installer/local.mjs`, the declarative adapter for actual build,
  migration, start, health, owner, sign-in, deployment and portability behavior;
- `scripts/installer/ui/seed.mjs` and its background artwork, which describe
  the product presentation for setup surfaces;
- `src/branding.json`, which stores the app's actual name and color.

The manifest includes `APP_NAME`, `PRIMARY_COLOR`, `OWNER_EMAIL`,
`SESSION_SECRET`, `SETUP_TOKEN` and mail settings. The owner email is required; the local CLI
may prompt for it or accept the documented owner-email flag. Managed secrets
are kept private. The branding hook writes the resolved name and colour to `src/branding.json`
before the real build. For a source adaptation, keep the branded defaults in
`rer-setup.json` and the checked-in `src/branding.json` in sync. After editing the manifest,
update `setup.sha256` in `rer-project.json` to the SHA-256 of `rer-setup.json`
and run `rer check`. The owner-claim step uses the declared owner and
setup-token fields.
Keep setup defaults factual and do not infer owner identity or credentials.

The adapter exports `install` and `commandAdapter`. The command adapter points
to the same root manifest and declares the real internal targets: build,
migrations, Vite development, production preview, verification, owner-account
deployment and local portability. Keep internal targets distinct from public
RER aliases to avoid recursive calls.

## Lifecycle and safety

RER validates answers before effects. Setup preserves an existing owner, data
and exact private settings on reruns; it does not create a second owner or
rotate secrets. It performs the real build and local migrations, prepares the
first owner through operator-auth.
The temporary local Worker stops before setup exits. Local tooling proves
installation ownership using the session secret, without sending mail.
Development and demo mail is silently suppressed.

The shared adapter lifecycle captures declared child commands, redacts
credential values from output and private logs, stops owned descendants on
failure or cancellation, and restores private settings after build. Adapter
hooks must use the shared command store for child work, report the actual
health endpoint, and preserve process cleanup. Never pass secrets as command
arguments, print generated values, or add sample providers or mock runtime
fallbacks.

Canonical local durable data is `.wrangler/state`; private settings and
installer records remain outside source control. State selection rejects
symlinks, unsafe overlap and ambiguous prior state. Preserve unclear bytes and
require explicit recovery. To back up and restore this installation, use the declared portability
policy, verifies archives and restores atomically into an empty destination.
Every first-party seed verifies a complete local export/import/export round
trip across supported resources. Remote transfer requires complete resource
coverage; unsupported targets fail visibly.

Preserve applied migration history. Make schema changes with forward
migrations and verify transition and recovery for existing data. The edition
owns its real resource names, migration choices, auth behavior, data policy
and deployment inputs. Keep authorization in every private server handler and
keep server-only secrets out of client bundles.

For command flags, reset inventory, transfer exclusions, account credentials,
managed foreground server lifecycle, and verification boundaries, follow
`RUN-LOCALLY.md` and `SEED-COMMAND-CONTRACT.md`. Local checks do not prove
provider delivery or hosted acceptance.
