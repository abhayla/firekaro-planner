import { calculateYearsToTarget, type ContributionSchedule } from "@/lib/fire-math";
import { corpusFor, type WithdrawalTaxProfile } from "@/lib/withdrawal-tax";

export interface WhatIfLevers {
  annualExpenses: number;
  monthlyContribution: ContributionSchedule;
  expectedReturn: number;
  inflation: number;
  swr: number;
  lumpSum: number;
}

export interface WhatIfInput {
  /** The planner's own headline figures, which the sandbox must start from. */
  planTarget: number;
  planYears: number;
  corpus: number;
  taxProfile: WithdrawalTaxProfile;
  baseline: WhatIfLevers;
  levers: WhatIfLevers;
}

/**
 * The plan's target and date, moved by the difference the levers make. The simple model used to
 * measure that difference leaves out much of what the planner counts, so it is never shown on its
 * own: with no lever touched the answer is exactly the plan's.
 */
export function whatIf({ planTarget, planYears, corpus, taxProfile, baseline, levers }: WhatIfInput) {
  const spendTarget = (l: WhatIfLevers) => corpusFor(l.annualExpenses, l.swr, taxProfile);
  const target = Math.max(0, planTarget + (spendTarget(levers) - spendTarget(baseline)));
  const simpleYears = (l: WhatIfLevers, goal: number) =>
    calculateYearsToTarget(
      corpus + l.lumpSum,
      goal,
      l.monthlyContribution,
      // Contributions and target are in today's rupees, so the return must be after inflation.
      (1 + l.expectedReturn) / (1 + l.inflation) - 1,
    );
  const before = simpleYears(baseline, planTarget);
  const after = simpleYears(levers, target);
  if (before === after) return { target, years: planYears };
  const measurable = [planYears, before, after].every((y) => Number.isFinite(y) && y < 100);
  return { target, years: measurable ? Math.max(0, planYears + after - before) : Infinity };
}
