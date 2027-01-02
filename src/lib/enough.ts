/**
 * The second test of "enough": the money also has to last to the plan-to age after a bad start
 * (shares fall as work stops, then two flat years), with locked money only when it opens and rent
 * and tax counted. The first test, the amount, is `derive()`'s FIRE number.
 */
import type { Household } from "@/types/household";
import type { Assumptions } from "@/types/assumptions";
import type { DeriveLens } from "@/lib/derive";
import type { DeriveOverrides } from "@/lib/derive-overrides";
import { moneyAtStop } from "@/lib/money-at-stop";
import { howLongMoneyLasts } from "@/lib/money-lasts";

/** No age above this is quoted, so none above it is looked for. */
export const LATEST_QUOTED_AGE = 70;

export function survivesBadStart(input: {
  snapshot: Household;
  assumptions: Assumptions;
  lens: DeriveLens;
  stopAge: number;
  currentYear: number;
  overrides?: DeriveOverrides;
  anchorAge?: number;
  /** Spending after the stop as a share of today's, for Lean and Fat. */
  spendScale?: number;
}): boolean {
  const run = howLongMoneyLasts(moneyAtStop(input));
  // Nothing to pay for, or stopping at the plan-to age itself, leaves nothing to run out.
  if (run.status === "no-spending" || run.status === "past-plan") return true;
  return run.status === "ok" && run.badStartRunsOutAge === null;
}
