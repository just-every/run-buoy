# Buoy setup and adaptation

From an existing checkout, run `rer dev` for a local review or follow
the [local operations guide](RUN-LOCALLY.md) to set up a real owner.

Open **Imports** at `/app/imports` on the destination installation.

Upload a supported source export, review the plan and its differences, then
approve that exact plan to apply it. Reconcile the result against native data;
use Undo from the same history when needed. Buoy mounts the shared import door
with its own readers and native adapters. See [Move in your data](docs/move-in.md)
for the supported sources and [Backups](docs/backups.md) for `.rer` archives.

First-party setup runs through `rer setup`. To set up a fresh clone in one line,
run `npx -y @runeditrun/rer setup just-every/run-buoy` (`dev` in place of
`setup` also starts the app; without Node, `curl -fsSL https://runeditrun.com/install.sh | sh -s -- setup just-every/run-buoy`).
Inside the checkout, the bare `rer setup` does the same. The public
command's flags, effects, state handling and exits are defined in
`SEED-COMMAND-CONTRACT.md`; use `RUN-LOCALLY.md` for the owner workflow. The
onboarding package supplies the shared lifecycle used by the command adapter.
It is not a separate first-party setup command.

## Edition-owned inputs

The Buoy edition owns:

- `rer-setup.json`, the single source of setup fields, groups, defaults,
  managed secrets and ordered setup steps;
- `scripts/installer/local.mjs`, the declarative adapter for actual build,
  migration, start, health, owner, sign-in, deployment and portability behavior;
- `scripts/installer/ui/seed.mjs` and its background artwork, which describe
  the product presentation for setup surfaces;
- `src/branding.json`, which stores the app's actual name and color.

The current manifest collects `APP_NAME`, `PRIMARY_COLOR`, `OWNER_EMAIL`,
`SESSION_SECRET` and `SETUP_TOKEN`. The owner email is required; the local CLI
may prompt for it or accept the documented owner-email flag. Managed secrets
are kept private. The branding hook writes application values before the real
build; the owner-claim step uses the declared owner and setup-token fields.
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
Development and demo mail is suppressed. Use the private `RER_OPEN` link for local sign-in.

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
require explicit recovery. The declared portability policy verifies archives
and restores atomically into an empty destination.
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

## Adapt Buoy

1. **Brand the installed app.** Set `name` and `primaryColor` (`#rrggbb`) in
   `src/branding.json` before `rer dev`. These are also the defaults for `APP_NAME`
   and `PRIMARY_COLOR` in `rer setup`, which writes the file when applying those
   answers. The installed lobby, sign-in, setup and signed-in app use that name
   and accent. Set `purpose` for the Accounts first-use checklist, `footer` for
   the signed-in footer and `tagline` for public run-site metadata in
   `src/buoy/customization.json`.
   The required `{deployment}` in `purpose` expands to the application name.
   The footer may use the same placeholder.
   The public run site has additional Buoy-specific landing copy and guides in
   `src/site/` and `docs/`. The mark is in `public/brand/`.
2. **Add an account category.** As owner or admin, choose **Fields → Create
   a field**, give the field a stable key, choose **Picklist**, and enter
   one option per line. Set `accountPicklist` in `src/buoy/customization.json` to
   the same key and restart `rer dev` if needed. **Create account** now includes
   the optional choice, and the Accounts runway shows the saved value beside the
   account name. Edit an existing value from **Fields**. An empty config key
   leaves the runway and create form in their default layout. The field must be
   defined in each installation. See [field use and exports](docs/fields.md#use-a-picklist-on-accounts).
3. **Use native settings for workflow changes.** In **Accounts → Evidence
   freshness**, owners and admins can change how many days billing and support
   observations count as current. **Accounts → Task reminders and cover**
   controls reminder lead time, escalation and the installation time zone.
   These settings live in the installation and travel in `.rer` archives.

Finish owner setup at `/setup` and verify the resulting journey from **Accounts**.
Keep reusable example JSON and installation steps together, as in
[Kettle & Crumb](examples/kettle-and-crumb/README.md).

For field changes, stop the development server and build the Worker before
running the targeted tests. These tests exercise the emitted app in `dist/`.

```sh
rer dev --stop
rer build
rer run test:fields
rer run test:fields-browser
rer check
```

The [Saltmarsh Outdoor Co. example](examples/saltmarsh-outdoor-co/README.md) uses Fields, Segments, and Workspace to configure a seasonal supply workflow. The [backup and upgrade guide](docs/backups.md) covers rehearsing an archive restore after an edition change.
