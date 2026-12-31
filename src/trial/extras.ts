import type { Household, PlannedFutureLine } from "@/types/household";

/** What the person adds after the questions. Kept with the answers, so a reload rebuilds it. */
export interface Extras {
  /** Yearly family premium after work; absent means the app's estimate, 0 means not counted. */
  health?: number | null;
  /** Courses abroad, and the label of a goal each one stands in place of. */
  abroad?: { line: Omit<PlannedFutureLine, "id">; replaces?: string }[];
}

export function applyExtras(household: Household, extras: Extras | undefined): Household {
  if (!extras) return household;
  const replaced = new Set((extras.abroad ?? []).map((a) => a.replaces).filter(Boolean));
  return {
    ...household,
    ...(extras.health == null ? {} : { healthPremiumAfterJob: extras.health }),
    expenses: {
      ...household.expenses,
      plannedFuture: [
        ...household.expenses.plannedFuture.filter((g) => !replaced.has(g.label)),
        ...(extras.abroad ?? []).map((a, i) => ({ ...a.line, id: `trial-abroad-${i}` })),
      ],
    },
  };
}

/** Digits with optional commas and rupee sign; null when empty or not a number. */
export function amount(text: string): number | null {
  const t = text.trim();
  return /^₹?[\d,\s]+$/.test(t) ? Number(t.replace(/[₹,\s]/g, "")) : null;
}
