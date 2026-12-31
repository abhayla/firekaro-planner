/**
 * The money needed to stop at one age at 3%, at the rate in use and at 4%, and how long exactly that
 * much would last. Household figures. Each row is the headline's own calculation with the rate set
 * to that row's. PURE.
 */
import { resolveEffectiveSWRByHorizon } from "@/lib/assumption-math";
import { howLongMoneyLasts } from "@/lib/money-lasts";
import { moneyAtStop, type MoneyAtStopInput } from "@/lib/money-at-stop";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";

export interface RateRow {
  rate: number;
  used: boolean;
  /** Today's rupees. */
  need: number;
  /** Null when this cannot be worked out: nothing held to take the mix from. */
  lasts: { steady: number | null; badStart: number | null } | null;
}

export interface RateTable {
  rows: RateRow[];
  rate: number;
  planToAge: number;
}

export function rateTable(input: MoneyAtStopInput): RateTable {
  const money = moneyAtStop(input);
  const planToAge = money.anchorAge + money.endYear;
  const rate = resolveEffectiveSWRByHorizon(input.assumptions, input.stopAge, planToAge);
  const held = money.pots.reduce((sum, p) => sum + Math.max(0, p.valueAtStop), 0);

  const rows = [rate, ...[0.03, 0.04].filter((r) => Math.abs(r - rate) > 0.00005)]
    .sort((a, b) => a - b)
    .map((r): RateRow => {
      const used = r === rate;
      const need = requiredMonthlyContributionFor({
        snapshot: input.snapshot,
        assumptions: used ? input.assumptions : { ...input.assumptions, swrOverride: r },
        lens: input.lens,
        targetAge: input.stopAge,
        currentYear: input.currentYear,
        solve: false,
      }).needReal;
      if (!(held > 0 && need > 0)) return { rate: r, used, need, lasts: null };
      // The row's amount at the stop, held the way the money is held now.
      const result = howLongMoneyLasts({
        ...money,
        stopYear: money.workStopsYear,
        savedAt: undefined,
        pots: money.pots.map((p) => ({ ...p, valueAtStop: (p.valueAtStop * need) / held })),
      });
      return {
        rate: r,
        used,
        need,
        lasts:
          result.status === "ok"
            ? { steady: result.steadyRunsOutAge, badStart: result.badStartRunsOutAge }
            : null,
      };
    });
  return { rows, rate, planToAge };
}
