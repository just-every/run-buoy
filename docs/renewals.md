# Renewal decisions

Record the outcome, the reason and the evidence behind a renewal decision. Preparation saves a draft; a person’s approval records the decision. With separate consent and under company policy, an agent can [record a prepared outcome](/docs/agents#from-an-empty-installation-to-a-decided-renewal), which names the agent and its sponsor. A recorded outcome cannot be undone.

## Prepare a decision

Open the account and review its **Recorded evidence** and current renewal terms. In **Prepare a renewal decision**, choose an **Outcome**:

- **Renewed** — the customer accepted the renewal.
- **Churned** — the customer will not renew.
- **Deferred** — the decision is deferred.

Enter **Decision reason** and **Decision evidence reference**, then select **Prepare decision**. Use a reference your team can check, such as the signed order or the customer’s confirmed response. Buoy retains the reference; it does not copy the external document.

Owners, admins and members can prepare a decision. A scoped [agent](/docs/agents) can prepare one too. Preparation alone changes no renewal outcome.

When just one agreement ends on the account date, the account and the
named renewal share one final answer. If you recorded the answer on the
account first, follow **Review the named renewal** to confirm it with the
yearly amount. A renewal can still be for more or less. The account answer
stays in history without an amount. A later deferral leaves the answer in place.

When several agreements end together, record each answer on its own
renewal. The date alone cannot identify which agreement the customer meant. The
customer file says **review renewals** when the date is ambiguous.

### Review conflicting decisions

Start at **Conflicting decisions** on the home page or in the selected
person’s workspace. Choose a date to see that month’s results across the
accounts you can read. Choose the account to compare **Renewal decisions**
against the signed order with the account owner. If you can only see the
dates, ask an owner or admin to check the evidence. Record what you learn
in a follow-up task before contacting the customer. The later approval
does not settle a disagreement.

Both entries stay in history. The term remains unresolved and contributes
neither a win nor a loss. A separate signed successor can establish continued
coverage without resolving the earlier decision. In the renewals CSV,
**Counted** identifies a distinct term. **Decision** preserves the recorded
answer. Check **Open question** for conflicts. **Amount a year after** stays
blank for a conflict and shows zero for a confirmed loss.

### Check a rate corrected after approval

On the renewal board, look under **Recorded decisions** for final answers.
The stage and forecast category in **Snapshot movement** are history.
A deferral stays in the pipeline while a final answer is due.

Open **Renewal forecast and confirmed changes** from home. Choose the month
or quarter in which the term ended, then **Compare confirmed changes**.
From the portfolio Retention summary, **Compare renewals due this month**
or **Compare renewals due this quarter** opens those dates in Forecast.
Select your filters there. Account scopes and filters can differ.
Read the comparable count and the two yearly amounts for each currency.
Both amounts cover exactly the contracts listed under **See confirmed
results**. An unchanged net difference can hide an expansion and a loss.

Under **Check contract rates**, follow the renewal to compare the original
rate, the approved result and the correction for those dates. An owner or
admin can open **Recurring contract history** and check the signed order.
Keep the decision closed. If the correction is accurate, leave the change
unresolved. Only record another version when the evidence warrants it.
The comparison returns if the effective original currency and annual rate
agree again and the other checks still pass.

In the renewals CSV both yearly amounts are blank for a disputed source.
**Open question** preserves the approval amounts and identifies the
correction. **Counted** still identifies a distinct term.

## Finish a deferred contract renewal

A deferral records the decision to wait. If the terms were corrected, the
original approval keeps the old date and amount in history. The renewal
board, [forecast](#forecast-and-weekly-snapshots) and offer review use the
corrected paper, even when only the rate changed. When the renewal ID stays
the same, the renewal record and `buoy.account.inspect` show these terms
under `currentTerms` alongside the original deferral. A later contract has
its own renewal.

Use **Offer for the next term** to revise the offer. Leaving the first day
and quantities blank uses the day after the corrected end and the products
and quantities on that paper. For a term corrected to end on February 28,
2054, the default is March 1. Saving the offer sends nothing and gives no
permission to send. If the renewal changed during review, reload it and
check the dates, quantities and price before approving a new offer.

Buoy sends no message about a deferred renewal and answers "This renewal is closed". Send the offer
your own way, then use **Record that the offer was sent**. This section covers recorded contracts.
A deferred renewal read from Stripe alone takes no final answer.

When the customer answers, choose **Prepare a renewal outcome** on the
renewal, or have the agent prepare it as follows.

1. Read the **worklist** cohort of `buoy.renewals.list`. Find the deferred
   row by account and corrected `dueOn`. Use its `renewalId` and compare
   the customer's answer with its `arrMinor` in the displayed currency.
   An older installation may already have a separate opportunity for the
   correction. Use the ID on the worklist in either case.
2. Call `buoy.renewal.prepare` with the account ID and a payload containing
   that renewal ID, the final outcome, `resultArrMinor`, reason and evidence.
   For example, if the yearly rate changed from 300000 to 360000 USD cents
   in a correction and the customer accepted 330000, choose
   `renewed-with-contraction`. An answer without a renewal ID earns no
   retention credit.
3. Review the corrected dates and both rates in **Pending renewal approvals**.
   Approve the proposal there or have the agent pass the proposal ID to
   `buoy.renewal.record` under company policy. The receipt's `renewalDate`
   is the account date. Its `effect` identifies the term just decided.
   If the source changes, read the worklist and prepare again.
   To retry a recording, repeat the same call with the same idempotency key.

The decisions report keeps the deferral and final answer with their own
dates and rates. Check `buoy.renewals.retention` for one result in the
corrected due period. If a correction changed the amount on the same dates,
retention keeps both sources visible and the result unresolved until the
final answer establishes the comparison.

## Approve the decision

An owner or admin reviews the proposal in **Proposals awaiting review and approval history**. Check the outcome, reason, evidence reference and retained snapshot in **Proposal audit**, then select **Approve renewal decision**.

Owners and admins get a notice when a proposal waits, by email if they chose that. For a renewal it names the customer, the answer, the yearly rate before and after, the next terms and who prepared it. The reason and the evidence stay in Buoy.

The approved record appears under **Renewal decisions**, with the outcome, reason, evidence, renewal date, person who recorded it and date of recording. Repeating approval of the same proposal preserves the original approval and does not duplicate the decision.

### Approve several in one go

When more than one outcome waits, **Waiting for your approval** on the renewals page links to one
page with all of them, the first renewal date first. Each shows the customer, the price and the
price until now, the length, the first day, the last covered day, the last day to give notice, and
every sentence the renewal itself shows before its own button. An outcome prepared without next
terms says that it states none. Read them, tick those you mean and select **Approve what I ticked**.
Nothing is ticked for you, and the Enter key in a tick box approves nothing.

An agent can also give you a link with several offers filled in, with or without a message to the
customer. The same page then shows those offers, whether the price is for each month, each year or
the whole term, and for a message the person, how you know they want it and every word. Only the
owner can approve an offer with a message.

Each one is checked and recorded on its own, as if you had pressed the button on its renewal. The
answer lists every customer you ticked:

- **Done**: recorded or saved, and the message handed to the mail service if there was one.
- **Already there**: it was approved before, so nothing was done twice.
- **Look at this one**: the offer is saved, but its message was refused or nobody can say whether it
  left. Or Buoy cannot tell whether this one was saved. Open the renewal before you answer again.
- **Not approved**: it changed after you opened the page, was prepared anew, or failed. The reason
  stands beside it, and the others are not held up.

A page shows up to 20, or up to 10 when a message goes with one of them, because Cloudflare limits
how much one press can do. One press answers one page. If a press still reaches that limit, the
answer names what was approved and what was not. Tick the rest and press again: nothing is done
twice. Two prepared outcomes for the same customer
cannot both go through: the first changes the account, and the second has to be prepared again.
Recorded outcomes cannot be undone. An offer can be changed until the customer's answer is recorded,
and a message that left cannot be taken back. Only the owner or an administrator can use the page.
Agents can prepare and give you the link; they cannot press.

An approved or recorded renewal is a decision, not proof that the customer renewed. **Billing** beside it says what the account's reported [subscription](/docs/agents#carry-billing-evidence) shows:

- `confirmed`: a new term that starts on or after the end of the decided term has begun by the observation date.
- `awaiting`: the observation still shows the earlier term.
- `contradicted`: it shows a cancellation and no new term.
- `not-reported`: the account carries no subscription observation.

Awaiting and contradicted renewals of confirmed terms count as unresolved in renewal reports and have no closed actual in the forecast. Accounts without a subscription observation keep counting the decision. The observation is carried evidence, not provider verification.

## Answer a customer who asks for contact

Open **Customers who asked you to get in touch** in the Inbox or on the account. This list includes accounts with no active owner. Check it again before acting. The first page counts all requests you can see. The Inbox shows the 100 longest waits and how many more there are. Check individual accounts or return as you deal with the oldest.

- **Ask us to get in touch** opens one request on that message. **Stop these messages** on the same message withdraws it, even if nobody has seen it yet. Leave it closed. Do not call, write or mark it answered. A repeated click cannot undo the stop. One-click unsubscribe and **Record an opt-out** under **Customer messages** have the same effect on that message.
- A request on **another message** can still be open, even on the same renewal. Recording **Someone here wants no mail** on the account also leaves requests open. If the list says **No more messages**, do not write. A person can phone or meet the requester if that is still what they want. Never substitute another contact for a missing name.
- Record what you actually did and choose **Mark as answered** on that request. If the customer asks again on the page after the mark, the new time identifies a new request. Neither asking nor marking gives permission to send. Respect every stop. For a later permitted message, staff must record fresh permission.

**Your inbox** keeps earlier notices. An active account owner can get a signal when the customer uses the page, including a staff email or digest according to preferences and delivery checks. Both the request and its withdrawal can arrive together. **Mark read** changes only the notice. Buoy arranges no call and sends no reply to the customer.

When upgrading from before 0.1.38, review the list once. It can include replies already handled by staff. A stop on that message still wins. [Who sees what, agents and going back](https://github.com/just-every/run-buoy/blob/main/docs/agent-door.md#customers-who-ask-for-contact).

## Keep the original terms

A decision stays attached to the renewal date and source snapshot it approved. Refreshing an account’s terms later does not rewrite earlier decisions. An outcome alone does not advance the account’s renewal date; use **Refresh account sources** when you have confirmed new terms.

To explain what the renewals due last quarter kept, follow [renewals by due date](https://github.com/just-every/run-buoy/blob/main/docs/renewal-retention.md).
In a checkout, open `docs/renewal-retention.md` for the matching read-only example of later answers, corrected dates and the next term.

An agent can prepare the outcome together with the next terms the customer agreed. The proposal then lists every part before you approve: the answer, the next terms and what they bring, the new renewal date, the notice period and whether it changes, and whether they are exactly the offer you saved: the same price, length, quantity and first day. If not, it names what is the same and what differs. While nothing shows that the offer was sent, it says so. One approval by an owner or admin records all of it. The running terms still count until the next ones start. A recorded outcome cannot be undone.

Pending proposals are bound to the account revision. A source refresh, another approval or task completion changes it. If Buoy marks a proposal stale, review the current account and prepare a new proposal before approval.

For follow-up actions before a decision is ready, use a [playbook](/docs/playbooks).

## Confirmed-term renewal pipeline

Open **Renewal pipeline** from Accounts. An owner/admin first records a confirmed
recurring contract on the account. **Configure renewal generation** sets 0–730
whole UTC lead days and the stage names. The hourly job and successful native
source writes use the same once-per-contract-period generation rule. Changing a
source within a period refreshes that opportunity; changing the period creates
another and keeps the earlier history. A correction stays on the same
opportunity while the customer has not answered. When no terms carry its dates any
more, it moves to the terms that replaced them, with its owner, stage, offer and
history. If those already have an opportunity of their own, the two become one and
the history says so. It keeps the messages to the customer of both, with their answer
links, and the remarks, tasks and paperwork of both. A permission to write that named
the other one holds for the same person and the same text. The messages of both count
together: nobody gets a second one, and after two there is no third.
Nothing is recorded as won or lost. A final answer fixes the opportunity’s date. A deferral leaves
the [corrected terms open for a final answer](#finish-a-deferred-contract-renewal).

The board and list show quarter, stage, owner, forecast, risk reasons, expected ARR
in the contract’s native minor units. The notice deadline uses confirmed notice
days for the selected renewal, or matching account terms when the renewal has no
confirmed notice days. Stages in use cannot be removed until their opportunities
are moved.

A company can [delegate internal pipeline updates](/docs/agents#delegate-a-renewal-pipeline-update)
on open renewals to a signed Business agent. The sponsoring owner or admin
must own both the account and the renewal. Check the agent and sponsor in
history. Staff keep control of ownership and approved outcomes.

Expected ARR is a yearly rate, also when the term is shorter. Beside it Buoy shows
the signed term: a customer who signed USD 420.00 a month for three months has an
expected ARR of USD 5,040.00 and a signed term of USD 1,260.00 in all, which is
also what renewing on the same terms would bring. The contract end is the last
covered day. Terms that do not cover whole months show no term total.

Record the next terms as soon as they are agreed, with their own first day. The
running terms stay in force until then, and the new ones take over by themselves.
The account shows both. When a paper corrects terms you already recorded, choose
those terms under **These terms correct recorded ones**, also if the paper was signed
later or the first day changed. The corrected terms then count from the start. Terms
that already have the next ones recorded open no renewal of their own.

A year is easily mistyped, and terms with the wrong year would count as a second term.
Buoy therefore asks before it saves anything when the last day is whole years away from
the renewal date of the account, when whole years after the recorded terms stay without
terms, when the same source is already recorded for the same days of another year, or
when a day is ten or more years away. Check the signed paper. Correct the dates, or
choose the recorded terms under **These terms correct recorded ones** if those have the
wrong year. If the paper really says so, tick **The year is right**.

A new renewal is **Not judged** until a person, or an agent with that consent,
sets a forecast. Terms an agent recorded under company policy say so and name the
agent. They are not shown as confirmed by a person.

### One agreement, counted once

A customer can have a recorded contract and a reviewed Stripe subscription for the
same agreement. When both state the same currency and the same yearly amount to the
cent, and a billing period ends where the contract does, now or some periods on, Buoy
takes them as one. The renewal then says **One agreement with Stripe subscription**,
where its sum comes from and where its day comes from. The day is always the
contract's.

When both cover the same days and the sums, the currencies or the days differ, or when
two subscriptions could be the one contract, Buoy asks: **One agreement or two?** Until somebody
answers, the forecast counts the contract alone and shows the subscription's amount
apart, as a sum in doubt. The question stands on the renewal, under **Sums in doubt**
in the forecast and in the [working list of an agent](/docs/agents#work-a-week-of-renewals).
An owner or admin answers it there, and so can an agent that may record contracts:

- **One agreement. The sum in the recorded contract is right.**
- **One agreement. The sum that Stripe bills is right.**
- **Two agreements. Both count.**

One answer settles it for that subscription, also for its later billing periods and
for corrected terms. Another answer takes its place at any time. An answer changes no
contract and no billing. Record the outcome on the contract's renewal, where it counts.

### Hear of the last days to give notice

Every Monday from 8 am, in the time zone of your task dates, Buoy mails each
colleague the customers they look after whose last day to give notice comes within
14 days and who have no recorded answer. The mail names each day, what the terms
are worth, what they do if nobody acts, and where the offer stands. Nobody gets a
mail with nothing in it. No agent is needed for this.

- While a colleague is away, their named cover gets the mail.
- The owner gets the customers that nobody looks after, those named for a
  colleague who has not signed in yet, and those a colleague may not open. A
  customer who can sign in is no colleague: where an older version recorded one
  for an account, the owner gets that day and reads why.
- A customer comes back in the next weekly mail until the answer is recorded.
- A day that becomes known only during the week, and would pass before the next
  mail could help, is mailed at the next hourly check from 8 am, once.
- A day that had already gone by when Buoy first knew of it is named once, while
  its terms still run. If it went by before this week, it waits for the weekly mail.
- A contract without a day to give notice, which nobody confirmed renews itself, is
  named by its last day instead, once, in the weekly mail up to 60 days before. The
  mail says that no day to give notice is recorded. If the contract is recorded so
  late that it ends before the next weekly mail could help, the mail comes at the next
  hourly check from 8 am. A confirmed automatic renewal, or a subscription that runs
  on by itself, is not named so. After that one mail the contract stays on the list on
  the pages until it ends or the answer is recorded.
- One mail names up to 100 days. What is left comes a week later.
- A notice period longer than the renewal lead time makes no difference.
- A contract and a subscription that are one agreement are named once, on the
  contract's day. When renewals were joined or terms corrected, only the day that
  counts now is named.
- Each sum stands in its own currency. A sum [in doubt](#one-agreement-counted-once)
  is named as one and is in no total. The mail and the list on the first page use
  billing observations through the current UTC date, even when your local date
  is still a day behind. Days left to give notice follow your task time zone.
- A colleague who asked for no mail gets none. The owner gets their customers
  instead. If the owner asked for none either, nobody is mailed, and the list says so.

**The first mail after you turn this version on.** It comes on the first day from
8 am, to the same people. It holds the days of the next two weeks, counted from
Monday, then the contracts that end within 60 days without a day to give notice, and
then the days that had gone by while their terms still run, newest first, up to 100
in all. A company with years of old renewals gets no flood: terms that have ended are
not named, nobody gets a second long mail before the next Monday, and the number that
is left stands at the end. Coming from 0.1.37 or later, only those contracts are new,
and a colleague who already had this week's mail reads them on Monday.

**Turn it off.** Weekly mail starts On, even with no customers or mail service
set up. To avoid the first mail, pause it before importing or, for records
already here, before 8 am or while mail is off. An owner or administrator opens
**Task reminders and cover** at `/app#task-cover`, sets **Weekly mail about last
notice days** to **Off** and chooses **Save reminder timing**. Reopen the panel
to confirm Off or have an authorized agent [check the switch](/docs/agents#check-weekly-staff-mail-before-importing).
It stops for everybody, and the list on the pages stays.

A notice period that nobody recorded gives no day, so Buoy cannot name that day. It
names the end of the contract instead, which can be too late to give notice: record
the notice period from the contract.

The mail goes to colleagues only. A customer's stop does not hold it, and nothing is
sent to a customer. A colleague with an
[assigned profile](https://github.com/just-every/run-buoy/blob/main/docs/roles.md)
gets the customer's name and the dates, without amounts or the offer.

The same list stands on top of the accounts page and of **Your workspace**, with
who was mailed and when. The owner and administrators also see what goes to each
colleague. When there are days to show, the list says if mail is off. A mail the
provider refused counts as nobody told; one whose result is unknown is not sent
again.

### Decide whether to offer another term

Open the renewal before anybody asks the customer. Under **Offer for the next term**,
an owner or admin saves either no offer, or an offer with its length and its price
for each month, each year or the whole term, together with where the decision was
made. The offer also keeps a quantity for each product and a first day. Left empty,
these are the present quantities and the day after the last covered day. The page shows
what the offered term would bring, and history keeps every change. An offer saved
before quantity and first day were kept is never called exactly the offer: save it again. Agents who can
read the renewal see the decision and its link. It sends nothing and is not the
customer's answer, which stays a separate decision. Once that answer is recorded,
on the renewal or from the account page for the same date, the offer can no longer change. A draft
outcome prepared before the offer was saved must be prepared again.

After you sent the offer, use **Record that the offer was sent** with the day and what
shows it. The renewal then says that no answer is recorded yet, until an outcome is.
Saving another offer starts this over. An agent that may record the customer's answer
may record this too, whoever owns the account or the renewal.

### Offer it and write to the customer in one step

**Offer it and write to the customer in one step**, on the renewal, opens one page
with the offered price and term, today's terms, the person, how you know they want
the message, and every word they will read. An agent can give you the link with
everything filled in. One button answers all of it: Buoy saves the offer, records
that this person may get this message, sends it once through this installation's
mail service, and records that the offer went out once the mail service took it.

Nothing is saved or sent before you press. If the price, the text, the person or the
renewal changed since the page opened, the answer does not count and the page shows
the new state. The approved text has to name the offer. Someone who asked for no mail
cannot be written to here either. When the mail service refuses the message, the offer
stays saved and the page says that nothing went out. Only the owner can open this
page and answer. An administrator can save the offer alone, on the renewal. The
customer has agreed to nothing by it.

### Let renewals signed exactly as offered go without asking

Under **Renewals signed exactly as offered**, an owner can let an agent record a
renewal without asking a person when the signed paper is the saved offer in price,
length, quantity and first day, replaces nothing already agreed and changes no notice
period. It is off until
an owner chooses it. Such an answer then counts as `standard` work in the company
policy, whatever its amount. Anything that differs in one point is asked as before.

The company policy still decides. If it blocks commitments or money, or keeps a daily
limit on them, this choice changes nothing. An answer prepared before the choice keeps
waiting. **Ask me again** ends it at once, and it also ends when the owner who chose it
is no longer an active owner. The same section lists every renewal recorded this way,
and the renewal itself names the owner who allowed it.

### Record paperwork for a renewal

Open the renewal for the contract period you reviewed. In **Record renewal
paperwork**, an owner or admin can confirm the notice period, auto-renewal, price
uplift and termination rights. Save each term with the document or clause you
checked. **Renewal paperwork** shows the value, reference, person and date for
each confirmation. Use **Save signed document** to attach the signed document's
HTTPS link and signing date, including after an outcome is approved.

Source refreshes retain these confirmations and the signed document on the
selected period. A new period starts with its own paperwork. If a renewal changes
while you are editing, use **Reload this renewal to review the current paperwork**
before saving. Confirming notice days clears the warning about unmatched notice terms
and keeps other recorded risks. An installation archive carries the paperwork and
its confirmation history.

Open a renewal to see its **Renewal readiness checklist** and **Draft customer
timeline**. The default pipeline opens 120 UTC days before renewal. A longer notice
period can end before that: such a renewal opens 30 days before its last notice day. If your
company configured another lead time, the checklist opens within those 120 days
as soon as the opportunity exists. Owners and admins can follow the links to
notice terms, current stakeholder roles, pending success goals, linked work and
reviewed Stripe observations. The draft uses the recorded notice deadline and
renewal date for discussion with the customer. A notice deadline before the
readiness window prompts review on the opening day.

For confirmed native terms, the checklist compares ARR with a unique reviewed
Stripe subscription for the same term and currency. Open Stripe opportunities
need those independent terms for an ARR comparison. For an approved Stripe
opportunity, the readiness check compares the current verified snapshot with
approved ARR. Stale or incomplete evidence leaves readiness unavailable and
earlier reconciliations remain in history. A matching read resolves the billing
check independently of stakeholder and goal evidence.

**Define or preview a renewal field** accepts the same typed definition JSON as
account fields. **Edit renewal custom fields** records values and a source. Formula
previews evaluate all current opportunities and display ten real renewals and ten
associated accounts without saving. Formula explanations and actor/time/source
old–new history stay beside the selected opportunity. Typed segment paths begin
`records.renewal.`; all conditions for that related kind bind to one opportunity.

From a selected opportunity prepare renewed, renewed-with-expansion,
renewed-with-contraction, churned or deferred. Supply expected outcome ARR in native
minor units, a reason code and evidence. A separate owner/admin approval checks
the current account and opportunity revisions. Churn requires zero ARR; expansion
must exceed the prior expected ARR and contraction must be lower. Replays do not
create another outcome. Approved outcomes retain their source snapshot.

Confirmed native terms and reviewed Stripe subscription bindings both generate opportunities,
and [one agreement counts once](#one-agreement-counted-once).
Stripe opportunities retain their exact subscription period and source observation.
A successful connected source inside its freshness threshold can refresh an open
opportunity; failed, stale or disconnected sources cannot generate or reconcile.
A subscription absent from a later response is unknown, not a verified cancellation.

Approval never updates billing. For a Stripe opportunity, the next successful
provider sync separately compares subscription ARR with the approved expectation.
The record shows matched or mismatched, provider actual ARR, the signed difference,
time and source reference. Its history keeps earlier differences, and its original
approved source is unchanged. Native confirmed terms without a provider link keep
a pending reconciliation label. Archives retain these facts and source history,
while fresh provider credentials are required to read the source after restore.

## Forecast and weekly snapshots

Open **Renewal forecast** from the renewal pipeline, or visit `/app/forecast`.
Choose a UTC month or quarter and filter by CSM, team or current segment. Each
renewal shows native expected ARR beside USD, its exact reporting-rate table and
source, the retained source reference, and any missing input. Reports use the
explicit rates configured under **Revenue and retention**; missing rates do not
become zero. Source amounts stay unchanged when reporting rates change.

Every ARR total is a yearly rate. **Signed terms in all** adds what the signed
terms are worth and says how many of them are known. **Not judged** counts open
renewals without a forecast from anybody. They count in the expected and best
case, never in commit or at risk.

Two kinds of unanswered renewals count as zero in every forecast figure and are
listed apart with their yearly amount: those you decided not to offer another term,
and those whose recorded terms have already ended. Record the outcome to close them.
**In doubt, not in any total** is the amount of subscriptions that may be the same
agreement as a recorded contract. Answer under **Sums in doubt** to count it or leave
it out.

Expected and best-case ARR sum open opportunities plus known closed actuals.
Commit and worst case include commit opportunities plus those closed actuals;
at-risk ARR includes open at-risk opportunities. These are unweighted judgments,
not guaranteed predictions. A native closed actual is an outcome a person approved
or an agent recorded under company policy, held back while reported billing does not show the new term; a Stripe actual requires a later provider observation. Deferred, open or
missing actuals remain unavailable, including for a closed period.

**Confirmed renewal changes** compares recorded contracts with known
results, currency by currency. A dispute about the decision or a
[corrected rate](#check-a-rate-corrected-after-approval) keeps a distinct
term in the coverage count. Its actual and change are unknown. Other
pairs remain usable. The full actual and accuracy stay unavailable.
`buoy.renewals.forecast` reports `missing_actual`. For older weekly snapshots
Buoy checks the terms in the snapshot against contract versions and account
answers recorded by capture. Reviewing a dispute leaves the snapshot intact.

A deferral alone leaves the expected amount unknown. A correction supplies
the open rate in the corrected period. On a term corrected to USD 3,600 a
year, an offer of USD 3,300 leaves USD 3,600 in the forecast until the
customer's answer is recorded. The [final approval](#finish-a-deferred-contract-renewal)
then supplies the result, subject to the same billing checks.

An owner/admin can **Capture this week’s forecast**. The hourly job also captures
once per UTC week (Monday through Sunday). Repeating capture keeps that week’s
original amounts, categories, sources and rates. Select a retained snapshot to
see stage/category/outcome movement and the USD difference. Snapshot and current
figures each name their rates; their difference can include a rate-table change,
not just a commercial change. Current access and membership filters apply to both
sides. An evaluation date selects period closure; it never reconstructs past
sources.

Owners/admins can override a category, and an assigned CS manager can override
only readable, fully visible commercial records on accounts currently owned by an active direct report. Assigning the renewal itself to a team member never extends authority over an outside-team account.
**Override reason** is required. The actor, UTC time, prior/new category and reason
stay in history. Changed source revisions, closed renewals and withdrawn team or
profile authority refuse the override. Overrides invalidate prepared outcomes.

For a closed month or quarter, **Closed-period accuracy** compares a pre-close
weekly snapshot with actual ARR only when both sides contain the same complete
cohort and every actual/rate is available. It shows signed and absolute USD error;
missing coverage remains explicit. Archives retain snapshot inputs, rate versions,
overrides and source-linked actuals. Account erasure withdraws that account’s
current and retained forecast items.
