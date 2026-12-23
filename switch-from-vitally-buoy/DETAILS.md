# From Planhat to Buoy: one invented company, one month

Not for merge. Everything here is invented. One company shows ways it can go, not a rate.

Fernlight Desk sells support software to 210 customers. Maren Quist owns it, Dov Abara and Priya Lund look after customers. They left Planhat for Buoy between 28 December 2026 and 4 January 2027 and lived on Buoy to 1 February 2027. The company's agent had the company's facts, the old export, the public guides and what Maren said. Mail, bank, card and Planhat were stand-ins at the network edge. The product was real.

## Files

- `TABLE.md`: what should be true, written before the move, with later corrections
- `COUNT.md`: the last count, made by a reader who saw only the store, the mail service's record, the bank lines, the office notes and the old export
- `MESSAGES-TO-MAREN.md`: every message of the agent to the owner, and its own list of what was not right
- `SENT.md`: the customer mails, and what customers did

## Outcome

- 11 contracts ended in January. 8 went on, 1 left, 2 are undecided (Pike Street USD 6,000, Saffron EUR 7,680).
- Yearly sum under contract: EUR 618,840 to 610,560, USD 272,880 to 269,280, GBP 237,000 to 213,000. With the two undecided customers: EUR 618,240, USD 275,280, GBP 213,000.
- Lost: Harrowgate Mutual, GBP 24,000. A new head of support chose the tool they knew. The old score was 9 of 10.
- Paid on renewed contracts: Bluecrane EUR 18,000, Ostrava EUR 2,400 of 4,800, Tallow & Reed EUR 4,800, Quillon EUR 37,800, Kestrel USD 12,000. An older Nimbus invoice, USD 30,000, was paid too. Bluecrane paid EUR 18,000 twice, and it is on a colleague's list to return.
- No customer, renewal, bank line or customer mail was missed, doubled or lost. One stored sentence is untrue: Lumen's renewal says its card was charged. It was refused.

## Which pages could be read, and what is assumed

Planhat was chosen because more of its field names, limits and gaps could be read. `docs.planhat.com`, `help.planhat.com`, `www.planhat.com` and `docs.vitally.io` could not be opened from this machine. The shapes come from:

- the public Airbyte connectors `source-planhat` and `source-vitally` (streams, fields, paging)
- search extracts of the Planhat API pages for licence, company, end user, note, line item, product, issue and opportunity
- search extracts of the Planhat help pages on Export to Excel, the field glossary, data models, task dates, marketing mail and NPS
- the Planhat page on data export, which says that logs, activities and mails cannot be exported and that a health history export exists
- a public migration guide that says playbook templates, automation rules and health profiles are not in the API

Known from these: a licence's `toDate` is the first day of the next term unless `toDateIncluded` is true. A notice period counts only where the licence renews by itself. Lists come in pages of at most 2,000, companies 5,000.

Assumed: the words for company status and renewal status, invoice dates as days since 1970, the columns of the health history file, the opt-out from mail as the company's own custom field "Marketing opt-out", and the words for the state of a playbook.

## The connection

The guides connect an outside agent through Business. Without it, `/mcp` answers 401. The shortest honest local step was a signed stand-in for Business on the same computer, with the scopes the guides name. Nothing in the product was changed for it.

## How long it took

| Step | Agent | Owner (estimate) |
| --- | --- | --- |
| Read the old records, say what changes, prepare the import | 3 min | 10 min: read, two answers, one press |
| Enter contracts, tasks, invoices; judge the old score; plan January | 7 min | 15 min: second press, ten prices |
| January, eight turns | 34 min | about 2 hours: calls not counted |
| The way out | 3 min | 5 min: seven files |

Before the first cure another agent tried with the general file import alone. It got customers and dates in, and left contacts, notes, tasks, owners, amounts and no-mail requests behind. It put hand entry at 326 entries, 6 to 8 hours.

## The stops, worst first

| # | What stopped the company | State |
| --- | --- | --- |
| 1 | An API export of Planhat had no way in. People, notes, tasks, owners, amounts and no-mail requests stayed behind | Mended: "Bring a Planhat API export through the reviewed import" |
| 2 | The Planhat workbook brought lost customers in as live ones | Mended: "Keep lost customers of a Planhat workbook out of the live accounts" |
| 3 | No next step could be put on a healthy customer whose contract ends soon. The January plan had to be written beside the renewal date, where nobody is reminded | Mended for agents: "Let an agent put the next step of any open renewal on the customer's colleague" and the commit that shows it on the renewal's page. People in the app still meet the refusal: `src/buoy/work.ts:33` |
| 4 | Work brought over, and renewal steps, never reminded anyone | Mended: "Remind the colleague of work brought over and of renewal steps" |
| 5 | A reminder whose subject passes 200 characters was refused by the mail relay: 22 reminders in January | Mended: "Send the reminder of a task with a long title" |
| 6 | A customer mail could not say the price | Mended: "Let a renewal message carry the offer the company saved". It still cannot say what is bought (seats, plan) |
| 7 | To let Buoy write to one person, the owner had to tick through 210 boxes or paste JSON | Mended: "Record who may get a renewal message on the page of that renewal" |
| 8 | After a signed renewal no work could be added, though the money and a refund were still to come | Mended: "Take a colleague's next step on a renewal after it is decided" |
| 9 | No way out in files another product can read. The archive restores only Buoy | Mended: "Let the owner take the company's records to another product" and three commits after it |
| 10 | The import page showed the owner IDs, not names | Mended for Planhat. Other sources still show IDs: `src/modules/import-kit/src/door/planning.ts:23` |
| 11 | The working list put contracts in euros and pounds at the bottom, also those ending first | Mended: "Order the working list by days left when a currency has no exchange rate" |
| 12 | The customer's page said "Buoy", not the company's name, with two alike buttons touching | Mended: "Show customers the company's name on the pages they open" |
| 13 | The offer form took a price per month first, though the owner thinks in the whole term | Mended: "Take an offered price for the whole term first, as the page compares it" |
| 14 | The import tool named columns it then refused | Mended: "Say which columns a Planhat export takes" |

## Not mended, with the smallest cure

| Place | What a real owner still stumbles over | Smallest cure |
| --- | --- | --- |
| Billing record of a customer | One invoice, one due date. No instalments, no second payment, no refund. The EUR 18,000 to return is only a sentence and a task | A table of invoices and payments. It needs a migration |
| Agent connection | An agent outside needs Business. Without it 401 | A key the owner makes for their own agent |
| Local installation | It opens on one computer. Dov and Priya could not have used it | Say this at the top of `docs/RUN-LOCALLY.md`, and that a team needs hosting |
| `docs/playbooks.md:53` | Only the owner and administrators record work as done. Colleagues did the work, and the owner got an "Escalated, overdue" mail for much of it | Let the colleague a task belongs to record its result. This changes a stated rule |
| Contacts brought over | "Asked for no surveys" is counted at the import and then not kept. Four people. Nothing was sent to them | Keep it as its own stop beside the no-mail stop |
| `account.contract` | One start and one end. No month-to-month, and two licences with different ends do not fit. One customer has a planning date that is no contract end | An open end, and more than one running contract |
| Renewal messages | One check-in text and one review text for all customers | Several saved texts |
| Mail text | Dates in customer mails read 2027-01-24 | Write the day in the company's own way |
| Customer contacts page | Says that no contact is recorded for people who were brought over | Read the same list as the renewal page |
| Renewal titles in approvals | A replaced step can only be "completed", though nobody did it | A "replaced" result |
| `buoy.import.read` | Returns no customers while a new plan waits | Return the last applied state beside the plan |
| `src/base`, install | "cached Node runtime is unsafe or incomplete" on a clean machine. `docs/RUN-LOCALLY.md` names an older tool version than the pinned one. `AGENTS.md` links a skill that is not there | Correct the message and both pages |
| `RELEASE.json` | Says that imports of real accounts stay paused, while the guide invites one | Make both say the same |
| Failing before this work | `AGENT-005 EMAIL-002 the first customer message waits for the owner and a lasting yes can be taken back` expects `approval_evidence_changed` and gets `native_conflict` (`tests/first-send-journey.mjs:130`) | Decide which answer is right |

## The old score

Two months before a decision in 2025 and 2026, 8 of 12 customers who later left were green. Of 85 green customers 8 left, of 44 red ones 1 left. In 9 of 12 losses a note said that the contact person had left, 47 to 83 days before the end. The agent told Maren this, proposed one rule (call the successor within a week), and kept the score as a file and a number on the page. Harrowgate had the same note and a 9, and it left.

## Going back: what the files hold

The owner downloaded seven files on the Backups page on 1 February: 210 customers, 418 people, 219 contract lines, 85 renewals, 99 tasks, 480 notes and scores, 3 messages. A second reader got only these files, without Buoy:

- All files parsed. Who owes what, who left, who must get no mail and what is due this week could be read plainly.
- It could not tell which contracts renew by themselves, and it had to work out which contracts still run. Both were mended afterwards. The first helps only companies that move in from now on.
- After the cure the lines marked "in force" add up to EUR 610,560, USD 269,280 and GBP 213,000, the same as the independent count.

They leave out payments one by one, signed documents, the words of mails, custom fields, playbook definitions, approvals and the audit log.

## What was not tried

- Loading the files into a real other product, or into Planhat
- A real Planhat or Vitally export. Vitally has no way in of its own
- Hosting, a real mail provider, a real Business connection
- The archive (`rer export`) and restoring it
- Two colleagues working at the same time, and undoing the import after work had begun
- More than 210 customers
