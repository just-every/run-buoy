# Buoy docs

Keep confirmed renewal dates beside the billing and support evidence behind each account. Prepare follow-up work, have a person approve it, and keep the renewal decision on record.

## Start with one account

[Get Buoy running](/docs/getting-started), then follow the five steps in the app’s **First use** checklist:

1. Create an account or import your existing account records.
2. Review its health and the source evidence.
3. Prepare a playbook for an account with an at-risk signal.
4. Approve the playbook and complete its task with evidence.
5. Prepare a renewal decision for approval.

There is no preloaded business data. Enter your own confirmed terms and observations. The repository’s synthetic import files are for a deliberate trial only.

## Owner guides

- [Getting started](/docs/getting-started) — launch locally, finish setup and sign in.
- [Product usage intake](/docs/usage) — server credentials, authenticated relays and reviewed account/user attribution.
- [Accounts and evidence](/docs/accounts) — record terms, understand health and refresh sources.
- [Portfolio health over time](https://github.com/just-every/run-buoy/blob/main/docs/reports.md#portfolio-health-over-time) — compare weekly UTC cutoffs, distinguish missing history from a zero count and reconcile the CSV.
- [Playbooks](/docs/playbooks) — prepare, approve and complete follow-up work.
- [Renewal decisions](/docs/renewals) — retain the outcome, reason, evidence and approver.
- [Renewals by due date](https://github.com/just-every/run-buoy/blob/main/docs/renewal-retention.md) — check how much carried forward, what increased and which answers are still missing.
- [Agents](/docs/agents) — give an assistant a credential for listing and preparation.
- [Move in](/docs/move-in) — review a Gainsight Company CSV, Planhat Company workbook or account JSON upload, apply it and understand undo.
- [Backup, restore and upgrade](/docs/backups) — save an adapted installation and rehearse recovery in a separate checkout.
- [Update Buoy](/docs/updating) — what a jump over one or many releases changes, asks and closes, and what going back costs.
- [Providers and data flows](/docs/providers) — every provider an installation talks to, what it receives and the terms that govern it.

## One installation, one team

All team members can read the installation’s accounts, unless you give them a role that narrows it. Owners and admins create and refresh accounts, import records, approve proposals and record task completion. Members can read and prepare proposals. The owner alone erases accounts and creates or revokes agent credentials.

Buoy stores human-supplied billing and support snapshots with references to the evidence in your existing systems. It does not fetch those references or move money. It writes to a customer only by a route the owner has set up, with an approved renewal text or a message of a published playbook. An agent’s first renewal message by each route waits for the owner’s yes, unless company policy already names customer messages. Health follows defined evidence rules; it is not a churn prediction.

Buoy is free and open source under the [MIT license](https://github.com/just-every/run-buoy/blob/main/LICENSE). The [repository](https://github.com/just-every/run-buoy) contains the source, command reference and operational details.
