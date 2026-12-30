import { derive, type DeriveLens } from "@/lib/derive";
import type { Assumptions } from "@/types/assumptions";
import type { Household, Investment } from "@/types/household";

/**
 * The What-If sandbox runs the planner itself on a changed copy of the plan, so it counts
 * everything the headline counts (tax, planned goals, health cover, the bridge to 60) and an
 * untouched lever gives exactly the plan's answer.
 */
export interface WhatIfChanges {
  /** Today's yearly spending. */
  annualExpenses?: number;
  /** Fixes what is saved each month. Left unset, it follows income less tax less spending. */
  monthlyContribution?: number;
  expectedReturn?: number;
  inflation?: number;
  swr?: number;
  /** One-time money received today, invested like the household's present savings. */
  lumpSum?: number;
  /** Yearly rise in what is saved, above inflation, in percent. */
  stepUpPercent?: number;
}

/** The plan's own figures for the levers that move by a difference. */
export interface WhatIfBaseline {
  annualExpenses: number;
  expectedReturn: number;
  inflation: number;
}

export interface WhatIfInput {
  household: Household;
  assumptions: Assumptions;
  lens: DeriveLens;
  currentYear: number;
  baseline: WhatIfBaseline;
  changes: WhatIfChanges;
}

const RETURN_KEYS = [
  "equityReturn",
  "debtReturn",
  "realEstateReturn",
  "goldReturn",
  "npsReturn",
  "ppfReturn",
  "epfReturn",
  "internationalReturn",
  "reitReturn",
  "cryptoReturn",
] as const;

const INFLATION_KEYS = [
  "inflation",
  "healthcareInflation",
  "educationInflation",
  "housingInflation",
] as const;

/** Holdings a windfall is spread over. Locked money, property, crypto and company stock are left out. */
const SPREAD_OVER: ReadonlySet<Investment["type"]> = new Set([
  "Stocks",
  "MutualFunds",
  "International",
  "REIT",
  "Gold",
  "FD",
]);

/**
 * The windfall is invested the way the household already invests, so it does not change the mix
 * the planner earns on. With nothing to copy it goes into a fixed deposit.
 */
function withLumpSum(investments: Investment[], amount: number): Investment[] {
  const held = investments.reduce((s, i) => s + (SPREAD_OVER.has(i.type) ? i.value : 0), 0);
  if (held <= 0) {
    return [...investments, { id: "what-if-lump-sum", type: "FD", value: amount, ownerId: "Joint" }];
  }
  const factor = 1 + amount / held;
  return investments.map((i) => (SPREAD_OVER.has(i.type) ? { ...i, value: i.value * factor } : i));
}

const moved = (next: number | undefined, from: number): number =>
  next !== undefined && Number.isFinite(next) && Math.abs(next - from) > 1e-9 ? next - from : 0;

export function whatIf(input: WhatIfInput) {
  const { household, assumptions, lens, currentYear, baseline, changes } = input;
  const nextAssumptions: Assumptions = { ...assumptions };
  const shift = (keys: readonly (typeof RETURN_KEYS | typeof INFLATION_KEYS)[number][], by: number) => {
    if (!by) return;
    for (const key of keys) {
      nextAssumptions[key] = Math.min(0.5, Math.max(0, (assumptions[key] ?? 0) + by));
    }
  };
  shift(RETURN_KEYS, moved(changes.expectedReturn, baseline.expectedReturn));
  shift(INFLATION_KEYS, moved(changes.inflation, baseline.inflation));
  if (changes.swr !== undefined && changes.swr > 0) nextAssumptions.swrOverride = changes.swr;
  if (changes.stepUpPercent !== undefined && changes.stepUpPercent >= 0) {
    nextAssumptions.householdSavingsStepUpPercent = changes.stepUpPercent;
  }

  let nextHousehold = household;
  const extraSpend = moved(changes.annualExpenses, baseline.annualExpenses);
  if (extraSpend) {
    nextHousehold = {
      ...nextHousehold,
      expenses: {
        ...household.expenses,
        avgMonthly: Math.max(0, household.expenses.avgMonthly + extraSpend / 12),
      },
    };
  }
  if (changes.lumpSum !== undefined && changes.lumpSum > 0) {
    nextHousehold = {
      ...nextHousehold,
      investments: withLumpSum(household.investments, changes.lumpSum),
    };
  }

  const saving = changes.monthlyContribution;
  return derive(nextHousehold, nextAssumptions, lens, {
    currentYear,
    ...(saving !== undefined && saving >= 0 ? { monthlyContributionReal: saving } : {}),
  });
}
