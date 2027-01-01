/** The amount needed to stop at one age, worked out again with one thing different. PURE. */
import type { Household } from "@/types/household";
import { trimmableMonthlyExpenses } from "@/lib/lever-catalog";
import { requiredMonthlyContributionFor, type RequiredContributionInput } from "@/lib/required-contribution";

export type WhatChangesInput = Pick<RequiredContributionInput, "assumptions" | "lens" | "currentYear"> & {
  /** The household as entered, before any switched-on move. */
  snapshot: Household;
  stopAge: number;
  /** Stacks the switched-on moves on a changed household, as the headline does. */
  withMoves?: (snapshot: Household) => Pick<RequiredContributionInput, "snapshot" | "assumptions" | "extraContributionSegments">;
};

export const LESS_SPENDING_A_MONTH = 10_000;
export const LATER_BY_YEARS = 3;

export interface WhatChangesRow {
  label: string;
  /** The amount left on the stop day, today's rupees. */
  need: number;
  /** `need` plus the goals paid before then: what has to be saved for. */
  inAll: number;
}

export function whatChangesNumber(input: WhatChangesInput): WhatChangesRow[] {
  const { stopAge, snapshot, lens, currentYear, assumptions } = input;
  const withMoves = input.withMoves ?? ((s: Household) => ({ snapshot: s, assumptions }));
  const solve = (changed: Household, targetAge = stopAge) => {
    const r = requiredMonthlyContributionFor({ ...withMoves(changed), lens, currentYear, targetAge, solve: false });
    return { need: r.needReal, inAll: r.progressNeedReal };
  };
  const now = solve(snapshot);
  if (!(now.need > 0)) return [];
  const { expenses, healthPremiumAfterJob } = snapshot;
  const rows: WhatChangesRow[] = [
    // Only when there is that much to take off.
    ...(trimmableMonthlyExpenses(expenses) > LESS_SPENDING_A_MONTH
      ? [
          {
            label: "Spend ₹10,000 less a month",
            ...solve({ ...snapshot, expenses: { ...expenses, avgMonthly: expenses.avgMonthly - LESS_SPENDING_A_MONTH } }),
          },
        ]
      : []),
    { label: `Stop at ${stopAge + LATER_BY_YEARS}`, ...solve(snapshot, stopAge + LATER_BY_YEARS) },
    ...(healthPremiumAfterJob === 0
      ? []
      : [{ label: "Leave out health cover after work", ...solve({ ...snapshot, healthPremiumAfterJob: 0 }) }]),
  ];
  // A change that moves nothing says nothing.
  return rows.filter((r) => r.need > 0 && (Math.abs(r.need - now.need) >= 100_000 || Math.abs(r.inAll - now.inAll) >= 100_000));
}
