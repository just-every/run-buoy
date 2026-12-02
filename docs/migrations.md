# Reviewed migration account mapping

Migration account bundles use the existing owner-only Imports screen and its shared import door. Preparing a bundle changes no installation data. This is an account mapping foundation; it does not claim a complete incumbent migration.

Prepare an account export:

```sh
node src/buoy/migrate/cli.mjs --source vitally --input vitally.json --output reviewed.json
node src/buoy/migrate/cli.mjs --source velaris --input velaris.json --output reviewed.json
```

These fixture-oriented exports contain an `accounts` array. Each account supplies `id`, `name`, `renewalDate`, `noticeDays` and `renewalEvidence`. An optional `--columns` JSON object maps those destination names to exact top-level source field names. Other source fields and collections are explicitly unmapped in review, retained in source custody and never activated. Users, health, projects, tasks, notes and NPS have no native mapping yet. These commands do not connect to an incumbent API or Google Sheets.

Prepare a CSV downloaded from a spreadsheet:

```sh
node src/buoy/migrate/cli.mjs --source csv --input book.csv --output reviewed.json --date-order day-first
```

The terminal guides the owner through exact header names. For unattended preparation, pass `--columns` with a JSON object, for example:

```sh
node src/buoy/migrate/cli.mjs --source csv --input book.csv --output reviewed.json --columns '{"id":"Customer","name":"Company","renewalDate":"Renewal","noticeDays":"Notice","renewalEvidence":"Evidence"}'
```

Choose `iso` (the default), `day-first` or `month-first`. ISO calendar dates are always accepted. Slash dates require the selected order; no locale is inferred. Impossible dates, malformed row widths, duplicate IDs, missing required values and invalid amounts are rejected. Every occurrence of a duplicate ID is rejected. CSV quoting supports commas, escaped quotes and embedded newlines; malformed quoting refuses the entire bundle. Blank rows are reported rather than silently omitted.

Optional invoice columns are `invoiceTotal`, `invoiceCurrency`, `invoiceObservedAt` and `invoiceDueDate`. Supply all four, or leave all four empty. Amounts are exact decimal text with a dot and no grouping separators or currency symbols. Currency codes are trimmed and uppercased; precision follows the installation's ISO minor-unit table. No rounding or conversion occurs. Credits and allocations start at zero. Invoice observations are source-referenced snapshots, never recurring revenue or health configuration.

The original UTF-8 CSV or incumbent export text, including its byte-order mark and line endings, is embedded losslessly in the JSON bundle with its SHA-256 digest. The server verifies that digest before parsing. For this preparation flow, the shared door uploads and retains the original JSON bundle bytes, including the embedded source text. Bundle output is a new private file and never overwrites an existing file. Keep source and bundle files private.

Upload `reviewed.json` in Imports. Inspect counts, every rejected row, every unmapped field and collection, and the exact fingerprint. Explicit approval applies valid account rows only. Source IDs are trimmed text or exact integers rendered as decimal text, stable and namespaced by source; the native ID is a deterministic digest of source and original ID. Imports are inert. Reconciliation reads actual native accounts; strict undo refuses later native edits and dependent work. History and reload retain the selected source namespace. Business grants retain their existing Buoy JSON source and quota; these migration mappings are owner-session only.

The parser accepts up to 2,000 CSV data rows, 2,100 total source records and a 2 MB bundle. The existing installation limit is still 500 accounts. A full 2,000-valid-account migration is unproved and unsupported at that bound; split files alone does not increase installation capacity. Conflicts in a later catch-up remain protected by the existing door. Reviewer-selected replacement, deletion proposals, cutover ownership and full delta undo acceptance remain MIGRATE-006 work.

## Gainsight Data Designer CSV

In Gainsight CS Data Designer, create a tabular dataset for each object and select the fields you want to carry. In Explore, select **Download Data**. Use unaggregated, unfiltered exports and select the original GSIDs for identity and lookups. The column labels below are the selected export headers. Where a tenant displays a different label, alias the field in Data Designer. If using an existing Data Designer S3 export, use UTF-8, comma separators, double quotes and no compression. [Gainsight Data Designer downloads](https://support.gainsight.com/docs/explore-details-in-data-designer) · [Data Designer S3 CSV options](https://support.gainsight.com/docs/export-to-s3-from-data-designer)

| Object | Required selected fields | Destination |
| --- | --- | --- |
| Company | `GSID`, `Name`, `Renewal Date` (YYYY-MM-DD), `Notice Days`, `Renewal Evidence` | Native account and renewal terms. Include `Status` to check that it can enter the active portfolio. The CSV package also preserves selected fields as historical account evidence. |
| Person | `GSID`, `Name` | Native customer contact. Include `Email` and `Email Opt-Out` to preserve their original values in the contact evidence. |
| Company Person | `GSID`, `Company ID`, `Person ID`, `Active` (true or false) | Active links are native account memberships. Former links, title, role and company email remain visible in contact evidence. |
| Activity Timeline | `GSID`, `Company ID`, `Subject`, `Activity Date`, `Source` | Read-only account history for Company activity with exported notes, authors and timestamp offsets. Attachment links remain as source text, with a diagnostic for unavailable bytes. |
| Other datasets | `GSID` where available | Each row is counted and explains why it did not become a native record. |

Use your confirmed contract fields for `Notice Days` and `Renewal Evidence`. Retain Gainsight's own `Renewal Date` separately. Customer opt-out data and other source fields remain historical evidence. Buoy creates zero operator logins, portal shares, invitations, mail, playbook executions or decisions from these exports. Gainsight User records cannot establish equivalent roles or customer sharing on their own. A hard-deleted record can be reported only if an exported row or reference identifies it. [Company fields](https://support.gainsight.com/docs/gainsight-company-object) · [Person and Company Person fields](https://support.gainsight.com/docs/gainsight-person-object-model) · [Activity Timeline fields](https://support.gainsight.com/docs/timeline-objects)

Upload an original Company CSV directly when moving only the account terms. For multiple original CSV files, prepare a package without rewriting source rows:

```sh
node scripts/pack-gainsight.mjs reviewed.json Company=Company.csv Person=Person.csv \
  'Company Person=CompanyPerson.csv' 'Activity Timeline=ActivityTimeline.csv' User=User.csv
```

Each input uses the entity label and downloaded file path. Preparation creates a new private file with the exact CSV text and its SHA-256 digest. The server rechecks the digests and inspects every cell for credentials, including rejected rows. Both routes use the same owner-only reviewed import door and Gainsight namespace. The package is limited to 20 datasets, 2,100 total data rows and 2 MB, and the installation holds at most 500 accounts. The direct Company CSV has a 2,000-row limit. Use a fresh installation for a full-capacity rehearsal.

In **Imports**, upload the file, inspect dataset counts and rejected row IDs or CSV record numbers, then approve the exact fingerprint. Reconcile and open Accounts and Customer contacts and users to see the resulting records. The nested affiliations and Timeline rows reconcile through the complete native contact and account documents. An identical retry reuses the existing plan and job. A later export uses the existing catch-up option. Review reports native edit conflicts against every affected source row. Include the previously carried columns, Timeline rows and affiliations when replacing a parent record. The door refuses an incomplete replacement before approval. A header-only dataset counts as zero rows. The plan checks the remaining account and contact capacity. As with other imports, strict undo protects later changes and dependent work.

An agent operating with the owner session can also call the existing `POST /api/operator/import/{uploads,plan,apply,reconcile}` endpoints with the installation Origin and `X-Buoy-Import-Source: gainsight`. Send 64 KiB upload chunks with `name`, `bundleSha256`, `totalBytes`, `totalChunks`, `index`, `chunkSha256` and `base64`; reuse the returned `uploadId` on later chunks and pass it to `plan`. Review the plan's `sourceReview.entities`, `rejected` and `diagnostics` before approval. Pass `planId` and `reviewedFingerprint` to `apply` until the job state is terminal, then pass `planId` to `reconcile`. Use your normal local owner session and keep its credentials private.

MIGRATE-001 remains partial. The synthetic Data Designer rehearsal covers the mapped records and named refusals in [the fixture](../fixtures/move-in/gainsight/README.md). Operator access, customer portal grants, custom object schemas, scorecard configuration and trends, approved Cockpit work, plans, Salesforce cutover, and live tenant verification remain open.

## Totango account segment CSV

Use Totango's **Download CSV** on an account segment. The download contains the segment's selected column headers; there is no fixed account CSV schema. Include the required account identity and contract columns, then map their exact names explicitly. Custom attributes can supply contract evidence; Buoy never invents missing renewal terms. See [Totango's export documentation](https://support.totango.com/hc/en-us/articles/10233417253652-Export-segment-data).

```sh
node src/buoy/migrate/cli.mjs --source totango --input accounts.csv --output reviewed.json --columns '{"id":"Account ID","name":"Account Name","renewalDate":"Contract Renewal Date","noticeDays":"Notice Days","renewalEvidence":"Contract Reference","invoiceTotal":"Invoice Total","invoiceCurrency":"Invoice Currency","invoiceObservedAt":"Invoice Observed","invoiceDueDate":"Invoice Due","supportObservedAt":"Support Observed","supportReference":"Support Reference","openTickets":"Open Tickets","urgentTickets":"Urgent Tickets"}'
```

Without `--columns`, the same terminal guide asks for exact headers. Totango imports have a separate source namespace from generic CSV, even for identical account IDs. Exact source bytes, unmapped columns, review, fingerprint approval, native reconciliation and guarded undo use the existing owner import door. Reloading Imports preserves Totango history and its source namespace. A Health Profile column is retained and explicitly unmapped; it never configures native health.

The synthetic twenty-account fixture is documented in `./fixtures/move-in/totango/README.md`. This is partial MIGRATE-003 work: native users, health profiles, SuccessFlows as paused playbooks with mapped or explicitly unmapped steps, tasks, touchpoints, segments, success plays and API intake beyond accounts remain unimplemented. It does not claim a full Totango migration.

Optional support columns are `supportObservedAt`, `supportReference`, `openTickets` and `urgentTickets`. Supply all four or leave all empty. Counts must be exact nonnegative whole numbers; urgent tickets cannot exceed open tickets. The observation uses the same real-date and not-in-the-future checks as native entry. These are manually attributed source snapshots, not connected tickets or support history. Health profiles are not inferred from them.

## Totango account API acquisition

The preparation command can also read an account segment through Totango's documented [account search API](https://support.totango.com/hc/en-us/articles/204174135-Search-API-accounts-and-users). Export the segment's query from Totango and save its `terms`, `fields`, and optional `count`, `sort_by`, `sort_order` and `scope` in a private JSON file. Omit `offset`; preparation walks every page and refuses changing totals, incomplete pages and more than 2,000 accounts. Requests are paced below Totango's documented token rate. There is no automatic retry.

Every selected field needs a unique `field_display_name`. Map the destination `id` to `name` and destination `name` to `display_name`; other column mappings name those exact selected-field labels. Include explicit source attributes for the required renewal date, notice days and contract evidence. API dates and amounts pass the same strict native validation as CSV values; missing contract terms are never inferred.

Set `BUOY_TOTANGO_APP_TOKEN` through your private environment configuration, then run:

```sh
node src/buoy/migrate/cli.mjs --source totango --api-query account-query.json --region us --columns '{"id":"name","name":"display_name","renewalDate":"Renewal","noticeDays":"Notice","renewalEvidence":"Evidence"}' --output reviewed.json
```

`--columns` accepts the same JSON object syntax as the CSV command. Choose `us` for `https://api.totango.com` or `eu` for `https://api-eu1.totango.com`. The only provider operation is a read-only POST to `/api/v1/search/accounts`, authenticated with the private `app-token` header. Redirects are refused. Totango receives the selected query and credential; Buoy receives account identities, display names, selected field values and pagination totals. The token and request headers never enter the bundle. Provider terms: [Totango terms](https://www.totango.com/legal/terms-of-service).

The bundle retains the token-free query, region, retrieval time, exact UTF-8 response text and digest for every page. Upload it in the same owner-only Imports screen, review the fingerprint and unmapped fields, then explicitly apply. No native write occurs during acquisition. Native reconciliation and undo use the same Totango source identity as CSV imports. This closes account API intake only; it does not map users or automate a complete migration.

Totango's documented [flows](https://support.totango.com/hc/en-us/articles/212116426-Understand-flows) are activity categories. Its [flow lookup](https://support.totango.com/hc/en-us/articles/115000597266-Touchpoints-API) supplies category metadata without ordered steps. These must not be invented as ordered playbooks. SuccessPlay definition migration, its paused native representation and per-step mapping remain unbuilt; an account or task's flow name never activates automation.

## Totango definition source files for review

Keep supplied SuccessPlay definitions, SuccessFlow categories and definition schemas alongside the account source while preparing a migration. Add `--references reference-files.json` to either Totango preparation command above. The manifest is a Buoy preparation format, not a Totango export schema:

```json
[
  {"name":"successplay.json","kind":"successplay-definitions","path":"original-successplay.json"},
  {"name":"categories.json","kind":"successflow-categories","path":"original-categories.json"},
  {"name":"schema.json","kind":"definition-schema","path":"original-schema.json"}
]
```

Paths resolve relative to the manifest. Supply only files you actually have; a category file cannot substitute for a definition. Names must be unique, begin with a letter or digit and contain only letters, digits, dots, underscores or dashes, up to 100 characters. Each original must be a UTF-8 JSON object or array. Preparation preserves its exact text, byte-order mark and line endings with a digest, and refuses credentials before writing the bundle. The existing 2 MB bundle bound includes these files. At most ten files and 1,000 total JSON elements, including containers, fit one review, with nesting up to 32 levels. Duplicate object keys and duplicate file names are refused rather than silently losing source elements.

The existing Imports screen lists every reference element as unmapped with its file name, escaped JSON pointer and reason. Inspect the original private files before approving the bundle's fingerprint. A modified reference digest refuses the entire plan, including its account rows. Approval imports the reviewed accounts only. References create no playbook definitions, operational tasks, schedules, sends or execution authority. Replay, status, reconciliation and strict undo remain the existing account-import operations; reconciliation does not claim native definition parity.

Source files are custody inputs only. Their shapes are not certified vendor schemas, and supplied schema files are not automatically trusted or fetched. A genuine SuccessPlay definition with documented semantics and its available SuccessFlow associations is still required before native paused-definition mapping can ship. Every supplied property and container remains explicitly unmapped in this increment; no trigger, ordering, assignment, action or missing behavior is inferred. Native definition mapping, paused-state restoration and the other MIGRATE-003 inputs remain incomplete.

Installation archives preserve the account migration and opaque reference custody: exact source bundle bytes and reference digests, the reviewed approval fingerprint, import history and native reconciliation. After restoration, the fresh installation owner can replay the reviewed bundle without a second import and undo unchanged accounts. Later account edits or dependent work refuse strict undo without removing other accounts. Published scorecards and calculated fields can create such dependent work after import; inspect reconciliation before choosing undo. Scheduling restored reference custody creates no playbook, task or execution authority. These guarantees do not establish migrated SuccessPlay definitions; those still need a genuine source artifact and documented semantics.

## ChurnZero account CSV

ChurnZero documents [Live Exports](https://support.churnzero.com/hc/en-us/articles/16422781859341-Work-With-Live-Exports) as reports driven by segments in Google Sheets or Excel 365. Save the chosen account report locally as CSV, then prepare it with the same explicit-header mapper. Buoy does not access the spreadsheet or connect to ChurnZero during preparation:

```sh
node src/buoy/migrate/cli.mjs --source churnzero --input accounts.csv --output reviewed.json --columns '{"id":"Account External ID","name":"Account Name","renewalDate":"Renewal Date","noticeDays":"Notice Days","renewalEvidence":"Contract Reference","invoiceTotal":"Invoice Amount","invoiceCurrency":"Currency","invoiceObservedAt":"Invoice Observed","invoiceDueDate":"Invoice Due"}'
```

These headers document the supported synthetic example in `./fixtures/move-in/churnzero/accounts.csv`; they are not a certified vendor schema. No genuine ChurnZero export or versioned schema has been verified. Supply exact headers from the source artifact, or omit `--columns` to use the terminal guide. Account external identity and contract evidence must be present; missing dates and terms are never inferred. The documented destination fields and validation above apply unchanged.

ChurnZero has its own source namespace and deterministic account identities, separate from generic CSV and every other incumbent. The bundle retains exact original UTF-8 bytes and their digest. The existing owner Imports screen reviews it without writing, names each unsupported column, applies only the reviewed fingerprint, survives reload, reconciles native accounts and supports strict undo. A later native edit or dependent work refuses undo. Source erasure withdraws custody and prevents replay.

Optionally map `churnScore` and `churnScoreFactors` together to the exact score header and factor header. For the synthetic example, add `"churnScore":"ChurnScore","churnScoreFactors":"ChurnScore Factors"` to the column mapping. The factor cell must be a JSON object with 1 to 200 exact factor names and numeric observations or `null` for unavailable. Empty score text means unavailable; zero is retained as zero. Duplicate factor names, arrays, text-valued factors, nonfinite numbers and partially selected mappings reject the affected account rather than discard a factor. For factors exported as separate columns, set `churnScoreFactors` to an explicit object such as `{"usage":"Usage input","engagement":"Engagement input"}`. Each factor names its exact source header; decimal text is validated and empty cells remain unavailable. No JSON factor cell is required in this form. A source column cannot map to two destinations. Reconciliation retains each chosen factor name and its source header. Unselected columns remain explicitly unmapped.

The native account retains a read-only `migrationHealth` observation with the source identity, original score, factor values and mapped header names. The account page shows the original score and every named factor under **Imported ChurnZero observations**, with unavailable values distinct from zero. Read the complete source mapping through the existing account API or **Account source details** on the account page. The reviewed plan, native reconciliation and strict undo include the entire observation. Later account edits preserve it; account erasure removes it and withdraws its source custody. Source observations have no implied scale, observation date, weights, bands or rules and do not replace Buoy's published health scorecard. The observations also appear as **Imported ChurnZero ChurnScore** and named factor inputs in the existing weighted-health editor. A person chooses bounds, direction, weights and missing-source treatment, previews the native results, then explicitly publishes an immutable scorecard version. Preview writes nothing. Missing values remain unknown under the selected missing-source policy, and undated source evidence is labelled untracked. Importing alone never publishes a scoring rule. This mapping contract does not certify the vendor's export schema.

Contacts and journey labels remain explicitly unmapped. No contact, operational task, play, success plan, event, NPS response or native journey is created. Retaining a journey label does not make a paused Buoy journey. Vendor scorecard-definition mapping, journey definition mapping and paused inertness, the remaining original inputs and ChurnZero API intake remain MIGRATE-002 gaps. Preparation makes no provider request and creates no execution or sending authority.

The alternate synthetic selected-column example in `fixtures/move-in/churnzero/selected-columns.csv` uses `Account External Id` and `Next Renewal Date`, attributes named in [ChurnZero’s account data audit guide](https://churnzero.com/blog/7-point-audit-checklist-for-customer-success-software/). Its explicit customer-supplied notice and contract reference columns are required; terms are never inferred. This is another unverified fixture, not a certified source schema. `tests/churnzero-journey.mjs` checks its exact bytes, twenty native accounts, unknown health, replay and undo separately from the fuller invoice and dependency fixture.

## ChurnZero paused journey review drafts

When the account report supplies complete journey definitions as a JSON array in a column, explicitly select that column and its identity, name, ordered steps and step identity fields. Add this object to `--columns` alongside the required account mappings:

```json
{"journeyDefinitions":{"column":"Journey Definitions","id":"journey_id","name":"label","steps":"steps","stepId":"step_id"}}
```

This is Buoy's explicit preparation mapping, not a certified ChurnZero definition schema. The synthetic example in `tests/churnzero-journey-fixture.mjs` documents the supported shape. A label or empty step list is refused. Use an explicit empty array only when the source supplies no definitions. Up to 32 definitions per account and 100 steps per definition fit a review, subject to the existing bundle bound; duplicate definition and step identities, duplicate JSON keys, excessive nesting and overlarge source element sets are refused instead of silently discarding data.

The native account stores read-only `migrationJourneys` review drafts. Each draft has a deterministic identity scoped to its source account, the exact supplied definition and step objects, source identities, array positions and explicit `paused` state. All supplied configuration, including triggers, timing, dependencies, assignments, destinations, source versions and even a source enabled flag, remains retained and explicitly unmapped by JSON pointer. Nothing is inferred from a label. Review the diagnostics in Imports and inspect the resulting draft through **Account source details**. These drafts have no enrollment, activation or execution door: source task and webhook steps are review data only, even when source configuration says enabled. Import approval grants data migration only.

The original bytes and chosen mapping bind the reviewed fingerprint. Apply and replay use the same account import custody; reconciliation compares the complete native draft, and undo removes it with its account while refusing later edits or dependent work. Native and integration account edits preserve the drafts and cannot forge them. Account erasure withdraws their source custody and refuses replay. The real installation archive retains the exact paused drafts and import journal; restoration grants no execution authority. No separate unreviewed source reader, outbound transport or journey runtime is introduced.

This closes native paused-draft review and inert custody only. MIGRATE-002 remains partial: an authentic documented ChurnZero schema, semantic step mapping into a complete native journey model, contacts, vendor scorecard definitions, tasks, plays, success plans, events, NPS and API intake remain. A native review draft whose execution semantics are all unmapped is not proof of a complete migrated journey.


### Documented ChurnZero journey structure

The public [ChurnZero REST API reference](https://app.churnzero.net/developers) was inspected on 27 October 2026. Its Journey, JourneyMilestone, JourneyMilestoneTask and JourneyMilestoneAchievement entities document definitions; JourneyInstance and the progress entities document account enrollment and progress. These are distinct objects. ChurnZero's [journey guide](https://info.churnzero.com/hubfs/Best%20Practices/CZ_JOURNEYS.pdf) also distinguishes internal tasks from customer achievements. Neither source certifies a customer's export or supplies missing conditions.

For reviewed definition structure, prepare one JSON array per account in an explicitly selected CSV column. Join the original Journey records to JourneyMilestone by JourneyId, and join the task and achievement definition records by JourneyMilestoneId. Retain original fields. Place milestones in a Milestones array on each Journey, and task and achievement definitions in explicit Tasks and Achievements arrays on each milestone. These three arrays are Buoy's preparation envelope, not claimed vendor export fields. Empty arrays mean the source supplied no such definitions; a missing array is refused. Never substitute JourneyInstance, JourneyProgress or step-progress records for definitions. Preserve those records separately until their migration is supported.

Select this mapping in the existing preparation command's --columns JSON:

```json
{"journeyDefinitions":{"column":"Journey Definitions","id":"Id","name":"Name","steps":"Milestones","stepId":"Id","schema":"churnzero-journey-v1"}}
```

Include the existing required account mappings in that same JSON object. The synthetic preparation example and independently written expected native structure are in `tests/churnzero-journey-fixture.mjs`.

The paused native review structure maps journey and milestone descriptions, ExpectedDuration in days, ProgressBottom as the threshold after which progress is behind and ProgressTop as the threshold after which progress is stuck. It preserves milestone identity and parent links, distinguishes Tasks (Subject) from Achievements (Name), and preserves IsConditional, IsOptional and IsExternallyVisible as source configuration. Missing optional values remain null, never invented zero or false. Exact nonnegative integer IDs, valid relationships, unique identities, numeric durations and boolean flags are required. Array order is retained for review and establishes no sequencing or dependency: milestones may run in parallel.

The complete source definition remains available alongside the normalized structure in the account's existing source details. Every unsupported supplied element remains in import diagnostics with its source pointer. In particular, IsActive, Status and IsSharedExternally never enable execution or customer visibility. A conditional flag does not provide its predicate: supplied condition data remains explicitly unmapped. Trigger predicates, automatic completion, assignment, timing beyond the exposed durations, progress instances and any other unavailable semantics remain gaps. No task template creates an operational task; no achievement is evaluated; no source status enables a journey. Approval, replay, schedule evaluation and restoration keep the review draft paused and inert.

This documents a supported structural mapping, not full migration completion. The fixture is synthetic, a customer's authentic source still needs reconciliation, and the remaining MIGRATE-002 record kinds and their API acquisition remain unbuilt. The conservative journey-review default remains the interim floor under the standing ct rule; scoped delegation and provider boundaries are unproved. The account page shows the paused journey name, milestone names, expected durations and separate team task and customer achievement templates. Account source details retain the full source definition and normalized structure.

## ChurnZero account API preparation

ChurnZero's public REST reference documents an OData account endpoint, Basic authentication with the user's API key, explicit field selection, filters, counts and pagination. It also says the REST add-on and Developer Tools and Bulk Read permissions must be enabled in the source tenant. Buoy supports read-only account acquisition from a US or EU tenant origin. It does not enable those source permissions or claim a live tenant receipt.

Set `BUOY_CHURNZERO_USERNAME` and `BUOY_CHURNZERO_API_KEY` privately in the terminal process that runs preparation. Never put either value in a query file, argument, bundle or repository. Create a query file, for example:

```json
{"tenant":"https://your-tenant.us1app.churnzero.net","select":["Id","ExternalId","Name","NextRenewalDate","PrimaryChurnScoreValue","Cf\u002fNoticeDays","Cf\u002fContractReference","Cf\u002fUsageFactor","Cf\u002fEngagementFactor"],"filter":"IsActive eq true","pageSize":100}
```

The custom field names in this example are a preparation example, not built-in ChurnZero fields. Read the source tenant's own documentation and select its actual names. Explicitly map the customer-supplied notice and evidence fields; missing terms are never inferred. Custom fields use their exact OData `Cf` path. Each ChurnZero date-time maps to its supplied calendar date without converting to the reviewer's local time zone. Choose the intended contract date in the source selection.

```sh
node src/buoy/migrate/cli.mjs --source churnzero --api-query query.json --columns '{"id":"ExternalId","name":"Name","renewalDate":"NextRenewalDate","noticeDays":"Cf\u002fNoticeDays","renewalEvidence":"Cf\u002fContractReference","churnScore":"PrimaryChurnScoreValue","churnScoreFactors":{"usage":"Cf\u002fUsageFactor","engagement":"Cf\u002fEngagementFactor"}}' --output reviewed.json
```

Preparation sends GET requests only to the fixed account path at that tenant, with redirects refused. It constructs pagination from the reviewed query and never fetches provider-supplied links. The source tenant receives the query and credential; Buoy's bundle receives the token-free query, retrieval time, exact response text and response digests. Acquisition is limited to 500 accounts and the existing 2 MB bundle bound. Changing totals, incomplete pages, duplicate external identities, credential reflection and denied reads refuse preparation without writing an output bundle. The importer independently checks totals, offsets, source identities and every response digest.

Upload the resulting JSON in the existing Imports screen. Planning writes no native records; applying requires the exact reviewed fingerprint. API accounts share the ChurnZero source namespace with CSV accounts. Replay does not create another import, native values reconcile field by field and strict undo protects later edits and dependent work. Account API acquisition does not fetch contacts, factor definition records, tasks, plays, success plans, journey definitions, events or NPS responses. Those native mappings and their API inputs remain MIGRATE-002 work. Synthetic network-edge journeys prove this protocol and custody path; they do not certify a particular tenant or its custom schema.

## ChurnZero structured export preparation

Select `--source-format json` when preparing a ChurnZero JSON source. Its preparation envelope contains an `accounts` array and the original additional collections alongside it. This is a Buoy preparation envelope, not a claimed ChurnZero export schema. Preserve source field names and identities and use explicit `--columns` mappings for the account records, ChurnScore observations and journey definitions. A selected journey field may contain a JSON array directly; CSV continues to contain its encoded JSON text. Original UTF-8 text, byte-order mark and line endings remain retained with their digest. Duplicate JSON keys refuse preparation instead of silently discarding a source value.

```sh
node src/buoy/migrate/cli.mjs --source churnzero --source-format json --input original-export.json --columns '{"id":"ExternalId","name":"Name","renewalDate":"NextRenewalDate","noticeDays":"NoticeDays","renewalEvidence":"ContractReference"}' --output reviewed.json
```

Supply the actual source field names in `--columns`; it takes JSON text rather than a file name. Add the earlier health and journey mappings when those source fields are supplied.

The reviewed plan explicitly lists each additional collection and its source record count when no native mapping exists. Contacts, source scorecard definitions, tasks, plays, success plans, events and NPS can therefore be retained and reported without being silently omitted or mistaken for native records. These collections remain unmapped; their intake alone does not complete their native migration. A journey label still cannot substitute for a definition. Native reconciliation reports mapped accounts and explains unsupported collections; undo removes the imported accounts and their paused definitions without creating work or sends from the retained collections.
