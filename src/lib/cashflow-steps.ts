/** One bar of the monthly cash flow chart: it floats from `base` up to `base + value`. */
export interface CashflowStep {
  label: "Income" | "Tax" | "Expenses" | "Not invested" | "Covers the family" | "Left to save" | "Short";
  base: number;
  value: number;
}

export interface CashflowInput {
  income: number;
  tax: number;
  expenses: number;
  /** Money kept aside by choice, as stored: only what is left over can be. */
  notInvested: number;
  /** What the plan saves. Never negative. */
  saved: number;
}

/** Spending beyond take-home. PURE. */
export function shortfallOf(income: number, tax: number, expenses: number): number {
  return Math.max(0, expenses - (income - tax));
}

/** Below this a month, a gap is rounding between the household and one member's figures. */
const COVER_FLOOR = 500;

/**
 * Income, then each thing that takes from it, then what is left. Money spent beyond take-home shows
 * as "Short". A member who saves less than their own figures leave is covering someone else. PURE.
 */
export function cashflowSteps({ income, tax, expenses, notInvested, saved }: CashflowInput): CashflowStep[] {
  const steps: CashflowStep[] = [{ label: "Income", base: 0, value: income }];
  let left = income;
  const take = (label: CashflowStep["label"], value: number) => {
    if (value < 0.5) return;
    left -= value;
    steps.push({ label, base: Math.max(0, left), value });
  };
  take("Tax", tax);
  take("Expenses", expenses);
  take("Not invested", Math.min(notInvested, Math.max(0, left - saved)));
  if (left - saved >= COVER_FLOOR) take("Covers the family", left - saved);
  steps.push(
    left < -0.5
      ? { label: "Short", base: 0, value: -left }
      : { label: "Left to save", base: 0, value: Math.max(0, left) },
  );
  return steps;
}
