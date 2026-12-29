/**
 * F9: a goal priced in another currency. Its rupee cost rises with the fee abroad and with the
 * rupee's fall, not with Indian education inflation. Pure.
 */
import type { ForeignCost, Household, PlannedFutureLine } from "@/types/household";

export type CurrencyCode = ForeignCost["currency"];

/**
 * Rupees per unit on 12 December 2026 and the rupee's yearly fall against it over 2015-2025
 * (finplann.com, from European Central Bank reference rates). Both are editable.
 */
export const CURRENCIES: Record<CurrencyCode, { rate: number; rupeeFall: number }> = {
  USD: { rate: 92.57, rupeeFall: 0.031 },
  GBP: { rate: 119.62, rupeeFall: 0.021 },
  EUR: { rate: 99.92, rupeeFall: 0.039 },
  CAD: { rate: 64.43, rupeeFall: 0.033 },
  AUD: { rate: 60.39, rupeeFall: 0.022 },
};

/** Our assumption, a little above US sticker rises of 2.9% to 3.7% for 2026-27 (College Board). */
export const DEFAULT_FEE_RISE = 0.04;
/** Our assumption for what a bank adds over the market rate. */
export const DEFAULT_MARKUP = 0.02;

export function foreignRise(f: ForeignCost): number {
  return (1 + f.feeRise) * (1 + f.rupeeFall) - 1;
}

/** The whole course in the rupees of `year`, all treated as due when it starts. */
export function foreignTodayAmount(f: ForeignCost, year: number): number {
  const g = foreignRise(f);
  let courses = 0;
  for (let k = 0; k < Math.max(1, Math.round(f.years)); k++) courses += Math.pow(1 + g, k);
  const units = Math.max(0, f.yearlyCost) * courses + Math.max(0, f.oneOff ?? 0);
  // Rises since the figures were entered still count.
  const elapsed = Math.pow(1 + g, Math.max(0, year - f.asOfYear));
  return Math.round(units * f.exchangeRate * (1 + f.markup) * elapsed);
}

/** The yearly price rise of a goal; `otherwise` is the Indian rate for its kind. */
export function goalRise(goal: Pick<PlannedFutureLine, "foreign">, otherwise: number): number {
  return goal.foreign ? foreignRise(goal.foreign) : otherwise;
}

/** Foreign goals brought up to `year`'s rupees. Returns the same object when there are none. */
export function withPricedForeignGoals(household: Household, year: number): Household {
  const goals = household.expenses.plannedFuture;
  if (!goals.some((g) => g.foreign)) return household;
  return {
    ...household,
    expenses: {
      ...household.expenses,
      plannedFuture: goals.map((g) =>
        g.foreign ? { ...g, todayAmount: foreignTodayAmount(g.foreign, year) } : g,
      ),
    },
  };
}
