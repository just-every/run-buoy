# Decision · Compare the same renewals on both sides

**Keep the approval and the decision closed.** Exclude both yearly amounts
when the effective contract for those dates disagrees with the original
rate or currency. Keep independent deals, even on the same account and day.

## What the manager saw

In a fictional December 2053 book, Oak renewed from $1,200 to $1,500.
Fir churned from $300. Later papers changed Oak's original rate to $1,250
and Fir's currency to EUR. On January 1 the manager saw these differences.

| View | Assigned build | Candidate |
| --- | --- | --- |
| Forecast USD | 3 pairs, $2,300 → $2,150 | 1 of 3, $800 → $650 |
| Forecast EUR | 1 pair, €420 → €420 | 1 of 1, €420 → €420 |
| Retention by due term | Elm and Ash comparable | Same pairs and amounts |
| Closed forecast | 4 actuals, error −$150 | 2 of 4, error unavailable |
| Approval-date report | $300 growth and $300 loss | Both excluded, $150 contraction remains |
| Portfolio Retention | One exception, balances unavailable | Same exception, link to December renewals |

Both USD changes were −$150. Two unsupported movements cancelled.
Only Elm's contraction holds. Oak's approval cannot prove $250 of growth
from the corrected price.

## Manager action

Open **Renewal forecast and confirmed changes**, select the due month
or quarter and **Compare confirmed changes**. Check account filters,
especially coming from portfolio Retention. Approval dates can differ.

Follow **Check contract rates**. Have an owner or admin review both papers
in **Recurring contract history**. Correct only a verified recording error.
Matching yearly rates and currencies can restore the pair without reapproval.
Earlier weeks keep their evidence. A separate follow-up kept its priority
but lost the disputed $12,000 rate used to rank it.

## Reversal and cleanup

Revert the candidate commit and rebuild. No migration is needed. Reopening
the same disposable store on each build twice reproduced its live and saved
figures, including the old overstatement on rollback.
[Local journeys](../tests/contract-comparisons.mjs) close their workers and
stores. Remove only the evidence directory created for the run.
