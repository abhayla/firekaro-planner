/**
 * The money needed to stop at one age at 3%, at the rate in use and at 4%, and how long exactly that
 * much would last. Household figures. Each row is the headline's own calculation with the rate set
 * to that row's. PURE.
 */
import { howLongMoneyLasts } from "@/lib/money-lasts";
import { moneyAtStop, type MoneyAtStopInput } from "@/lib/money-at-stop";
import { requiredMonthlyContributionFor, type RequiredContributionInput } from "@/lib/required-contribution";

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

export type RateTableInput = MoneyAtStopInput &
  Pick<RequiredContributionInput, "extraContributionSegments">;

/** `usedOnly` works out the rate in use alone, for a caller that wants no other row. */
export function rateTable(input: RateTableInput, { usedOnly = false } = {}): RateTable {
  const money = moneyAtStop(input);
  const planToAge = money.anchorAge + money.endYear;
  const needAt = (assumptions: typeof input.assumptions, overrides: typeof input.overrides) =>
    requiredMonthlyContributionFor({
      snapshot: input.snapshot,
      assumptions,
      extraContributionSegments: input.extraContributionSegments,
      lens: input.lens,
      targetAge: input.stopAge,
      currentYear: input.currentYear,
      overrides,
      solve: false,
    });
  // The headline's own rate, which can be above the table rate when few years are left.
  const headline = needAt(input.assumptions, input.overrides);
  const rate = headline.swrUsed;
  // With nothing invested there is no mix to hold the row's amount in.
  const invested = input.snapshot.investments.some((i) => (i.value ?? 0) > 0);

  const rows = [rate, ...(usedOnly ? [] : [0.03, 0.04].filter((r) => Math.abs(r - rate) > 0.00005))]
    .sort((a, b) => a - b)
    .map((r): RateRow => {
      const used = r === rate;
      // The rate also moves the medical buffer, so each row is worked out from the start. The other
      // rows are priced at exactly the rate they name.
      const assumptions = used ? input.assumptions : { ...input.assumptions, swrOverride: r };
      const overrides = used ? input.overrides : { ...input.overrides, tableRateOnly: true };
      const need = used ? headline.needReal : needAt(assumptions, overrides).needReal;
      const own = used ? money : moneyAtStop({ ...input, assumptions, overrides });
      const held = own.pots.reduce((sum, p) => sum + Math.max(0, p.valueAtStop), 0);
      if (!(invested && held > 0 && need > 0)) return { rate: r, used, need, lasts: null };
      // The row's amount at the stop, held the way the money is held now.
      const result = howLongMoneyLasts({
        ...own,
        stopYear: own.workStopsYear,
        savedAt: undefined,
        // The row's amount is what is needed on the stop day: earlier goals came out of savings.
        goals: own.goals.filter((g) => g.year >= own.workStopsYear),
        pots: own.pots.map((p) => ({ ...p, valueAtStop: (p.valueAtStop * need) / held })),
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
