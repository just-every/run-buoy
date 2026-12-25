# Move in

Bring your own account snapshots into Buoy. Review the dry run for your upload before applying it.

## A spreadsheet kept by hand

Let your agent prepare it, as described under [Move a company from another product](/docs/agents#move-a-company-from-another-product), and approve the plan with the link it sends you. Without an agent, use the CSV command in `docs/migrations.md`.

| Comes along | Does not come along |
| --- | --- |
| Name, last covered day, notice period in days | Customers without a renewal date, until you know it |
| One contact with their address, and who asked for no mail or no surveys | Seats, agreed increases and “renews by itself”, except as a remark |
| Yearly amount and currency, as the sheet states them | Contract terms. Someone records them afterwards from the signed order, and only then do renewals open and recurring revenue count |
| One remark for each customer, and who here looks after them | Calendar entries, colours, comments, formulas and other tabs |

Before you approve, settle the rows that need a person: a missing or impossible date, a customer listed twice, a notice period nobody wrote down. A blank notice period stays not confirmed.

Keep the old sheet. Buoy never changes it.

### Go back to a spreadsheet

Try this once before you need it. It changes nothing in Buoy.

1. Choose a day. From then on nobody changes records in Buoy.
2. As the owner, open **Backups** and download the [seven company files](/docs/backups#take-your-records-to-another-product). Any spreadsheet program opens them.
3. Start with `people`. **Asked for no mail** and **Asked for no surveys** have to hold in the new sheet too.
4. Check the [current answer on each message](/docs/backups#take-your-records-to-another-product). Carry over an open request only for `replied` with no **Dealt with at**. A `stop` withdraws a request on that message. Keep the stop even if a separate request is open.
5. Compare the number of customers, and the yearly total for each currency, with Buoy.
6. Save an installation archive too. It holds the history and the approvals, and only another Buoy can open it.

## Gainsight CS Company CSV

In Gainsight NXT Data Designer, create a dataset from the **Company** object. In **Explore**, select **GS ID** (also accepted as **GSID**), **Name** and **Renewal Date** without grouping, then choose **Download → Download Data** and save the UTF-8 CSV. Buoy accepts ISO dates and US month-first dates such as `12/31/2026` or `12-31-2026`. If Gainsight displays localized dates, choose US English before exporting. [Gainsight Company fields](https://support.gainsight.com/v1/docs/gainsight-company-object) · [Gainsight Data Designer download](https://support.gainsight.com/v1/docs/explore-details-in-data-designer)

In Buoy, open **Imports** as the owner and choose the CSV directly. Review and apply it using the steps below. Buoy matches accounts by GS ID. You can supply both `Notice Days` and `Renewal Evidence` as confirmed terms. With neither column present, Buoy records the Gainsight Company reference and leaves the notice period unconfirmed because the Company export supplies none. Confirm and enter the contract’s notice period after import. Billing and support start without observations, so health starts as **Unknown**.

Review lists extra columns, such as Industry, ARR, and Status, as unmapped. Their values stay in import custody subject to the credential and erasure rules below. Rows with missing required values, invalid dates, duplicate GS IDs, or a different number of cells from the header are rejected. The review counts CSV records starting with the header as record 1, including when a quoted cell spans multiple lines. If the CSV structure cannot be read, Buoy discards the upload and shows the error. The file can contain up to 2,000 data rows and 2 MB, subject to the installation’s 500-account limit.

## Prepare the account JSON

The **Account, billing and support JSON v1** kit accepts one object with an `accounts` array of 1–50 accounts. An installation holds at most 500 accounts. API request bodies are limited to 256 KB.

Each account requires `id`, `name`, `renewalDate`, `noticeDays`, `renewalEvidence`, `billing` and `support`. Stable, case-sensitive IDs contain 1–64 letters, digits, underscores or hyphens. Dates use real `YYYY-MM-DD` calendar dates. Notice days are a whole number from 0 to 3650.

Snapshot review rejects unsupported properties, including `customFields` from
the account creation API. Use an [installation archive](/docs/backups) to
transfer existing Buoy custom field definitions, values and history.

This is an explicitly synthetic shape example, for a deliberate trial only. Replace it with your own records for real use:

```json
{
  "accounts": [
    {
      "id": "synthetic-harbor",
      "name": "Synthetic Harbor Studio",
      "renewalDate": "2027-01-15",
      "noticeDays": 30,
      "renewalEvidence": "Synthetic contract HBR-2026 section 4; manual example only",
      "billing": {
        "observedAt": "2026-10-15",
        "reference": "Synthetic invoice HBR-1001; manual example only",
        "currency": "USD",
        "totalMinor": 120000,
        "creditsMinor": 10000,
        "allocatedMinor": 30000,
        "dueDate": "2026-10-01"
      },
      "support": {
        "observedAt": "2026-10-15",
        "reference": "Synthetic support export; manual example only",
        "openTickets": 3,
        "urgentTickets": 1
      }
    }
  ]
}
```

Money uses nonnegative integer minor units of an ISO 4217 currency at its exponent (see [Accounts](/docs/accounts)). Credits plus allocated payments cannot exceed the total. Observation dates cannot be in the future. Ticket counts are nonnegative whole numbers; urgent tickets cannot exceed open tickets.

Use `null` for either observation when it is absent. Missing billing or support means unknown, not zero, paid or healthy. Imports do not fetch evidence from providers. Do not include credentials or executable connector settings in the upload.

## Upload, review and apply

1. As the owner, open **Imports** in your installed Buoy (`/app/imports`, also `/app/import`).
2. Choose the original account snapshot JSON, Gainsight Company CSV, or Planhat Company workbook and select **Upload and review**.
3. Read the counts, differences, rejections, credential-removal diagnostics and reviewed fingerprint. Planning changes no accounts.
4. Check the review confirmation and select **Apply reviewed import**.
5. Select **Reconcile native records** to compare the accounts with the file you reviewed. It changes nothing. Then return to **Accounts** to inspect the actual evidence.

The exact reviewed fingerprint binds apply to this plan. Repeated apply resumes or returns its same durable job. The screen also offers **Continue import** when work remains. Imported accounts are inert: importing does not send mail, approve work or grant access.

For a later export from the same source, select **Update an earlier import from the same source** before planning. Review additions, replacements, unchanged records and records gone from the source. Gone records remain in Buoy with an explanation. Native edits are protected from replacement. After erasure withdrew a baseline snapshot, leave that box unchecked to begin a new baseline; erased IDs still cannot return.

## Custody and shared authority

The shared Base door retains original uploaded bytes, normalized source and reviewed plan custody. If the kit removes credentials from a record, the review lists each removal and the original bytes are withheld and discarded. The screen needs JavaScript for same-origin uploads; only this import page allows same-origin static scripts and connections under its content security policy.

The owner can use imports even when **Business imports** is off. Business requests additionally need signed, action-bound grants, explicit enablement and a current non-revoked signing key. A self-hosted installation starts with Business disabled. A Business-provisioned installation opens it after owner claim only when its provisioning setting is exactly `RER_IMPORT_DOOR=on`; later owner paths heal incomplete provisioning but never override a saved disable. Key revocation is permanent, including across disable/re-enable.

Local and Business approvals appear in one history, labelled **approved by** or **approved via Business by**. Earlier imports remain in **Earlier import journal**; the owner can read and undo earlier admin jobs. Account editing permissions are unchanged.

## Approve a plan an agent prepared

An agent with the owner's [signed delegation](/docs/agents#move-a-company-from-another-product) can prepare a plan and send its review link, `/app/imports?upload=…&source=…`. The owner sees the same counts, rejections and fingerprint, and under **Differences** every customer by name with the last covered day and notice period that would arrive, any other notice day the export states, any text that was cut, and who asked for no mail or no surveys. Every move from another product shows them this way, also one uploaded by hand. The owner approves or discards the plan. The agent cannot apply, undo or erase an import. Applying a plan from ChurnZero, Planhat or a spreadsheet also keeps every no-mail request in it, and from Planhat or a spreadsheet every request for no surveys. The owner lifts a no-mail request, when that person asks for mail again, under **Renewals, Customer messages**.

## Undo an import

Open its history entry and select **Undo import**. Undo is strict: account edits and dependent proposals, tasks or decisions prevent removal. Owner undo works while Business is disabled. Undo a newer import before an earlier import whose records it superseded.

Owner [account erasure](/docs/accounts#delete-an-account) is separate. It removes the account and dependent work, withdraws retained upload and snapshot bytes, and advances the archive restore checkpoint in the same transaction. Its journal inventories the withdrawn custody. It preserves anonymous approval/history bookkeeping, installation settings and revoked keys; erasure cannot resurrect a record through a later import or older archive.

## Planhat Company workbook

The workbook brings each company's name and renewal date, and nothing else. To keep people, notes, open work, owners and the requests for no mail, bring the lists of Planhat's API instead: an agent can [prepare them](/docs/agents#from-planhat), or prepare the same JSON object in a terminal and upload `reviewed.json` in **Imports**:

```sh
node src/buoy/migrate/cli.mjs --source planhat --input planhat.json --time-zone Europe/Amsterdam --output reviewed.json --columns '{"id":"_id","name":"name","renewalDate":"customerTo","mailOptOut":"custom.Marketing opt-out"}'
```

Both ways give a customer the same identity, so the lists can later update what a workbook brought. The workbook keeps Planhat's Renewal day as it is, which is usually the first day of the next term.

In Planhat **Data Explorer**, select **Company**, check the companies you want, then choose **Export to Excel** from the ellipsis menu. The workbook must contain one worksheet with the Planhat **Id** (also accepted as **Planhat ID** or **_id**), **Name**, and **Renewal** (or **Renewal Date**). [Planhat export instructions](https://help.planhat.com/en/articles/9587178-how-to-export-data-from-planhat-to-excel) · [Company fields](https://help.planhat.com/en/articles/9587345-system-field-glossary)

Upload the original `.xlsx` in **Imports**. The file limit is 2 MB, with up to 2,000 rows and 256 columns. The installation limit is 500 accounts. Review the field diagnostics and rejected rows, apply the reviewed plan, then select **Reconcile native records**. Use **Update an earlier import from the same source** when reviewing a changed workbook and **Undo import** to reverse unchanged accounts.

Buoy accepts Excel date cells, ISO calendar dates and English dates such as July 26, 2027. Convert slash dates stored as text to `YYYY-MM-DD` after confirming the day and month. If the workbook has Planhat's **Status** column, companies it calls lost, prospect or coming are rejected with that reason. Without that column Buoy cannot tell them apart from customers, so include it or select only customers. Blank renewals, status-only renewals, invalid dates, missing names or IDs, and duplicate IDs are reported with worksheet row numbers.

The renewal evidence references the Planhat Company and the exported field. Confirm the date against the agreement and set its notice period. Imports leave the notice period unconfirmed, which shows no notice deadline, and leave billing and support unknown. The plan lists extra columns as unmapped and retains the original workbook under reviewed import custody. If a workbook contains credentials, remove them before uploading it again.
