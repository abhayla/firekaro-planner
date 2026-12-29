# ADR-0009: The FIRE number includes tax on living off the corpus

- Status: Accepted (build approved by Abhay, 2026-12-29)
- Partly supersedes: ADR-0003, only its statement that the 3.5% rate absorbs tax on withdrawals.
  Lot-by-lot capital gains tracking stays out of scope.

## Context

The number assumed every withdrawn rupee could be spent. A household living on deposit interest or
selling investments pays tax, so the number was too small and the date too early.

## Decision

`src/lib/withdrawal-tax.ts` works out the tax on a year's draw, and the corpus must pay spending
plus that tax at the same safe withdrawal rate.

- New regime, per owner, with the current year's slabs and rates.
- 80% of every equity or other-gains sale is treated as long-term gain.
- All deposit interest is taxed, spent or not. EPF and NPS money counts as deposits after work ends.
- Before 60, sales come from the money that can be reached, so that money decides the gains mix.
  The mix (before 60 or after) with the higher tax sets the number.
- Pension, rent and EPS pension are taxed on the largest owner's return.
- One-off goals are grossed up for the tax on selling to pay for them.
- **Tax limits rise with prices.** The approved design held them at today's rupee amounts. Measured
  over 30 to 40 years that pushed sample households' retirement out to absurd ages, because inflation
  alone would move a modest draw into the top slab.

## Consequences

- Numbers rise and dates move later. Sample households, default view: Sharmas +14 months, Mehtas
  +2 years 1 month, Iyers +2 years 8 months, Mauryas +4 years.
- Money held mostly in deposits needs much more, since all its interest is taxed.
- Saved history and locked plans from the earlier method are not compared with new ones
  (`FRAME_VERSION = "adr-0009"`, `ExpenseSnapshot.method`).
- Tax law changes move the number: the slabs come from `src/lib/tax.ts`.

- Public pages take "EPF and PPF" as one figure and tax it as EPF.
- Taxed deposit interest is capped at 2.4 times the yearly draw, so very low withdrawal rates still
  give a number.

## Known gaps

- The locked-money (bridge) check does not tax deposit interest, so it can be optimistic for money
  held in deposits (it did not before this change either).
- Lean and Fat ages on the milestones card are worked out differently from their amounts.
- Before 60, even a very small reachable holding decides the gains mix, which can overstate the tax.

## Not covered

Rebalancing advice, the old regime, short-term gains, and moving money between spouses.
