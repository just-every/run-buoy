# Custom account fields

Open **Fields** in the signed-in app. Owners and admins create or edit a field by
saving its stable key; members read using the account access that already applies.
Define text, finite number, date, boolean, picklist, multi-select, currency or formula
fields. Currency values are `{ "currency": "USD", "amountMinor": 1800000 }`:
amounts stay in that currency's integer minor units. No conversion is implicit.

Record manual values as a JSON object and name the source record. Omitted keys
are explicitly cleared. A formula is read-only. Preview a definition against real
accounts before saving; the preview changes no definition, value or history.
The screen displays ten accounts from the preview; the HTTP response covers the
whole current portfolio. Re-saving a key edits its label, choices or formula;
changing its type requires a new key. A choice in use cannot be removed.

## Record a category on a new account

Define the picklist once in **Fields**. Create the account in **Accounts** and then
follow **Custom field values** on its account page. Under **Edit field values**,
add the picklist key and its exact choice to the prefilled JSON object and cite
the record that confirms it. For a new account with no other manual values,
`{"fulfillment_program":"Direct to outfitter"}` is a complete example. Keep
existing entries when adding a key to an established account.

The same operations are available from an authenticated owner or admin session.
Use `POST /api/buoy/fields` to define the picklist, `POST /api/buoy/accounts` to
create the account and `PUT /api/buoy/accounts/<id>/fields` with its current
revision, full manual `values` object and `source` to record the category.

## List, search and export values

1. Open **Your workspace** from the Accounts page. Under **Filter, sort and
   save a view**, choose **account** and add `custom.<key>` on its own line in
   **Columns**. An empty condition list includes every current account. Save
   the view to reuse its filters, columns and order.
2. In **Search**, enter the current picklist value. For example, search for
   `Direct to outfitter` to find the accounts that currently carry that value.
3. Open the saved view and choose **Download current view (CSV)**. An owner
   or admin can download a personal view they created or a shared view they
   can open. The file starts with record IDs and names, followed by the
   selected columns, in the view's order. Unset values are blank. Text that
   could run as a spreadsheet formula is prefixed with an apostrophe.

Use a Workspace CSV for account-level rows, Reports for grouped counts, or an
installation archive to transport the definitions, values, history and saved
configuration. [Reports](reports.md) · [Backup and restore](backups.md).

## Calculate values

Reference custom values with `custom.seats_used`, and native inputs with paths
such as `support.openTickets`, `noticeDays` or `renewalDate`. Formula examples:

- `custom.seats_used / custom.seats_purchased`
- `if(custom.active == true, custom.seats_used / custom.seats_purchased, 0)`
- `days(renewalDate, custom.start)`
- `sum(custom.seats_used)` and `avg(noticeDays)`
- `count(custom.seats_used)`

Arithmetic uses finite JavaScript numbers, ordinary arithmetic precedence and
parentheses. Comparisons use `==`, `!=`, `<`, `<=`, `>` and `>=`, with matching
value types. `if` evaluates only the selected branch. `days(a,b)` subtracts UTC
calendar days, including timezone offsets for timestamp literals. A missing input,
invalid calculation or zero denominator yields no value and an explanation.
Plain `sum`, `avg` and `count` use all current accounts: sum and average
require numeric values on every account; count counts present values, including
zero and false. Empty sum/average is missing and empty count is zero. Explanations
list inputs and portfolio account IDs. Custom currency paths expose `.amountMinor`
and `.currency`; formulas never supply an exchange rate or convert units.

Every changed manual or calculated value keeps actor ID, UTC time, old/new value
and source. Changes recalculate dependent values, including portfolio rollups,
and advance affected account revisions so earlier approvals become stale. Native
source refreshes recalculate before their successful response. Definitions,
values and history travel in installation archives. Account erasure removes its
values and history, and redacts its source references in other accounts’ calculation
history. Calculated results are regenerated from remaining accounts.

Segments accept `custom.<key>` as typed inputs, including fractional numeric
comparisons. Booleans use 1/0; multi-selects compare their JSON array text. A
currency field exposes separate currency and minor-unit paths, so a monetary
rule must name its currency as well as the amount. No custom field grants access.

Full native relationship records now use these same account fields. Renewal
opportunities and customer people have their own definitions and history with
the same safe language. RENEW-002 and ACCOUNT-006 retain the same obligations
before their expansion opportunities and custom objects ship.

Customer contacts and product users use the same field types, formula semantics,
explanations and change history through [Customer people](https://github.com/just-every/run-buoy/blob/main/docs/people.md). Their typed
segment paths are `people.contact.*` and `people.user.*`; conjunctions for one kind
must be satisfied by the same related record, including currency and amount.

## Use a picklist on Accounts

An edition can set `accountPicklist` in `src/buoy/customization.json` to an
account picklist key. Once the matching definition is saved in **Fields**, its
options appear on **Create account** and its current value appears on the runway.
The runway field uses the standard unscoped account view. Leave the selection
blank if the value is unknown. Owner and admin account
creation requests to `POST /api/buoy/accounts` can also send a `customFields`
object keyed by existing editable field keys. Values are validated and saved in
the same transaction as the account, with an account-creation history entry.
Update existing values separately through **Fields** or the revision-checked
`PUT /api/buoy/accounts/:id/fields` endpoint.

Search for a current value in **Search**. For a spreadsheet summary, create
an account-count report grouped by `custom.<key>` and use its CSV export. To
transfer the exact definitions, per-account values and their history, stop
the app and use the owner's [installation archive](/docs/backups).

## Explicit hierarchy formulas

`childrenSum(path)`, `childrenAvg(path)` and `childrenCount(path)` select direct
children. `descendantsSum(path)`, `descendantsAvg(path)` and
`descendantsCount(path)` select every descendant native account/relationship
once. They require the explicit hierarchy, refuse circular field dependencies,
and explain their selected records. Empty hierarchy sums/counts are zero; an
empty average is missing. Missing numeric inputs leave sums/averages unavailable.
Hierarchical monetary sums and averages refuse missing or mixed currency context. They do
not convert currencies. These explicit field formulas are separate from the
terminal-source ARR/health totals shown on an organization page.
