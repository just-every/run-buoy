**No customer, renewal, payment or customer mail was lost, doubled or recorded early; but one stored sentence is untrue (Lumen's card "charged"), a few are stale or go beyond the papers, and three people who refused surveys are marked mailable.**

IDs are the first 8 characters. "Papers" = office notes and bank files.

## 1. The move (loaded 28 Dec 2026)

| | Old export | Store | Result |
|---|---|---|---|
| Customers | 210 | 210 | none missed, doubled, invented |
| Contacts | 420 | 420 | 1 changed: Yusuf Moreau (Indigo Care), two addresses in one field |
| Notes with text | 270 | 270 | same |
| Open tasks | 36 | 36 | same |
| Running playbooks | 6 | 6 | label only; export has no steps |
| Refused mail | 7 opt-out + 3 survey-only | 7 stopped | the 3 are "not-stopped" |
| Yearly EUR | 618,840 | 618,840 | same |
| Yearly USD | 272,880 | 272,880 | same |
| Yearly GBP | 237,000 | 237,000 | same |

- **Survey-only refusals:** Diego Ueda (Marlow Outdoor), Viggo Ibsen (Garnet Couriers), Carla Novak (Kelp Care). None was mailed. `buoy_mail_optouts` holds 16 scrambled addresses I could not match to people.
- **Contracts:** 208 of 210 match exactly. Two differ, marked as Maren's decisions:
  - Umber Bikes: two licences merged, ending 30 June 2027; the EUR 4,320 part runs to 4 July.
  - Hollow Freight: no end date in the export; 24 August 2027 is labelled "not a signed end".
- **Left out:** 16 lost or prospect companies (24 contacts, 9 notes) and two open tasks: "Win-back call" (Juniper Dental), "Prepare board slides".

## 2. Contracts ending in January (11)

New terms run one year from the day after the old last day.

| Customer, last day | Papers | Before → after | Recorded |
|---|---|---|---|
| Harrowgate, 10 Jan | left, mail 8 Jan | GBP 24,000 → 0 | 8 Jan |
| Bluecrane, 11 Jan | FD-01, 6 Jan | EUR 18,000 → 18,000 | 8 Jan |
| Kestrel, 14 Jan | FD-02, 12 Jan | USD 9,600 → 12,000 | 15 Jan |
| Ostrava, 14 Jan | FD-03, 13 Jan | EUR 7,200 → 4,800 | 15 Jan |
| Tallow, 17 Jan | FD-04, 14 Jan | EUR 4,800 → 4,800 | 15 Jan |
| Nimbus, 19 Jan | FD-05, 19 + 21 Jan | USD 30,000 → 30,000 | 22 Jan |
| Lumen, 21 Jan | went on by itself | GBP 12,000 → 12,000 | 22 Jan |
| Pike Street, 24 Jan | no answer | USD 6,000, open | no outcome |
| Verdigris, 26 Jan | FD-06, 26 Jan | EUR 15,000 → 15,000 | 29 Jan |
| Quillon, 27 Jan | FD-07, 27 Jan | EUR 36,000 → 37,800 | 29 Jan |
| Saffron, 31 Jan | decides in February | EUR 7,680, open | no outcome |

Store and papers agree on every amount and date. Maren approved all nine outcomes (`agent_door_approvals`). Nimbus was recorded only after the second signature.

## 3. Yearly sum

| | Before | Under contract 1 Feb | Buoy's current versions, added up |
|---|---|---|---|
| EUR | 618,840 | 610,560 | 618,240 |
| USD | 272,880 | 269,280 | 275,280 |
| GBP | 237,000 | 213,000 | 237,000 |

- The last column still includes Harrowgate, Pike Street and Saffron, whose contracts have ended.
- **Renewed: 8** (7 signed, 1 by itself).
- **Lost: 1**, Harrowgate, GBP 24,000: chose another tool.
- **Undecided: 2**, Pike Street USD 6,000, Saffron EUR 7,680.

## 4. Money

All 8 bank lines are in the store. Nothing is shown as paid without one.

| Still owed | Amount |
|---|---|
| 20444 Saffron, overdue | EUR 7,680 |
| 20462 Ostrava, second half | EUR 2,400 |
| 20466 Verdigris, due 25 Feb | EUR 15,000 |
| 20370 Indigo Kitchens, overdue | USD 7,800 |
| 20464 Nimbus, due 20 Feb | USD 30,000 |
| 20308 Thistle Kitchens, overdue | GBP 1,920 |
| 20465 Lumen, card refused | GBP 12,000 |

**To return: EUR 18,000 to Bluecrane** (20460 paid on 15 and 27 January). Visible in the billing text and task dc627667 (Priya, 5 Feb), but not as a figure: the credit field is 0.

## 5. Mail to customers (3 left)

| To | Sent | In Buoy |
|---|---|---|
| Rosa Lindqvist, Kestrel | 8 Jan | accepted |
| Milan Horak, Ostrava | 8 Jan | accepted, "replied" |
| Carl Munro, Pike Street | 22 Jan | accepted, no answer |

- The agent asked for each; Maren approved each. None went to anyone who refused mail (Greta Tallow included), and none went twice.
- **Milan's "reply"** is only a press on the mail's link two minutes after sending. The papers do not mention it, and Priya's notice is unread, with no task.
- "Maren says it arrived" (744216f1, c302c9ab) has no proof in the papers.
- 22 internal reminders failed, and are shown as failed.

## 6. Tasks (99: 46 closed, 53 open)

- **Overdue on 1 February: 16.** Fourteen are moved-in routine tasks. Two concern money: f987cda2 (Thistle, due 11 Jan) and 96847b08 (Indigo, due 18 Jan). No paper shows that anyone asked.
- **No task:** checking payment of 20462 (second half), 20464 and 20466, which have only due dates; ending Harrowgate's service on 10 January.
- **Closed but not done: 11**, each saying so and replaced; six are copies rebuilt on 4 January. No open duplicates.

## 7. Untrue or too sure

1. **Untrue:** Lumen's decision 2d177745 says "card charged on 25 January". It was written on 22 January; the card was refused. Billing is right, the decision was never corrected.
2. **Stale:** Quillon's renewal still lists "Not signed" as a risk.
3. **Wrong day:** task 1a990e7a (Pike Street) says the last talk was on 30 September; the stored note says 1 October.
4. **Too early, then corrected:** Verdigris's complaint was marked settled on 8 January and reopened minutes later.
5. **Not in the papers, so unchecked:**
   - Ostrava's second half due 22 March
   - Bluecrane "confirm" the double payment
   - Quillon's old terms continuing, agreed by mail
   - service kept on for Pike Street to 24 February and Saffron to 28 February
   - due dates of 20460, 20461, 20463 and 20467
