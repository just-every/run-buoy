# Update Buoy

One page for a jump over any number of releases. Find the version you run in
`RELEASE.json`, then take every row below that is newer, from the bottom up.
Each version links to its full notes.

## Before you update

**Before a renewal, recheck accounts flagged for an overdue invoice.** With fictional invoices entered on v0.1.40 (c4319e2b), v0.1.44 (324e6cb9) and v0.1.46 (7a6145bc), an open balance could look overdue simply because a day passed, with no new observation. These findings cover only those three revisions and entered invoices. They tell us nothing about intermediate releases, deployed copies or Stripe.

Start with the nearest notice deadlines and any messages waiting to go out. Check the current invoice, credits, payments allocated to that invoice and open support tickets at their sources before acting. In `buoy.account.inspect`, compare `billing.observedAt` with `billing.dueDate`. If the last observation was on or before the due date, the customer may already have paid. Refresh the evidence and review earlier renewal decisions, approvals, tasks and queued messages with the owner before proceeding.

**Check billing** alone sends no staff alert. Inspect the renewal worklist rows even when the Inbox is quiet. Compare observation dates before saving. Never replace a newer observation with an older one.

The hourly job keeps earlier Inbox entries and mail outcomes. A later reading of the same overdue balance alone creates no new alert. A changed balance, a new risk or a return to risk after a check found it clear can alert the owner again. An older alert may omit the due date, so a correction to that date alone can go unnoticed on the first check. Compare the invoice with the source. If you go back to 0.1.46, its hourly job can alert again for risks already reported. Keep delivery paused while you review them.

**Never run v0.1.44 on live data, even for reads.** See [Going back](#going-back).

**Still running 0.1.31 to 0.1.39?** An earlier yes can finish late and put back a
lasting yes the owner took back. While you still work on that version, check the
[rules for sending](#who-decides) and use **Yes to this one only** for any
message you decide to approve.
On a [health check](#going-back), approve nothing.

1. Tell the owner what will change, from the rows and from
   [Going back](#going-back). Going back is not a way to keep working, so the
   owner has to know that before the update, not after it.
2. Have the owner answer every waiting agent request, prepared answer and import
   plan on the version you run now. Requests the update closes have to be asked again.
3. Pause agents and everything that sends for you. Let every answer already pressed
   show an outcome before you change versions. If one is in doubt, check the renewal
   and the mail service or receiver with the owner. Never press again or resend.
   Stop the app.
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
| [0.1.49](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0149-2026-12-29) | none | Compare the original approvals and signed terms by account, contract and currency. Keep final decisions closed | [Check confirmed changes](/docs/renewals#check-a-rate-corrected-after-approval). A disputed result stays unknown. Recorded decisions leave the open stages. No mail or decision is replayed |
| [0.1.48](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0148-2026-12-29) | none | Reconcile earlier notices by account, contract and currency with the original terms and billing records. [Check the weekly switch before importing](/docs/agents#check-weekly-staff-mail-before-importing) | The list and weekly mail use UTC billing dates. Deadlines and delivery stay local. Agents can check the saved switch even with no rows. No mail is replayed |
| [0.1.47](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0147-2026-12-27) | none | [Recheck entered invoices](#before-you-update) and any queued work. A balance observed after the due day shows arrears only as of that observation | No automatic outreach. An earlier open balance stays on the worklist as **Check billing** after the due day without raising priority by itself. With no other risk, standard health becomes **Unknown** and the runway shows the projected change before renewal |
| [0.1.46](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0146-2026-12-27) | none | Keep the applied group, its size, selected UTC dates and download date with each [weekly health CSV](https://github.com/just-every/run-buoy/blob/main/docs/reports.md#portfolio-health-over-time). It still holds only dates and counts | Nothing starts by itself. One of four now fills a quarter of a bar in every range. The guide header still overflows by 20 pixels at 320 pixels wide |
| [0.1.45](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0145-2026-12-27) | none | Note the open renewals, the forecast and the [renewals by due date](https://github.com/just-every/run-buoy/blob/main/docs/renewal-retention.md). **Do not go back to 0.1.44 on live data**: see [Going back](#going-back) | Nothing starts by itself. Where a paper corrected recorded terms, renewals, forecasts, last notice days and past periods can change, because each answer now counts once, with the terms it was given for. A renewal that was put off returns to the list of work, and [its final answer can be recorded](/docs/renewals#finish-a-deferred-contract-renewal). Until then the forecast shows it once, in the corrected month, at the corrected price |
| [0.1.44](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0144-2026-12-25) | none | none | Nothing starts by itself. When the result of a message could not be saved, agents and pages now say that it may have been sent. Look in your mail service before anybody writes to that customer again |
| [0.1.43](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0143-2026-12-25) | none | Before you ever go back, the owner takes two new fields out of the saved texts: see [Going back](#going-back) | Nothing starts by itself. When several prepared renewals wait, the owner or an administrator can read them on [one page](/docs/renewals#approve-several-in-one-go) and approve those they tick. A customer message can state the offered quantities and the price until now |
| [0.1.42](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0142-2026-12-25) | none | Tell your colleagues that the weekly mail can name more customers. After the update, record the notice period of each contract it names from the signed order. If you moved from Planhat before, compare the notice periods of customers with more than one licence | **The weekly mail also names contracts that end without a day to give notice**, [once each](/docs/renewals#hear-of-the-last-days-to-give-notice). A failed read of Stripe billing asks you to reconnect only when the next one fails too. A colleague can finish work that came over in a move, and the steps of a renewal. A permission for a message is refused where somebody at the customer pressed stop |
| [0.1.41](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0141-2026-12-25) | none | After the update, the owner looks once at [AI settings](https://github.com/just-every/run-buoy/blob/main/docs/ai-schedules.md#when-agents-are-paused-or-stopped), above all if agents are paused or the Business link was stopped | Pause and Stop now also hold Buoy’s own AI, playbook webhooks and onboarding follow-up. After Resume, the latest missed daily question is asked once |
| [0.1.40](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0140-2026-12-24) | none | Let every yes that was already pressed show an outcome first. After the update, the owner looks once at **Goes out without asking you** on **Agents** | A lasting yes that was taken back no longer returns when an earlier yes finishes late. One that already came back stays until the owner takes it back. Company policy can still let the next message go, see [after a take-back](https://github.com/just-every/run-buoy/blob/main/docs/agent-door.md#after-a-lasting-yes-is-taken-back) |
| [0.1.39](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0139-2026-12-24) | none | Check open requests on the account before acting on an old notice. The active owner can also receive signals by staff email or digest | Clearer wording only. A stop withdraws the request on that message. Separate requests stay open and all stops stay in force |
| [0.1.38](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0138-2026-12-24) | 0108 | One consent reaches further: see [Rights](#rights). After the update, an owner or admin goes once through **Customers who asked you to get in touch** in the Inbox | Outstanding replies appear even on unassigned accounts. Review earlier staff-recorded replies too. A stop on the message supersedes its reply. Nobody is assigned and no customer is contacted |
| [0.1.37](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0137-2026-12-24) | 0105, 0106, 0107 | Tell your colleagues that a mail will come. If you want none, set **Weekly mail about last notice days** to off before 8 am, under **Task reminders and cover** | **Buoy mails each colleague the last notice days of their own customers, every week.** The first mail also holds days that went by while the terms still run, [up to 100 in all](/docs/renewals#hear-of-the-last-days-to-give-notice). One other person at a customer can get a second message, with a new permission and a yes of its own. A stop given to a message that was sent before 0.1.27 now also holds that person at every other customer. A mail relay is told these stops too |
| [0.1.36](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0136-2026-12-24) | none | After the update, go through **Look once** in its notes with the owner: records made before it are not changed for you | Corrections only. Customers who can sign in leave every list of colleagues and can be given no work. Profiles that do not cover amounts no longer see currency fields in your own objects. An agent’s correction that would end other agreed terms counts as a commitment, so your policy can hold it. Erasing a person also takes them out of the record from a previous product |
| [0.1.35](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0135-2026-12-23) | 0104 | One consent reaches further: see [Rights](#rights). After the first hour, answer what stands under **Sums in doubt** in the forecast | A contract and a subscription that are one agreement count once, and each currency has its own totals, so forecasts can change. A renewal opens 30 days before its last notice day. A colleague named in a sheet gets their customers within an hour of the first sign-in |
| [0.1.34](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0134-2026-12-23) | none | With a mail relay: first lift the stop of anyone who asked for mail again. The relay keeps every stop for good | Stops from your other tools count here. Reminders, notices, digests and surveys are held for people who said stop |
| [0.1.33](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0133-2026-12-23) | none | Two consents reach further: see [Rights](#rights) | The agent’s working list has a new order: a notice day within seven days comes first |
| [0.1.32](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0132-2026-12-23) | none | Three consents reach further: see [Rights](#rights). Save again any offer made before | Double renewals left by a correction are joined. Forecasts and past periods can change. Steps of a renewal remind the colleague who has them |
| [0.1.31](https://github.com/just-every/run-buoy/blob/main/CHANGELOG.md#0131-2026-12-22) | 0103 | A yes given before the update to account details, terms, outcomes or customer messages does nothing. Ask again with a new key | If policy lets agents act in general and has no rule for customer messages, the first letter of each kind waits for the owner, even if the agent wrote by itself before. See [Who decides](#who-decides). Running terms count until new ones start, so yearly revenue and past periods can change |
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
  `account.contract` also lets an agent say whether a contract and a subscription are one
  agreement (0.1.35). The task consent also lets an agent record that a customer who asked for
  contact was answered, and the consents for the list of renewals and for one account also show
  who asked (0.1.38). None of them lets an agent write to anyone.
- A lasting yes to first customer messages does not cover a second one (0.1.37).
  Check the rule and any lasting yes for that kind separately.

## Who decides

On **Agents**, check **Sending outside the company**. A narrower rule for one app
or agent wins, even for the first letter or the first one after a take-back.

- **Allow** and **Allow, then review** let the message go without asking.
- **Ask first** waits for whoever the rule names. **Block** refuses the message.
- If policy lets agents act in general and no rule names customer messages, the
  owner decides each time unless a lasting yes for that kind stands. A waiting
  request stays open after a take-back. Saying yes to later ones on it gives a
  new lasting yes.

To have later messages wait, the owner sets **Sending outside the company** to
**Ask first** before taking back the lasting yes. Check narrower rules too.
Keep every block and stricter rule.
A message already approved can still go once if allowed. One accepted for
delivery cannot be recalled.

Messages of a published play have their own stop. Stop the run or turn off
playbook messages under **Renewals, Customer messages**.

## After the update

1. Compare the number of customers, yearly revenue and open renewals with what you noted
   before. A changed figure should have a reason in the rows for 0.1.31, 0.1.32, 0.1.35 or 0.1.45.
   Where Buoy names a duplicate or conflicting decisions, check the original approvals. Delete nothing.
2. Before agents start again, the owner checks **Goes out without asking you**,
   waiting requests and the [rules for sending](#who-decides) on **Agents**, then
   any unknown outcomes under **Renewals, Customer messages**. Take back any
   lasting yes that should not be there. Updating does not remove one that already came back.
3. Have the agent ask again for each request the update closed.
4. Have the agent read `buoy.stops.read` and carry stops between your tools. A number in
   `address_unknown` counts stops Buoy holds without an address to name. One person can
   have left more than one.
5. In **Portfolio health over time**, apply two ranges that share a week. Check **Applied filters**
   each time. With the same accounts and the same inclusive UTC dates for that row, the chart,
   table and CSV should agree on all five counts. They should total the group size. A partial
   week ends on the last selected day. Check current access and segment membership before
   comparing an older file.

## Going back

**From 0.1.49 to 0.1.48.** Follow [hosted recovery](/docs/backups#hosted-upgrades-and-recovery).
Pause agents, schedules, consumers and delivery. Let running work settle.
Return the whole signed v0.1.48 with its own source lock, app, site and release
files on the same paused current store. Keep 0108 applied and every record.
The account can offer another final decision. Conflicting approvals can count
as losses and a corrected rate can inflate growth again. Keep work paused.
Reconcile the originals by account, contract and currency. Check the saved
weekly notice setting. Keep any import hold. Restore no backup, approve
nothing again and replay no work or mail.

**From 0.1.48 to 0.1.47.** Follow [hosted recovery](/docs/backups#hosted-upgrades-and-recovery).
Pause agents, schedules, consumers and delivery and let running work settle.
Return the whole signed v0.1.47 with its own source lock, app, site and release
files on the same paused store. Keep 0108 applied and all records. Restore no
backup and replay nothing. A currency can disappear from a notice again, and
agents lose the switch evidence. Keep work paused. Check the saved switch with
the owner and match each account, contract and currency to the originals.
Never run v0.1.44 on live data, even for reads.

**From 0.1.47 to 0.1.46.** Follow [hosted recovery](/docs/backups#hosted-upgrades-and-recovery).
Pause agents, schedules, consumers and delivery and let running work settle.
Return the app, site, release files and source lock together to the original signed
v0.1.46 on the same paused store. Keep 0108 applied and all records, approvals,
stops, queues, receipts and audit history intact. Restore no backup and replay no work.
The invoice fault returns. A day passing can again make an earlier open balance look
overdue. Keep work paused while you recheck the source and review pending actions.
Never run v0.1.44 on live data, even for reads.

**From 0.1.46 to 0.1.45.** Follow [hosted recovery](/docs/backups#hosted-upgrades-and-recovery).
Pause agents, schedules, consumers and delivery and let running work settle. Return the app,
site, release files and source lock together to signed v0.1.45 on the same paused store.
Keep 0108 applied and all records intact. Restore no backup and replay no work. The largest
band count in the range fills a bar again, so one of four can look full or half full.
Check the group yourself and compare both UTC dates and the five counts in the table and CSV
before resuming. **Stop at 0.1.45 on live data.**

**From 0.1.45 to 0.1.44: not on live data.** Version 0.1.44 can open a second renewal for corrected
terms that already have an answer. **Opening a staff page is enough**, and so are a save or the hourly
job. The second renewals stay after you return to 0.1.45. They do not count twice there, but 0.1.44
itself reports wrong figures and takes a second answer, and then neither answer counts. An offer saved
on 0.1.45 is not on the second renewal. If something is wrong, pause agents, schedules and delivery,
keep 0.1.45 and your data as they are, and wait for a corrected version. To look at 0.1.44, use a [separate restored copy](/docs/backups#rehearse-a-source-upgrade)
without schedules, delivery or connections, and throw it away. Never bring that copy back. The steps below
for older versions apply only to such a copy once you have run 0.1.45.

**From 0.1.44 to 0.1.43.** This works on the same data. There, an answer such as "nothing was sent" or
"The record no longer accepts this change" can come after a message that did leave. Look in your mail
service before you write again.

**From 0.1.43 to 0.1.42.** This works on the same data, with 0108 applied. **First, while 0.1.43 still
runs**, the owner opens **Renewals, Customer messages**, takes `{{offer.quantities}}` and
`{{offer.priceBefore}}` out of the check-in and the review text and saves, or turns both boxes off.
Version 0.1.42 cannot fill them in and sends the word `undefined` to the customer. The page that
approves several renewals is not there. What was approved on it stays recorded, and what waits is
approved on each renewal. After you update again, nothing is recorded or sent twice.

**From 0.1.42 to 0.1.41.** This works on the same data, with 0108 applied. No mail names
contracts that simply end there, and Stripe billing asks to reconnect after one failed read,
once for each customer. Only an owner or administrator can finish work that came over in a move.
A prepared renewal outcome is lost when a colleague named in a move first signs in: approve
it before. Prepare no move there, because its plan does not name what it leaves out.
After you update again, no contract is named a second time.

**From 0.1.41 to 0.1.40.** This works on the same data, with 0108 applied. It brings back the
fault that Pause under **Agents** and Pause or Stop in the Business do not hold Buoy’s own AI.
First choose **Pause all agents** under **Audit**. That switch also holds the AI on 0.1.40. Clear it
only on 0.1.41. A daily question that waited is not taken up on 0.1.40.

**Go back further only for an isolated health check.** Going back to signed 0.1.39
also brings the fault with lasting yeses back. Follow [hosted recovery](/docs/backups#hosted-upgrades-and-recovery)
for a deployed copy.

1. On the fixed version, pause agents, jobs, queues and delivery. Isolate incoming
   calls, retries and callbacks. Let pressed answers finish. The owner sets
   **Ask first** as [above](#who-decides), keeps stricter rules and takes back
   every lasting yes. Stop all writers.
2. Undo code, documentation, release metadata and source lock together. Keep the
   same frozen stores with 0108 applied. **Approve nothing, even once. Load no
   export and send nothing.** Never rewind, replay or resend.
3. Return to compatible code still paused. With the owner, compare lasting yeses,
   open requests, answers, stops and authority. Reconcile any work whose outcome
   is in doubt before you resume.

The backup is for [separate recovery](/docs/backups), never for this check.
Restoring loses later letters, answers, stops, terms and approvals. A local
archive also brings no sign-ins and no agent requests back.

### What older versions miss

- Before 0.1.45, a staff page, a save or the hourly job can open a second renewal for corrected terms
  that already have an answer. Open such a version only on a copy you throw away.
- Turn off both boxes under **Renewals, Customer messages** and stop the receivers first.
  Before 0.1.27, Buoy does not know a stop from another tool, a move or a relay, and
  **writes to those people**. Before 0.1.31 an agent’s first letter can leave without asking.
- Before 0.1.43, Buoy cannot fill in `{{offer.quantities}}` and `{{offer.priceBefore}}` and **sends the
  word `undefined` in their place**. The owner takes both out of the saved texts, or turns both boxes off, before
  going back. The page that approves several renewals is not there either.
- **Agents stop when you go back to a version before 0.1.24.** Calls return
  `policy_stale` until the owner saves the company policy again. Leave them stopped.
- Version 0.1.38 reads the same requests and stops as 0.1.39. Its older notices and permission errors can suggest contact after withdrawal. Use only the [current list](/docs/renewals#answer-a-customer-who-asks-for-contact).
- Before 0.1.38, only an active owner of the account hears that a customer asked for contact, and
  nothing shows what was done. Answer the list before you go back. Only replies still outstanding
  appear after you update again.
- Before 0.1.37, Buoy mails nobody about a last notice day. Check the renewals before
  you go back. The switch for that mail returns to on when the old version saves the reminder times, so look at it after you update again.
- Before 0.1.36, none of its corrections are there: give no work, correct no terms, erase
  nobody and withdraw no access on the old version.
- Before 0.1.35, a subscription counts beside its contract again: do not use the forecast.
- Terms that have not started yet show a yearly revenue of 0 before 0.1.31, and a price for a
  whole term reads as a yearly one.
- Do not answer waiting requests, approve imports or save moved customers there.

## Only the owner can do this

Save the policy, grant or take back consents, answer requests and first letters, lift
a stop, turn on customer mail, and decide to restore a backup.
