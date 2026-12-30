# Goal: include tax on withdrawals in the FIRE number

Approved by Abhay on 2026-12-29 (step B of the feature plan, "with tax line"). Decision: ADR-0009.

**Why:** the number and date ignored tax on what a retired household withdraws, so both were optimistic.

**Done when:**
- Every place that shows a FIRE number or a monthly withdrawal includes the tax.
- The dashboard and reports show the yearly tax included.
- Saved history and locked plans from the earlier method are not compared with new ones.
- People with older history see one dismissible note.

**Release note:** run `npm run prisma:migrate:deploy` before restarting the API (adds `expense_snapshots.method`).
