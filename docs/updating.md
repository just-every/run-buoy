# Update Buoy

One page for a jump over any number of releases. Find the version you run in
`RELEASE.json`, then take every row below that is newer, from the bottom up.
Each version links to its full notes.

## Before you update

1. Tell the owner what will change, from the rows and from
   [Going back](#going-back). Going back is not a way to keep working, so the
   owner has to know that before the update, not after it.
2. Have the owner answer every waiting agent request, prepared answer and import
   plan on the version you run now. Requests the update closes have to be asked again.
3. Stop the app, the agents and everything that sends for you.
4. Make the backup **with the old checkout, before you merge**:
   `rer dev --stop`, then `rer export --output exports/before-update.rer`.
   An export from the updated checkout first applies the new migrations to your
   data, and the version you came from then refuses that archive.
   For a deployed copy, [export its database](/docs/backups#back-up-the-deployed-database-before-an-update).
5. Merge the release tag, install and build. Rehearse on a
   [restored copy](/docs/backups#rehearse-a-source-upgrade), then update the real one under the
   [hosted rules](/docs/backups#hosted-upgrades-and-recovery). Let `rer` apply the
   missing migrations. It runs them all in order and also adds tables of shared parts that are
   not in `migrations/core`. The app does not work without those.

## What each version changes

| Newer than yours | Migrations | Do or know before | What starts, stops or asks by itself |
| --- | --- | --- | --- |
| After 0.1.34 | 0104 | Nothing | A stop given to a message that was sent before 0.1.27 now also holds that person at every other customer. A mail relay is told these stops too |
| [0.1.34](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0134-2026-12-23) | none | With a mail relay: first lift the stop of anyone who asked for mail again. The relay keeps every stop for good | Stops from your other tools count here. Reminders, notices, digests and surveys are held for people who said stop |
| [0.1.33](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0133-2026-12-23) | none | Two consents reach further: see [Rights](#rights) | The agent’s working list has a new order: a notice day within seven days comes first |
| [0.1.32](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0132-2026-12-23) | none | Three consents reach further: see [Rights](#rights). Save again any offer made before | Double renewals left by a correction are joined. Forecasts and past periods can change. Steps of a renewal remind the colleague who has them |
| [0.1.31](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0131-2026-12-22) | 0103 | A yes given before the update to account details, terms, outcomes or customer messages does nothing. Ask again with a new key | **An agent’s first letter of each kind waits for the owner**, also if it wrote by itself before. Messages of a published play do not. Running terms count until new ones start, so yearly revenue and past periods can change |
| [0.1.30](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0130-2026-12-22) | none | Review segments and rules that match a likely forecast or person-confirmed terms | New renewals are not judged until somebody sets a forecast |
| [0.1.29](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0129-2026-12-22) | none | Requests already waiting keep their short deadline | A new request waits 30 days, or as long as your policy says. Agent keys can last up to 24 hours |
| [0.1.28](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0128-2026-12-22) | none | Nothing | An agent can prepare a move from another product, once granted |
| [0.1.27](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0127-2026-12-22) | 0101, 0102 | Nothing | Buoy can send customer messages by its own mail service. It is off until the owner turns it on |
| [0.1.26](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0126-2026-12-22) | none | Nothing | An agent can record a renewal outcome, once granted. That cannot be undone |
| [0.1.25](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0125-2026-12-21) | none | Nothing | An action that lost its result is marked as uncertain. Do not repeat it |
| [0.1.24](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0124-2026-12-21) | 0099, 0100 | **Every request of a Business agent that waits from before this version is closed.** Answer it first, or have the agent ask again with a new key | A request ends when the key or consent behind it ends |
| [0.1.23](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0123-2026-12-21) | 0098 | Nothing | An agent can publish plays with waits, once granted |
| [0.1.22](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0122-2026-12-21) | none | Nothing | Nothing |

Coming from before 0.1.21, read the older sections of the
[changelog](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md) as well.

## Rights

Sign-ins, agent consents, keys and shared customer pages stay valid. List each agent’s tools again.

- No existing grant gains a new scope. Allow what you want used on **Agents** or in your
  Business: `stops:read` and `stops:write` (0.1.34), `import.plan` and `import.read` (0.1.28),
  `renewal.record` (0.1.26), `playbook.publish_private_waits` (0.1.23).
- These consents reach further than when they were given. Take one back if you do not want that:
  `renewal.record` also records that an offer went out, the task consent also covers steps
  of any renewal, and a lasting yes to customer messages also covers customers with a saved offer
  (0.1.32). The account consent also gives a customer without an owner to the person who
  consented, and the import consent also covers people, prices and requests for no mail (0.1.33).

## After the update

1. Compare the number of customers, yearly revenue and open renewals with what you noted
   before. A changed figure should have a reason in the rows for 0.1.31 or 0.1.32.
2. Have the agent ask again for each request the update closed.
3. The owner answers the first letter of each kind: this one, or also later ones like it.
4. Have the agent read `buoy.stops.read` and carry stops between your tools. A number in
   `address_unknown` is people Buoy holds without an address to name.

## Going back

Going back over several releases is only for a health check that sends nothing.
To work on the old version again, restore the backup made before the update.
That loses everything recorded since: letters, answers, stops, terms and approvals.
A local archive also brings no sign-ins and no agent requests back.

If the old version runs on the updated data, even for a short time:

- Turn off both boxes under **Renewals, Customer messages** and stop the receivers first.
  Before 0.1.27, Buoy does not know a stop from another tool, a move or a relay, and
  **writes to those people**. Before 0.1.31 an agent’s first letter leaves without asking.
- Agent calls are refused at first when you return to a version before 0.1.24. The old version
  answers `policy_stale` until the owner saves the policy in your Business once more.
- Terms that have not started yet show a yearly revenue of 0 before 0.1.31, and a price for a
  whole term reads as a yearly one.
- Do not answer waiting requests, approve imports or save moved customers there.

When you update again, the figures and stops recorded in between are read as before.

## Only the owner can do this

Save the policy, grant or take back consents, answer requests and first letters, lift
a stop, turn on customer mail, and decide to restore a backup.
