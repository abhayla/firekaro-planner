# ADR-0011: A let property is sold or kept, never both

- Status: accepted (2027-01-02)

## Decision
Each property that is not the home carries an optional `whenYouStop`: `Sell` or `Keep`.

- **Kept:** its value is not spendable money (it stays in net worth). Its rent, less upkeep,
  municipal tax and its own income tax, pays spending for life.
- **Sold:** its value is counted after selling cost and tax, from its sale age. Its rent stops.
- **Not answered:** both are worked out and the later FIRE date is used; on a tie, the later age
  from which the money lasts, then selling. One choice is used on every screen. "Stop today" shows
  the lower monthly figure. The screen says what was assumed.

A rent is linked to its property by `sourceEntityId`. Unlinked with one property: that property's.
Unlinked with several: counted only in the "kept" working. `none`: a rent from no listed property,
always counted.

## Consequences
No database change: the answer rides `subtypeData`, the link uses the existing column.
Before this, any counted property dropped all rent.
