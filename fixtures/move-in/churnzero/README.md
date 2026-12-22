# Synthetic ChurnZero account mapping example

`accounts.csv` is a synthetic twenty-account CSV for the explicit column mapper. The headers are an example mapping contract, not a verified ChurnZero export schema. No customer export or versioned vendor schema was supplied. Select and review the actual headers from your export; the mapper never guesses them or supplies missing contract terms.

The fixture has explicit account identities, names, renewal dates, notice periods, contract references and invoice snapshots. `ChurnScore` and `ChurnScore Factors` can be explicitly mapped to a read-only native account observation using `churnScore` and `churnScoreFactors`. The example contains scores 4 through 80, a usage factor 1 through 20 and an engagement factor 19 through 0. No weights, bands or scoring rules are inferred. `Journey` and `Contact` remain unmapped source columns. Their values remain in the retained original CSV; review names each unsupported column for each source account. These observations create no customer people or runnable journeys. In particular, retained journey labels are not paused Buoy journeys and establish no steps or execution authority.

MIGRATE-002 stays partial. Native contacts, vendor scorecard-definition mapping, tasks, plays, success plans, complete journey conditions and assignment semantics, events, NPS, API intake for those record kinds and full source-schema verification remain required. Account API preparation and structured JSON intake retain unsupported collections and explicitly count them, as documented in `docs/migrations.md`. These bytes are used only for deliberate review or tests and are never imported automatically.

An explicitly selected definition column can additionally create read-only paused journey review drafts, as documented in `docs/migrations.md`. The synthetic definition shape is in `tests/churnzero-journey-fixture.mjs`; it is not a verified vendor schema. An unstructured definition keeps every execution behavior explicitly unmapped, with no activation or execution authority. The original account fixture deliberately keeps its Journey label unmapped.

The optional churnzero-journey-v1 preparation envelope now maps the documented public REST definition entities into native paused milestone, task-template and achievement structure. See `docs/migrations.md` for its explicit parent joins, fields and boundaries. Its fixture remains synthetic. This verifies selected field semantics from the public reference, not the customer's source schema, unavailable predicates, progress records or complete migration.

## A whole invented company

`company.mjs` writes the export of Nordlicht, an invented subscription business with 120 active accounts, exactly as ChurnZero's REST API pages it. Nothing in it is real.

```sh
node fixtures/move-in/churnzero/company.mjs NEW_DIRECTORY 2026-12-22
```

Leave out the date to centre it on today. `tests/move-in-journey.mjs` moves this company through the signed agent tools. Run it with `--show` to see each answer.

Every file rests on its entity page in the public [REST API reference](https://app.churnzero.net/developers), read on 22 December 2026.

| File | Entity | What it holds here |
| --- | --- | --- |
| `Account.1.json`, `Account.2.json` | Account | 120 active accounts, three closed ones, one duplicate left by a CRM synchronisation |
| `Contact.1.json` to `Contact.3.json` | Contact | 241 contacts, one `MarketingEmailUnsubscribed`, one without an address |
| `UserAccount.1.json` | UserAccount | Three colleagues and one who left but still owns five accounts |
| `Task.1.json` | Task | 25 open tasks, one on a closed account, and 30 finished |
| `Note.1.json` | Note | 22 notes in HTML with a sentiment |
| `Journey.1.json`, `JourneyMilestone.1.json` | Journey, JourneyMilestone | One onboarding of five steps |
| `JourneyProgress.1.json`, `JourneyMilestoneStepProgress.1.json` | JourneyProgress, JourneyMilestoneStepProgress | Four customers halfway through it |

The page envelope, page size of 100 and `@odata.nextLink` rest on the reference's pagination section, and UTC date-times on its data types. ChurnZero's help centre was not readable, so how its screens write a renewal date is an assumption: most here are Berlin midnight in UTC, which reads as the evening before, and every eleventh is a plain date at midnight UTC.

**Settings.** The company works in Europe/Berlin. `NoticeDays`, `ContractReference` and `Currency` are its own custom fields.

**What people rely on.** Jana, Tomás and Aoife each open their own accounts in the morning, sorted by renewal. Two of the six renewals due this month are at risk. Maja Sørensen wants calls and no mail. Her address also serves a second customer, where nobody set the flag. The request follows her address, also after the first customer is erased, until the owner lifts it. Terms are confirmed from the signed order, never from the tool.

**What is wrong in it.** Two notice periods, one contract reference, one currency and one renewal date are missing. The export has no list of plays or success plans, and states every contract amount without a currency.
