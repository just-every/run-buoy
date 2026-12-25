# Playbooks

A prepared follow-up for an at-risk account waits for a person to approve it.
For a private task under company policy, use [delegated task creation](/docs/agents#create-a-private-follow-up).
Existing proposals stay on their original approval path.

For signed enrollment, see [Signed playbooks](/docs/agents#signed-playbooks).
The installation owner enables `agentAudience` for staff publications.
The company may separately delegate [manual private task publication](/docs/agents#signed-playbooks)
for one assigned account and an exact segment revision. These versions
require signed enrollment and advance. The signed run
requires a fresh decision at every step, including after a wait. Open
**Multi-step playbooks** and select **Stop this run** to end it even when
agent access is disabled. Staff enrollment keeps the ordinary behavior below.

## Prepare the action

1. Open an account with **At risk** health and review the named invoice or support evidence.
2. In **Prepare a playbook**, enter the **Task title** and **Task due date**.
3. Select **Prepare playbook**.

Preparation saves a proposal with the account revision, retained source snapshot, preparer and preparation time. It does not create a task or send a message. Owners, admins and members can prepare proposals; a scoped agent can also prepare one through the [agent commands](/docs/agents).

Buoy requires a defined at-risk signal to prepare a playbook. If the account has **Healthy** or **Unknown** health, first review whether the current recorded evidence supports the action.

## Review and approve

An owner or admin opens **Proposals awaiting review and approval history**. Review the action, due date and **Proposal audit**, including its evidence snapshot. Select **Approve and create task** when the proposal is ready.

Approval records who approved and when, then creates one task under **Follow-up tasks**. Repeating approval for the same approved proposal does not create another task. Separate preparations are separate drafts; review which one you intend to approve.

## Owners, reminders and cover

Each task has an owner, a due date, a priority (low, medium, high or urgent) and a type (risk, onboarding, adoption, renewal, expansion or general). When preparing, you can choose the **Task owner**; otherwise the account owner at approval owns it, and with no account owner, the person who approved it.

An owner or admin sets each account's owner under **Account owner**. Choosing a new owner moves the account's open tasks that the previous owner held; tasks someone else owns stay with them.

An owner or admin opens **Accounts**, then **Task reminders and cover**, and sets:

- **Remind this many days before** (1 to 30, default 1). The person handling a task gets one reminder within that many days before the due date and one on the due date.
- **Escalate this many days overdue** (1 to 30, default 1). Once a task is still open that many days after its due date, it escalates once to its owner's manager, or to the owner of this installation when no manager is named.
- **Time zone for task dates**, an IANA name such as `America/Chicago`. Due dates, away periods and reminder days are calendar dates there. Leave it blank for UTC.
- **Their manager** for each person, and an **away period** with a **named cover**. On every day from **Away from** through **Away through**, the cover handles the away person's open tasks and receives their reminders. The tasks are back with their owner the day after. Away periods for one person cannot overlap.

Reminders and escalations appear under **Your reminders** for the person they went to, and are sent by email through your [mail provider](/docs/providers). Each one says what the provider reported: accepted, refused or not confirmed, or not sent when no provider is set up. Buoy never reports that an email was delivered or read.

Private delegated tasks appear under **Follow-up tasks** with agent and sponsor attribution. They stay internal even if linked to a plan. They generate no assignment or handover notice, reminder or escalation. Two kinds are a colleague's own work and do remind and escalate: open work brought over from a previous product, and steps of a renewal, before or after the decision. Approved-task outcome reports exclude all of them.

Buoy checks for reminders every hour. Each day's reminders and escalations are recorded and emailed by the first check at or after 8:00 am in the installation's time zone. To see who handles each task on a date, read `GET /api/buoy/tasks?on=YYYY-MM-DD`; without a date it uses today there. Saving reminder timing through the API (`PUT /api/buoy/settings/tasks`) sets all three values, and an absent time zone means UTC.

## Complete the task

Do the follow-up work outside Buoy. Under the open task, enter the **Outcome reason** and **Completion evidence**, such as a reference to meeting notes, and select **Record completion**. The person who has the task today records completion: its owner, or their cover while they are away. An owner or admin can record it for them, and other members can read it. With an [assigned profile](https://github.com/just-every/run-buoy/blob/main/docs/roles.md), that takes a profile that may edit the account and see its full amounts, through `POST /api/buoy/tasks/:id/complete`: the pages of such a profile only list the task. A private task that an agent opened is completed by the agent, an owner or an admin. The two kinds that are a colleague's own work, open work brought over and steps of a renewal, are completed by that colleague too.

Approval and completion are separate records. Approval does not imply a customer was contacted, and marking a task complete does not record a renewal outcome. Use [Renewal decisions](/docs/renewals) to record that outcome.

## When a proposal becomes stale

A proposal belongs to the account revision at preparation. A source refresh, another approval or task completion changes that revision. Buoy refuses approval of a stale proposal and asks you to prepare from the current evidence. Playbook approval also requires the account still to have an at-risk signal.

Review the current account and prepare a new proposal. Earlier approved work and its audit record remain visible.

## Versioned multi-step work (partial automation)

An owner or administrator opens **Multi-step playbooks** on an account. **Publish a playbook** provides a JSON example. Publish it disabled for review, then publish a new enabled version. Every publish has an opaque audit subject, actor and UTC timestamp. Members and agent tokens cannot manage or read these run logs. A CSM with draft permission can review the email drafts for accounts they own. This conservative authority default is pending ct approval; it does not extend agent grants or claim ROLE-001's future field/record scopes.

Each definition names an active staff owner, an enrollment trigger, optional entry and exit rules, a re-enrollment interval (1–365 elapsed UTC days) and a failure threshold (1–500 unresolved failed runs). Definitions have at most 32 steps; an installation can have up to 50 enabled playbooks. Disabling frees a slot and preserves history. Re-enabling requires a free slot. Revising an enabled playbook uses its existing slot. Supported triggers are manual, server-only webhook intake, a matching native rule, segment entry, lifecycle stage entry and an exact calendar-day offset in the installation time zone (UTC until set) before/after renewal or a confirmed recurring contract start. A rule starts an interval on its first matching observation and on each nonmatching-to-matching observation thereafter. Continuous matching does not enroll again. An active run or the re-enrollment interval refuses another enrollment; a refused interval is consumed and is not silently retried later. Rule authoring uses the same current typed account/custom/calculated, related-person/renewal, health, revenue, survey and adoption fields as segments; `GET /api/buoy/playbooks` returns its field catalog. Conditions are evaluated from current evidence, including missing-value behavior, through the same segment evaluator.

The owner/admin enrollment endpoint is `POST /api/buoy/playbooks/:id/enroll` with `accountId` and a unique `operationKey`. Repeating that key for the same playbook/account returns its original run. External webhooks require a separately delegated server-only intake credential; a staff cookie or agent token is not such a grant. A new publish does not rewrite an existing enrollment's definition version, steps, owner or failure threshold. Setting the current definition's `enabled` to false freezes existing runs and refuses even a previously prepared task's approval until enabled again.

For a private task, set `delegated` to `true` on a task step. The run waits for a signed `buoy.task.create` call. Buoy checks the pinned title, run revision and due date computed from the current installation calendar day. The run owner owns the task. A successful call records the task and advances the cursor together. The next ordinary advance processes any subsequent step. Explicit approval steps still wait for staff. Keep automatic webhook steps in separate playbooks.

```json
{
  "id": "check",
  "kind": "task",
  "title": "Review incident notes",
  "dueDays": 2,
  "delegated": true
}
```

Supported steps:

- `task` prepares a proposal by default. An owner/admin reviews and approves the current account evidence through the existing proposal form. `dueDays` is 0–365 installation calendar days from preparation. Repeated approval creates one task. After evidence changes, **Review current inputs** prepares a replacement; the earlier proposal remains in history and cannot be approved.
- `email-draft`: pauses for an owner/admin or a CSM reviewing an account they own. Set `template` to a plain-text `subject` and `body` with merge fields such as `{{account.name}}`, `{{account.renewalDate}}` and `{{contact.name}}`. The template is pinned to the run’s published version. Buoy selects the sole linked contact when there is exactly one. Otherwise choose a contact under **Playbook email drafts** and select **Prepare draft for review**. Edit and copy the subject and body there, then select **Finish draft review** to advance. Selecting a different recipient or changing the contact or account revision requires fresh review. Edits stay on the open page, and the run history records who finished review and when.
- `wait`: waits `seconds` of elapsed UTC time (0–31,536,000) and, optionally, a `rules` condition. `timeoutSeconds` makes an unmet condition fail. The first persisted deadline survives later observations. Successful native API mutations and hourly cron advance ready work; source intake and Business-import doors are observed by cron; exact wall-clock wakeup is not promised.
- `branch`: evaluates `rules`, retaining the compared inputs and selected branch. `next` and `otherwise` are zero-based indices strictly after this step. An index equal to the step count finishes the run. Cycles and unsupported fields/operators are refused.
- `fields`: proposes 1–20 explicitly named writable account custom field values. The owner/admin sees old/new values and approves with evidence against the current account revision. Unrelated manual values are retained; typed validation, field history, dependent rollups and the step receipt commit atomically. Derived fields cannot be assigned. Health and segments recalculate before the next step. This is a human-approved change, not autonomous field mutation.
- `playbook`: pauses for explicit owner/admin approval to start `playbookId`. Publishing pins `playbookVersion` (the current child version unless an existing one is explicitly chosen). Starting the child, its parent/step provenance and the parent step receipt commit atomically. A repeat cannot start another child; the child retains its own entry, owner, re-enrollment limits, steps, approvals, exit criteria and enabled switch. Starting is the completed parent action; the independent child may continue after the parent completes/exits. Disabling the child blocks the start until re-enabled. A later child publish does not expand a previously reviewed parent version. Direct self-starts are refused.
- `approval`: pauses for an owner/admin's evidence reference. Account changes invalidate approval until the person explicitly reviews current inputs.
- `webhook`: posts a delivery ID and the enrolled account, playbook, version, run and step IDs to the installation's configured endpoint. An owner publishes the exact endpoint in the playbook version. See [Outbound webhook delivery](#outbound-webhook-delivery).
- `external`: pauses for an owner/admin to perform work outside Buoy, then record `succeeded` or `failed` and an evidence reference. `channel` is `email`, `slack` or `webhook`. Buoy stores an unverified human report. Use an opaque reference for evidence and keep credentials and customer message contents out of the record.

Entry criteria apply at enrollment. Exit criteria are checked before every advance, including failed/waiting steps and before approval; meeting them exits without executing remaining work. Previously approved tasks and earlier receipts remain history. Manual approval and every task still require the current account revision, and task proposals retain hierarchy and aggregate-health input fences. Disabling a playbook freezes exit checks as well as work.

The run log lists version, cursor, wait deadline, attempts, compared rule inputs, task proposal IDs, results, errors and UTC timestamps. Its account timeline links every recorded step back to this section. **Retry failed step** requires a current run revision and active owner. It increases only that step's attempt; completed tasks, earlier approvals and successful receipts are not replayed. For external work it returns to **Record external-work result**; it never repeats the real external request itself. An inactive run owner can be replaced explicitly during retry.

A version's threshold counts currently unresolved failed enrollments. Crossing it creates one in-app signal per active owner/admin and queues one single-recipient internal email through their existing notification preferences/provider. Further failures in that episode add no duplicate. When the count falls below the threshold the episode closes; a later crossing creates another. Provider acceptance/refusal/unconfirmed labels retain their existing meaning. Slack threshold delivery is unavailable.

**Start run outcome tracking** attaches this enrollment to the existing PLAY-004 outcome report with a current segment ID, a healthy/new-renewed outcome and 1–365 UTC-day window. The enrolled account must have an unsatisfied baseline. Other eligible segment members form a frozen observational comparison cohort. Reports, first evidence/timing, deadline, CSV and erasure use the existing outcome engine. Multiple runs can be attached through `POST /api/buoy/outcomes` using `runIds` instead of `taskIds`; choose one enrollment per account. Account erasure removes its runs, detailed inputs/results and cohort rows. Definition publish audits survive with opaque subjects. Archives include definitions, versions, run history, attempts and outcome links; restoration gives no new authority to a former owner.

PLAY-001 still tracks automatic email, Slack, Teams and Crank delivery and onboarding/general event triggers. PLAY-003 still tracks Slack threshold delivery, unified connector/journey run logging and complete connector retry/threshold integration.

### Outbound webhook delivery

Set `BUOY_PLAYBOOK_WEBHOOK_URL` in the owner deploy environment or in the local checkout's `.dev.vars`. Use a dedicated endpoint that your company operates or has approved for the identifiers it receives. Use HTTPS with no credentials, query or fragment. Local development also accepts HTTP on loopback.

In **Publish a playbook**, an installation owner adds the step below with the exact configured URL and publishes the reviewed definition. A webhook step runs when its cursor is reached in an enabled playbook, the publishing owner and run owner are still active, and agents are neither paused nor stopped, here or in your Business. Otherwise the step waits, see [when agents are paused or stopped](https://github.com/just-every/run-buoy/blob/main/docs/ai-schedules.md#when-agents-are-paused-or-stopped). Setting `enabled` to false freezes existing runs even if the endpoint has changed. Restored history retains the original endpoint and attempts. A destination owner must publish a new version for future enrollments.

```json
{"id":"notify","kind":"webhook","title":"Notify the receiver","url":"https://receiver.example.com/buoy"}
```

The POST has JSON fields `deliveryId`, `playbookId`, `versionId`, `runId`, `stepId` and `accountId`. The `Idempotency-Key` header matches `deliveryId`. Have the receiver deduplicate by delivery ID and return a 2xx response for a successfully handled repeat. Buoy records the HTTP status without retaining the response body, follows no redirect, and waits up to five seconds for a response. A timeout, network error or interrupted attempt has an unconfirmed outcome.

Use the delivery ID in **Multi-step playbooks** to check the receiver after a failed or unconfirmed attempt. If the receiver can safely accept that ID again, enter an evidence reference and select **Retry failed step**. The retry uses the same address, body and delivery ID. If the receiver already applied the delivery, enter its evidence reference and select **Record delivery reported by receiver** to continue the run. Buoy labels this as an unverified report. Prior task approvals and completed steps remain in the run history.

### Server-only webhook enrollment

Set `trigger` to `{"kind":"webhook"}` and publish it enabled. The owner issues `POST /api/buoy/playbooks/:id/credentials` with `{"accountIds":["an-explicit-account-id"]}`. This returns a secret once; keep it on your authenticated server, never in browser code. `GET` on that credential collection shows only IDs, allowed accounts, version, creation/revocation and last-use instants. The owner can revoke one credential by ID.

```http
DELETE /api/buoy/playbooks/:id/credentials/:credentialId
```

The server sends `POST /api/buoy/playbooks/intake/:id` with `Authorization: Bearer <the-secret>` and a JSON object containing `accountId` and a stable source `operationKey` (at most 80 characters). Do not send an Origin or browser Fetch Metadata header. There is no payload-to-field mapping and no account read or approval right. Only the listed accounts and the published version for which the credential was issued can enroll. Publishing a new version, disabling the definition, revoking the credential or removing the issuing owner's active owner role stops further intake. The final enrollment transaction rechecks the grant. One credential allows 60 requests per UTC minute, including malformed and replayed requests; exceeding it returns 429 and Retry-After. A successful replay returns the original run; the re-enrollment interval still applies to another source operation key. Runs wait at sensitive-step approval as usual. Account erasure removes that account from every allowlist and revokes an empty grant. Credential material and intake rate reservations are excluded from archives; restoring history never restores this delegation. The owner must review and issue a fresh grant after restore.

The intake credential delegates only the named version and accounts to the server relay. An enrollment can run an outbound webhook already approved in that version. Revocation applies immediately to new intake requests.
