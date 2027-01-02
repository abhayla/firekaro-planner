/**
 * A date also has to be one the money reaches the plan-to age from, in steady markets, with locked
 * money only when it opens and rent and tax counted: the run the screens already show. The first
 * test, the amount, is `derive()`'s FIRE number.
 */
import type { Household } from "@/types/household";
import type { Assumptions } from "@/types/assumptions";
import type { DeriveLens } from "@/lib/derive";
import type { DeriveOverrides } from "@/lib/derive-overrides";
import { moneyAtStop } from "@/lib/money-at-stop";
import { howLongMoneyLasts } from "@/lib/money-lasts";

/** No age above this is quoted, so none above it is looked for. */
export const LATEST_QUOTED_AGE = 70;

type MoneyLastsAsk = {
  snapshot: Household;
  assumptions: Assumptions;
  lens: DeriveLens;
  stopAge: number;
  currentYear: number;
  overrides?: DeriveOverrides;
  anchorAge?: number;
};

// One age change asks the same run many times over. The key is every input by value, so an edit
// anywhere is a new key.
const asked = new Map<string, boolean>();
const KEPT = 400;

export function moneyLasts(input: MoneyLastsAsk): boolean {
  const key = JSON.stringify(input);
  let answer = asked.get(key);
  if (answer === undefined) {
    answer = runLasts(input);
    if (asked.size >= KEPT) asked.delete(asked.keys().next().value!);
    asked.set(key, answer);
  }
  return answer;
}

function runLasts(input: MoneyLastsAsk): boolean {
  const run = howLongMoneyLasts(moneyAtStop(input));
  // Nothing to pay for, or stopping at the plan-to age itself, leaves nothing to run out.
  if (run.status === "no-spending" || run.status === "past-plan") return true;
  return run.status === "ok" && run.steadyRunsOutAge === null;
}
