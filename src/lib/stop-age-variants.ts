/**
 * Lean, Regular and Fat for stopping at one age, priced from one plan so they can be compared and
 * Regular is that plan's own total. Lifestyle scales; the buffers and goals stay. The premium is the
 * one exception: less spending already holds less of it, so Lean reserves more.
 */
import { corpusFor, type WithdrawalTaxProfile } from "@/lib/withdrawal-tax";

interface Parts {
  base: number;
  total: number;
  healthPremium: number;
  leanHealthPremium: number;
}

export interface StopAgePlan {
  retirementAnnualExpensesToday: number;
  effectiveSWR: number;
  taxProfile: WithdrawalTaxProfile;
  regularTargetComponentsRealAt: (t: number) => Parts;
}

export function stopAgeVariants(plan: StopAgePlan, parts: Parts, leanMultiplier: number, fatMultiplier: number) {
  const today = plan.regularTargetComponentsRealAt(0);
  const drift = today.base > 0 ? parts.base / today.base : 1;
  const fixed = parts.total - parts.base;
  // Re-worked rather than scaled: less spending also means a smaller share goes in tax (ADR-0009).
  const lifestyle = (multiplier: number) =>
    corpusFor(plan.retirementAnnualExpensesToday * multiplier, plan.effectiveSWR, plan.taxProfile) * drift;
  return {
    lean: lifestyle(leanMultiplier) + fixed - parts.healthPremium + parts.leanHealthPremium,
    regular: parts.total,
    fat: lifestyle(fatMultiplier) + fixed,
  };
}
