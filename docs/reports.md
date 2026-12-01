# Saved reports and dashboards

Open **Reports** from Buoy's navigation. An owner, administrator or explicitly assigned report author can build an
account report, choose filters, group by a current field, and select sum,
average or count. Add an optional calculated column using the same plain formula
language as account fields. The report displays its formula, each matching
account's inputs and an explanation. Missing or invalid inputs remain unavailable;
they never silently become zero. Native ARR and MRR retain their currency and
minor units, with separate totals per currency.

A saved report is a live definition, not a historical copy. Current segment
membership filters the cohort before calculations, grouping, charting and CSV.
The CSV uses the same calculation as the screen and guards text cells against
spreadsheet formula interpretation. A bar chart always includes a text table.

## Shared causes of portfolio risk

In an account's support observation, record the **Active defect IDs** as a
comma-separated list. For an account API request or import, use the optional
`support.defectIds` array with the same issue IDs, such as `BUG-42`. Use the
same case on every affected account and keep each account's own ticket or
snapshot reference in **Source reference**. Update the observation when its
active defects change.

Open **Reports → Shared causes of portfolio risk** to see each defect recorded
on two or more accounts you can read. Each account counts once per defect.
The report sums current ARR separately in each recorded currency and counts
accounts whose ARR is missing or outside your commercial permissions. Open a
support citation to see the exact retained observation. The report includes
stale observations and labels them using the installation's support staleness
setting. A citation still opens the same observation after a support refresh
while you retain account access.

The same report is available at `GET /api/buoy/reports/shared-risk`. Its
`arrMinor` totals are decimal strings representing exact whole minor units.

## Saved definitions and sharing

Use **Start from a dashboard** to explicitly choose **Current portfolio health
distribution** or **Current CSM book size**, then choose all permitted accounts
or a current segment. **Create private starter** saves one private dashboard and
its editable account-count report. Health distribution groups by the current
health band, including unknown; book size groups by the current assigned CSM,
including unassigned accounts. Empty cohorts produce an empty chart, table and
CSV rather than invented groups. Both starters reevaluate membership, ownership
and source evidence on each read. They describe current evidence, not historical
trends or predictions. No role share, schedule or outbound delivery is created.

Open **Portfolio health over time** under **Prebuilt dashboards** to see weekly
health-band counts from retained scorecards. The default range is the last 28
UTC dates, including today. You can select an inclusive range of up to 366 days
and optionally filter it by a current segment.

Weeks run Monday through Sunday in UTC, clipped to the selected dates. Each
week uses the last scorecard retained through that week's selected end date,
including a scorecard from before the range if it was still the latest one.
The chart, table and CSV all distinguish an explicitly recorded **Unknown**
band from **Missing history**. These are observations with no churn prediction.
Each read uses current account permissions and current segment membership.
CSMs see their own book, managers with team export see their team's accounts,
and report-only viewers see the accounts they are currently authorized to read.
Each CSV download records a data export in the audit log.

Dashboards collect saved reports. Explicit role sharing applies separately to the
dashboard and its reports. Sharing a definition grants no account or commercial
permission. Assigned profiles receive only their current permitted account
fields; a report requiring another field is unavailable to that profile. Current
account-book transfers take effect on the next read. Read-only viewers cannot
edit either definition through the UI or API. Definition writes require the
current revision and an authenticated same-origin request and leave an audit row.

Report and dashboard shares are installation-local authority excluded from
backups, alongside role assignments. A fresh owner can read restored definitions
and explicitly share them again. An identity-specific saved filter follows the
account's erasure custody; a general report reevaluates the remaining accounts.

Owners and administrators assign report authors through **Roles** in Settings.
Choose **Author reports and dashboards** in a custom profile, together with
account-read and report-export permissions. Existing default staff profiles gain
no author permission automatically. Authors create private definitions and edit
only definitions they created; native owners and administrators can maintain all
definitions. A role share grants view access, including when the viewer is another
author, and never grants edit access. Author permission does not grant account
edits, configuration access or any delivery authority.

Assigned authors use the current native account field allowlist, current record
scope and current commercial permissions. When exact commercial rights are absent,
account counts and health-band reports remain available while monetary fields,
filters and formulas are unavailable. Changing book ownership or field rights
affects the next read and export. Withdrawing author permission also withdraws
access to private authored definitions; an explicit current role share may still
grant read access. An identity filter retains its erasure linkage after an account
leaves the author’s book, including after a later definition edit. Restored role
assignments and report shares remain inactive.

This is a partial implementation of REPORT-002. Other object kinds, the rest of
the prebuilt dashboard catalog beyond the two starters and portfolio health trend,
engagement and onboarding measures, delegated access to fields outside the native
account allowlist and scheduled email or
Slack delivery remain required. Creating a report never sends anything. RL-105
requires explicitly assigned author rights under ROLE-001; assigned authors can
now create native account reports within their current account and field scope. Explicit role
sharing never broadens the viewer's existing field or record authority. Delivery
stays disabled until its own delivery clause and approved destinations ship.
