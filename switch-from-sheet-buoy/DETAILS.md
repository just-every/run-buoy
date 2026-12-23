# Coming from a sheet of renewal dates: one company, one month

Not for merge. Everything here is invented: the company (Fernlight Software, 52 yearly contracts), its people and
its example.com addresses. The trial ran on a local installation with stand-ins only at the network edge: the mail
relay, the office mailbox, invoice book and bank, and the account that lets the owner's agent in. "The agent" is a
helper that had never seen Buoy and got the public pages, the old files and the owner's sentences, nothing else.
One company shows ways it can go, not a rate.

- [TABLE.md](TABLE.md): what should be true each week, written before the start
- [COUNT.md](COUNT.md): the last count, by a reader who saw only the store and the records
- [MESSAGES.md](MESSAGES.md): everything the agent told the owner in the month
- [MESSAGES-AFTER.md](MESSAGES-AFTER.md): the repeat with the cures, by a second fresh agent
- [SENT.md](SENT.md): what left, and what came back

## The answer

Yes, money reached the bank: EUR 21,630 by 29 January, EUR 14,730 of it from renewals. EUR 7,200 was owed and not
yet due. Five of the eight contracts due soon were renewed (EUR 23,400 became 21,930), one was lost (Tidemark,
EUR 5,400: reminders went out twice and the call with news came too late), two were undecided (Oakhaven EUR 3,600,
silent; Saltgate GBP 12,000). Nothing was doubled. One notice day was missed: Greywell's (EUR 3,000,
30 January) was in the store, but the owner was never told. The count found it the day before. Contacts and remarks of the five renewed customers were
lost from their records; copies stayed in the old sheet.

## Old records and what is known about them

- One Google sheet, two tabs (Renewals, Gone), hand-typed day-first dates, a customer entered twice, three missing and two wrong dates. One calendar.
- Read: Google's public interface descriptions of Sheets v4, Calendar v3 and Drive v3.
- Not readable from here: Google's help and developer pages. Assumed from second hand: a CSV download holds one
  tab as displayed, without formulas, colours or comments; a calendar export is an .ics file inside a zip.

## Steps of the move

1. Keep the sheet and the calendar. Download each tab as CSV and the calendar as .ics.
2. Set Buoy up and connect the agent (someone who manages a machine; the agent cannot do it).
3. The agent compares sheet and calendar and lists missing, impossible, turned-round and double dates.
4. The owner answers those questions. A customer without a date waits outside Buoy.
5. The agent prepares the plan: names, last covered days, notice, contact, price, remark, who wants no mail.
6. The owner reads the plan by name and approves it once.
7. The agent records the contract terms, one call for each customer. Only then do renewals open.
8. Compare number of customers and yearly sum for each currency. Work beside the sheet for a while.

Does not come along: calendar entries, other tabs, colours, comments, formulas, mail, invoices, bank. Seats, agreed
increases and "renews by itself" arrive only as a remark until the terms are recorded.

Only the owner can: approve the import, each decision and the first customer mail; save the wording; save an offer;
record that a contact agreed to be written to; know the dates that nobody wrote down; ring people.

Minutes. The agent: about 4.5 for the first answer, about 10 for the move, about 5 for the repeated move with the
cures, 2 to 9 on each working day after that. The owner: about 10 for reading, answers and approval, and
"a good quarter of an hour" for the one renewal mail (before the cure). The owner's minutes are a played owner's.

Way back:

1. Choose a day. Nobody changes Buoy after it.
2. The agent writes the customers, terms, decisions and tasks as CSV and the dates as .ics.
3. Add everybody who asked for no mail. The next program does not know them.
4. Compare count and sums with Buoy, and open the files in the other program.
5. Save an installation archive for the history. Only another Buoy can open it.
6. Use both for two weeks, then switch Buoy off.

Tried once each: the files took the agent about 4 minutes and opened in LibreOffice (not in Google, and not in a
calendar program). The archive took 40 seconds with Buoy stopped (4.0 MB, 220 tables) and went into an empty
installation with every business table identical.

## Where the sheet is better

It opens on any phone at once, costs nothing to set up, takes a customer without a date, holds any remark in any
cell, and every other program can read it. Buoy needs hosting, a mail service and somebody for the machine. The
sheet reminds nobody, keeps no yes, and let a customer stand in it twice with two prices.

Stay with the sheet if one person knows all customers by name, there are a few dozen or fewer simple yearly
contracts, nobody but the owner writes to customers, and there is no agent to keep the records. Buoy pays when an
agent does the daily reading, when notice days matter, or when someone must later show who agreed to what. It does
not send invoices or read the bank. The Friday question needed the invoice book and the bank beside it.

## Stops, worst first

| Stop | Place | State |
| --- | --- | --- |
| Wishes for no mail, contacts, prices, remarks fell away from a sheet | `src/buoy/migrate/` | mended: Bring people, prices, remarks and no-mail wishes along |
| A notice day running out tomorrow stood eleventh without a signal, or was missing from the list | `src/buoy/door/renewal-week.ts` | mended: Put a last notice day of this week at the top |
| The review showed 51 codes instead of names, and not who wants no mail | `src/buoy/ui/` imports page | mended, two commits |
| A renewal overwrote the text on the account, with contacts and remarks in it, without a word | `src/buoy/renewals/next-terms.ts` | mended: the approval quotes what it replaces; imported people and remarks live elsewhere and stay |
| Customers from a sheet had no owner, so the agent could not mark a risk or record an offer | `src/buoy/migrate/`, `src/buoy/renewals/index.ts:52` | mended for new moves. An existing installation must set the account owner and the renewal owner by hand |
| One renewal mail took five or six forms, one with a line of JSON | `src/buoy/ui/outreach.ts` | mended: one form, prefilled. Wording and offer stay steps of their own |
| The offer form began on a price for each month | `src/buoy/ui/renewals.ts` | mended |
| "The owner can turn on sending", where the switch would refuse | `src/buoy/outreach/mail.ts` | mended |
| The agent could not read back seats and price lines | `src/buoy/door/account.ts` | mended |
| The guide sent sheet owners to a terminal command; no page on the way back | `docs/move-in.md` | mended, two commits |
| Customers' pages were headed "Buoy", not the company | `src/buoy/surveys/page.ts` | mended |
| An unlabelled sum above the accounts | `src/buoy/ui/work.ts` | mended |

Shown again afterwards: the month's own store ran on the cured version, and Saltgate (notice ends today) and Greywell
(tomorrow) came first and third. A second fresh agent moved the company again, sent one permitted mail with one
approval, and recorded a renewal; contact, price and remark were still on the account.

Not mended, with the smallest cure:

- Pending approvals stand at the bottom of the Renewals page, eleven phone screens down, although the link names the
  renewal. Cure: put the named renewal's pending approval first (`src/buoy/ui/renewals.ts`).
- An agent cannot save an offer. Cure: a prepared offer that the owner approves, like an outcome.
- The check-in text is one text for all customers. Wording it for one customer changes it for the next. Cure: keep the
  wording with the permission of that renewal; needs a stored field.
- A customer without a date cannot be entered. Cure: a list of rows left out, kept after the import.
- Contract terms need one call for each customer after the move. Cure: terms in the reviewed plan.
- Silence is not counted as a risk, and no answer after a sent offer raises nothing.
- Notice only in days; "2 months" has to be converted and can be a day or two off.
- "Could not save (unauthenticated)" after the sign-in ran out between opening and pressing, in shared code:
  `src/modules/agent-door/page-style.ts:133`. Cure: words for that code, with a link to sign in.
- The guides do not say what an agent does when its copy of the company's rules runs out.
- `src/buoy/door` `import.read` is refused without `source`, though one source is all there is.
- Pages say "fingerprint", "native-currency minor units" and "Times are UTC" to an owner.
- `docs/accounts.md` calls the renewal date "the confirmed contract date"; elsewhere it is the last covered day.
- Almost every customer from a sheet shows "Unknown", because there is no billing evidence. True, but noisy.

Two tests fail for reasons of their own. `tests/first-send-journey.mjs:130` fails on the untouched base.
`tests/renewal-retention.mjs:193` forbids the text "2600", which a random record id contains now and then.

## Told to the owner and not true

- 8 January: "Dana still hasn't had your call." A call of 5 January was on record.
- 14 January: Buoy "can only send a fixed reminder text". A week later it sent the offer to Oakhaven.
- 8, 22 and 29 January: Alder Street "signed". The contract renewed by itself.
- 29 January: the list of what a renewal had replaced was too short.
- Second agent: "I think this Buoy cannot send mail." It could. The agent said so itself the same morning.
- In the first way-back calendar, 19 new years carried the old price although a rise was agreed.
- The count also calls the link in the customer mail untrue. That is the trial's local address, not the product.

## What an agent can do now that it could not

Bring people, prices, remarks and wishes for no mail in one reviewed plan; name who looks after each customer; read
back what was bought; point the owner to the exact form; see a notice day before it passes; say beforehand what a
renewal will replace and whether mail can be sent at all.

## Undo

Each cure is a commit of its own and none has a migration. Reverting one leaves the stored records readable. The
source lock must be refreshed after a revert.

## Not tried

A deployed installation, a real mail service, Google itself, a calendar program, a second colleague, more than one
month, payments through a provider, an owner who is not played, and corrections of a price after a signed renewal.
