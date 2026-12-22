# <img src="public/brand/mark.svg" width="44" height="44" alt=""> Buoy

Customer success and renewals for a small B2B software company. Keep confirmed renewal dates beside billing and support evidence, work an approved at-risk playbook, and record the renewal decision. MIT licensed; data lives in your own Cloudflare D1 database.

The public website and owner guides are at [run-buoy.com](https://run-buoy.com).

## Listing metadata

| Field | Value |
| --- | --- |
| Listing id | `buoy` ([seed.json](seed.json)) |
| Run URL | [Run Buoy](https://run-buoy.com/run) |
| Stores files | Yes. The import door retains original upload bytes in D1 (`ik_originals` and `ik_d1_original_chunks`); no R2 binding is configured. See [original storage](src/modules/import-kit/src/d1/originals.ts) and [bindings](wrangler.jsonc). |
| App capture | [Renewal runway at 1440 pixels](.github/assets/release/buoy-runway-1440.png), captured with `rer dev --demo` using the shipped Tidewell account data. |

## Run locally

On macOS, Linux or Windows with WSL2, run one line, the same as [run-buoy.com/run](https://run-buoy.com/run):

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-buoy
```

git is required; rer brings Node and pnpm. Already have Node 22 or later? `npx -y @runeditrun/rer dev just-every/run-buoy` is the alternative.

If you already cloned the branch you want to work on, run the following from that checkout. Install the CLI only if `rer` is missing. In a fresh shell, add the installed CLI directory to `PATH` again if needed.

```sh
# If rer is missing and Node 22 or newer is installed:
npx -y @runeditrun/rer cli install
export PATH="$HOME/.local/bin:$PATH"
rer dev
```

If that checkout is on a machine without Node 22 or newer, install the CLI with `curl -fsSL https://runeditrun.com/install.sh | sh` before adding it to `PATH`.

`rer dev` installs the pinned dependencies, selects Node 22.20.0 and pnpm 10.12.4, migrates local D1 and prepares a local owner. Open the private `RER_OPEN` link on the computer running Buoy, confirm the owner at **Finish setup**, then select **Accounts**. No Cloudflare account or mail provider is needed locally. Keep the link private. A first run can take a few minutes. See [runtime download recovery](RUN-LOCALLY.md#recover-a-pinned-runtime-download) if it cannot acquire Node or pnpm, or [container setup recovery](RUN-LOCALLY.md#recover-first-run-setup-in-a-linux-container) if setup fails after owner claim.

To choose your own owner mailbox on a fresh checkout, run `rer install`, `rer setup --owner-email you@example.com`, then `rer dev`. Local sign-in uses the private `RER_OPEN` link or `rer dev --as PERSONA`. Buoy's local runtime suppresses email delivery.

Stop with `rer dev --stop`. Local data persists in `.wrangler/state`; private settings are in `.dev.vars`. Neither belongs in Git. Do not run build, backup or restore while serving.

## First useful journey

For company setup, supply a private answers file to `rer setup --answers PATH --non-interactive`
with the owner’s `OWNER_EMAIL` and a `company` object. Its name brands the workspace.
Include a staff-facing `about` and product and service names in `offers` to show a company
overview on the signed-in Renewals page. Setup saves the overview in `src/first-run.json`.
Keep that file with the installation’s source when updating. Start with real account records
through the form or reviewed import below.

1. On **Accounts**, enter the account name, confirmed renewal date, notice days and the contract/source reference. Add a billing observation and a support observation, or leave them absent to see **Unknown** health. No business data is preloaded.
2. Billing uses an invoice total minus credits and allocated payments. For an overdue unpaid invoice or urgent open support ticket, the account becomes **At risk**, with the source and observation dates shown. Observations older than 30 days remain labeled stale. No risk signal with fresh billing and support gives **Healthy**; this is a defined rule, not a churn prediction.
3. Open the account. Prepare a playbook action and due date. Review its retained evidence, approve it as an owner/admin, then record completion evidence. Approval does not send a message or imply completion.
4. Prepare a renewal outcome, reason and evidence reference. Approve it to record who decided and when. A source refresh makes pending proposals stale; prepare a new proposal from the changed evidence. Earlier decisions stay attached to the date they approved.
5. **Imports** accepts a [Gainsight CS Company CSV](docs/move-in.md#gainsight-cs-company-csv) or the [Account, billing and support JSON v1 kit](fixtures/move-in/README.md). Choose your file, review counts, differences and diagnostics, then approve the exact plan and reconcile its native records. The journal supports undo until a record changes or gains work. The example files are synthetic.

An installation accepts at most 500 accounts. JSON account snapshots accept up to 50 accounts, and API request bodies are limited to 256 KB. Amounts are integer minor units of an ISO 4217 currency at its exponent. Billing and support are human-supplied snapshots, with references to evidence held in your existing systems. Buoy does not fetch those references or move money.

The owner and admins manage accounts, approvals and completion. Members read and prepare proposals. The owner runs reviewed imports, erases accounts and manages agent credentials. Native operator invitations and roles use Base's authenticated `/auth/invite`, `/auth/operators`, `/auth/operator/role` and `/auth/operator/status` endpoints (see [the auth guide](src/modules/operator-auth/README.md)). API requests enforce these rules. Assigned profiles restrict the visible accounts and fields.

## Agents

[Signed Business tools](docs/agent-door.md#delegated-account-work) inspect customer sponsor coverage, manage private onboarding and record recovery evidence under company policy. A completed action leaves renewal decisions and ARR to their own evidence.

[COMMANDS.md](COMMANDS.md) documents the HTTP commands `renewals.list`, `playbook.prepare` and `renewal.prepare`. The default grant covers those three commands. [Renewal outreach](docs/agent-door.md#renewal-outreach) requires its own explicit grant and either the installation's own mail service, which the owner turns on under **Renewals, Customer messages**, or a configured receiver. People review and approve in the account screen. Every proposal retains its source snapshot, preparer and approval record. No model provider is necessary.

## Adapt Buoy for your business

The [Saltmarsh Outdoor Co. example](examples/saltmarsh-outdoor-co/README.md) walks through an installed brand, a custom account picklist, a live account view and CSV, and a rule that prepares review work. Use [Custom account fields](docs/fields.md) and [Segments](docs/segments.md) to configure your own records and workflow.

## Backup, restore and erasure

```sh
rer dev --stop
rer export --output exports/buoy.rer
```

Keep the archive private and preserve the exact source commit of your edition alongside it. Use the [backup and upgrade guide](docs/backups.md) to restore into an empty checkout, test an upgrade, and recover branding, configuration and operator access. A [Workspace CSV](docs/fields.md#list-search-and-export-values) contains the current rows for a saved view.

On an account page the owner can type the account name and erase it. This removes its work, decisions, normalized import source and retained copies together, while keeping nonpersonal erasure receipts and replay tombstones. Keep old exports and evidence in other systems under your retention policy. See the [erasure guidance for restoring an old backup](docs/backups.md#account-deletion-and-old-backups).

## Deploy to your Cloudflare account

Before a hosted upgrade, change, retry or restore, [check the installed launcher and recovery requirements](docs/backups.md#hosted-upgrades-and-recovery). Never use a pre-fix record to restore a Worker with hidden secrets, even if they appear unchanged.

No run-site domain is needed; the app can use its Worker address. Use an account you control (fleet operations use only the RunEditRun account). In `deploy.json`, set `vars.MAIL_FROM` to your verified sender and select/configure your supported mail provider. The initial provider is Resend; its API key is required for hosted sign-in. Do not change project, edition, Worker, D1 or package identifiers.

Provide `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `OWNER_EMAIL`, `SESSION_SECRET`, `SETUP_TOKEN` and `MAIL_API_KEY` privately through your shell or secret manager. Generate independent random secrets of at least 32 characters for session/setup. Never commit them or paste them into command arguments. The Cloudflare token must permit this account's Worker deployment and D1 provisioning/migrations.

```sh
rer dev --stop
rer deploy --dry-run
rer deploy
```

The dry run builds and validates without provider calls. Real deploy provisions the declared resources, applies migrations, uploads secrets and checks health. Follow its owner-claim instructions, then sign in using your real mail provider. This repository's tests establish local behavior; they do not prove your provider configuration or hosted delivery. Build and deploy never run tests. See [the command contract](SEED-COMMAND-CONTRACT.md) and `rer describe` for effects.

## Development

See [Adapt Buoy](ONBOARDING.md#adapt-buoy) for branding, account fields and workflow settings. The [Kettle & Crumb example](examples/kettle-and-crumb/README.md) applies them to an Auckland wholesale bakery.

Package mode pins `@runeditrun/rer` in [package.json](package.json). The separately installed CLI selects this checkout's pin. [SOURCES.md](SOURCES.md) identifies the Base and sibling source. The app uses Base authentication, theme, document frames, import-kit and portability. Account work uses server-rendered forms, and the shared import door uses its same-origin file uploader.

```sh
rer dev --stop
rer verify
```

Verify builds, typechecks, and runs the public Worker/D1 and browser suites, ordinary email-link sign-in and an installation export/restore journey. For a quick iteration, run `rer check`, `rer run typecheck` and the relevant test script from [package.json](package.json). Install the checkout's Chromium with `pnpm exec playwright install chromium` if a browser test reports it is missing. [ACCEPTANCE.md](ACCEPTANCE.md) is the release scope.

## Run site and owner guides

`rer build --site` writes the public homepage, `/run`, `/docs` and owner guides to `dist/site`. Guides are compiled from [docs/](docs/index.md). Edit those Markdown files to update the website. The installed `/` is the Buoy Lobby. `rer dev` also prints `RER_SITE` for the local run-site preview when the site starts.

The run-site workflow remains disabled unless the release gate enables `RUN_SITE_DEPLOY`. No site deployment is part of a local build.
