/** The amount needed to stop at one age, worked out again with one thing different. PURE. */
import { requiredMonthlyContributionFor, type RequiredContributionInput } from "@/lib/required-contribution";

export type WhatChangesInput = Pick<
  RequiredContributionInput,
  "snapshot" | "assumptions" | "lens" | "currentYear" | "extraContributionSegments"
> & { stopAge: number };

export const LESS_SPENDING_A_MONTH = 10_000;
export const LATER_BY_YEARS = 3;

export function whatChangesNumber(input: WhatChangesInput): { label: string; need: number }[] {
  const { stopAge, ...rest } = input;
  const needFor = (snapshot = rest.snapshot, targetAge = stopAge) =>
    requiredMonthlyContributionFor({ ...rest, snapshot, targetAge, solve: false }).needReal;
  const now = needFor();
  if (!(now > 0)) return [];
  const { expenses, healthPremiumAfterJob } = input.snapshot;
  const rows = [
    {
      label: "Spend ₹10,000 less a month",
      need: needFor({ ...rest.snapshot, expenses: { ...expenses, avgMonthly: expenses.avgMonthly - LESS_SPENDING_A_MONTH } }),
    },
    { label: `Stop at ${stopAge + LATER_BY_YEARS}`, need: needFor(rest.snapshot, stopAge + LATER_BY_YEARS) },
    ...(healthPremiumAfterJob === 0
      ? []
      : [{ label: "Leave out health premiums", need: needFor({ ...rest.snapshot, healthPremiumAfterJob: 0 }) }]),
  ];
  // A change that moves nothing says nothing.
  return rows.filter((r) => r.need > 0 && Math.abs(r.need - now) >= 100_000);
}
