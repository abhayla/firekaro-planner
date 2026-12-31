import { toMonthly } from "@/lib/cashflow";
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
  /** What is saved each month now. Left unset, it follows income less tax less spending. */
  monthlyContribution?: number;
  expectedReturn?: number;
  inflation?: number;
  swr?: number;
  /**
   * One-time money today: received (positive) or paid out (negative). Money received is held like
   * the household's funds, shares, gold and deposits. Either way the plan earns the same rate.
   */
  lumpSum?: number;
  healthcareInflation?: number;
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
  /** Price the target for stopping at this age; unset follows the saved plan. */
  targetAge?: number;
  /** Years until NPS is taken; goes with `targetAge`, as the FIRE screen's solver pins it. */
  npsExitYears?: number;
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

const total = (rows: Investment[]) => rows.reduce((sum, i) => sum + i.value, 0);

/** Adds money in the household's own mix; with nothing to copy it goes into mutual funds. */
function withMoneyReceived(investments: Investment[], amount: number): Investment[] {
  const held = total(investments.filter((i) => SPREAD_OVER.has(i.type)));
  if (held <= 0) {
    return [
      ...investments,
      { id: "what-if-lump-sum", type: "MutualFunds", value: amount, ownerId: "Joint" },
    ];
  }
  const factor = 1 + amount / held;
  return investments.map((i) => (SPREAD_OVER.has(i.type) ? { ...i, value: i.value * factor } : i));
}

/**
 * Takes money out: savings that can be sold first, then everything else except property.
 * What is still unpaid after that is returned, so it cannot silently vanish.
 */
function withMoneyPaidOut(investments: Investment[], amount: number) {
  let left = amount;
  let rows = investments;
  for (const from of [
    (i: Investment) => SPREAD_OVER.has(i.type),
    (i: Investment) => i.type !== "RealEstate",
  ]) {
    const held = total(rows.filter(from));
    if (left <= 0 || held <= 0) continue;
    const taken = Math.min(left, held);
    rows = rows.map((i) => (from(i) ? { ...i, value: i.value * (1 - taken / held) } : i));
    left -= taken;
  }
  return { investments: rows, unpaid: Math.max(0, left) };
}

/** Changes today's spending; a cut deeper than the everyday figure comes out of the regular bills. */
function withSpending(household: Household, extraPerYear: number): Household {
  const { expenses } = household;
  const everyday = expenses.avgMonthly + extraPerYear / 12;
  if (everyday >= 0) return { ...household, expenses: { ...expenses, avgMonthly: everyday } };
  const perMonth = (r: (typeof expenses.recurring)[number]) =>
    toMonthly({ amount: r.amount, period: r.frequency });
  const bills = expenses.recurring.reduce((sum, r) => sum + perMonth(r), 0);
  const keep = bills > 0 ? Math.max(0, 1 + everyday / bills) : 0;
  return {
    ...household,
    expenses: {
      ...expenses,
      avgMonthly: 0,
      recurring: expenses.recurring.map((r) => ({ ...r, amount: r.amount * keep })),
    },
  };
}

const moved = (next: number | undefined, from: number): number =>
  next !== undefined && Number.isFinite(next) && Math.abs(next - from) > 1e-9 ? next - from : 0;

export function whatIf(input: WhatIfInput) {
  const { household, assumptions, lens, currentYear, baseline, changes, targetAge: targetRetirementAge, npsExitYears } = input;
  const next: Assumptions = { ...assumptions };
  const shift = (keys: readonly (typeof RETURN_KEYS | typeof INFLATION_KEYS)[number][], by: number) => {
    if (!by) return;
    for (const key of keys) next[key] = Math.min(0.5, Math.max(0, (next[key] ?? 0) + by));
  };
  shift(RETURN_KEYS, moved(changes.expectedReturn, baseline.expectedReturn));
  shift(INFLATION_KEYS, moved(changes.inflation, baseline.inflation));
  if (changes.healthcareInflation !== undefined && changes.healthcareInflation >= 0) {
    next.healthcareInflation = changes.healthcareInflation;
  }
  if (changes.swr !== undefined && changes.swr > 0) next.swrOverride = changes.swr;
  if (changes.stepUpPercent !== undefined && changes.stepUpPercent >= 0) {
    next.householdSavingsStepUpPercent = changes.stepUpPercent;
  }

  const extraSpend = moved(changes.annualExpenses, baseline.annualExpenses);
  const spent = extraSpend ? withSpending(household, extraSpend) : household;
  const saving = changes.monthlyContribution;
  const solve = (h: Household, blendedReturnPinned?: number, taxedAs?: Investment[]) => {
    const plan = derive(h, next, lens, {
      currentYear,
      blendedReturnPinned,
      taxedAs,
      targetRetirementAge,
      npsExitYears,
    });
    if (saving === undefined || saving < 0) return plan;
    const by = saving - plan.monthlyContribution;
    return by === 0
      ? plan
      : derive(h, next, lens, {
          currentYear,
          blendedReturnPinned,
          taxedAs,
          targetRetirementAge,
          npsExitYears,
          monthlySavingShiftReal: by,
        });
  };

  const lump = changes.lumpSum ?? 0;
  if (!lump) return { ...solve(spent), unpaidBill: 0 };
  // Money in or out changes how much there is, not what the plan earns on it.
  const rate = solve(spent).blendedReturn;
  if (lump > 0) {
    const investments = withMoneyReceived(household.investments, lump);
    // With no savings yet there is no tax mix to copy, so the planner's cautious one stays.
    const nothingSaved = !household.investments.some(
      (i) => i.value > 0 && !(i.type === "RealEstate" && i.realEstateRole === "PrimaryResidence"),
    );
    const taxedAs = nothingSaved ? household.investments : undefined;
    return { ...solve({ ...spent, investments }, rate, taxedAs), unpaidBill: 0 };
  }
  const paid = withMoneyPaidOut(household.investments, -lump);
  const afterBill = solve({ ...spent, investments: paid.investments }, rate);
  // Selling can free locked or taxed money on paper; a bill must never bring the date nearer.
  const result = {
    ...afterBill,
    yearsToRegular: Math.max(afterBill.yearsToRegular, solve(spent).yearsToRegular),
  };
  // A bill bigger than the savings would mean borrowing, which the planner cannot model:
  // no date is better than a flattering one.
  return paid.unpaid > 0
    ? { ...result, yearsToRegular: Infinity, projection: [], unpaidBill: paid.unpaid }
    : { ...result, unpaidBill: 0 };
}
