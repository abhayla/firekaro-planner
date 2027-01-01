/**
 * Lean, Regular and Fat for stopping at one age, priced from one plan so they can be compared and
 * Regular is that plan's own total. Lifestyle scales; the buffers and goals stay. The premium is the
 * one exception: less spending already holds less of it, so Lean reserves more.
 */
import { baseCorpusFor, type WithdrawalTaxProfile } from "@/lib/withdrawal-tax";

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

/** The same pricing for many stop ages: the lifestyle parts do not change with the age, so work them out once. */
export function stopAgeVariantPricer(plan: StopAgePlan, leanMultiplier: number, fatMultiplier: number) {
  const today = plan.regularTargetComponentsRealAt(0);
  // Re-worked rather than scaled: less spending also means a smaller share goes in tax (ADR-0009).
  const lifestyle = (multiplier: number) =>
    baseCorpusFor(plan.retirementAnnualExpensesToday * multiplier, plan.effectiveSWR, plan.taxProfile);
  const leanLifestyle = lifestyle(leanMultiplier);
  const fatLifestyle = lifestyle(fatMultiplier);
  return (parts: Parts) => {
    const drift = today.base > 0 ? parts.base / today.base : 1;
    const fixed = parts.total - parts.base;
    const lean = leanLifestyle * drift + fixed - parts.healthPremium + parts.leanHealthPremium;
    return {
      // With rent, both rest on little more than the floor and Lean's larger premium reserve can
      // pass Regular; whoever holds Regular has also covered the leaner life.
      lean: (plan.taxProfile.rentNetAnnual ?? 0) > 0 ? Math.min(lean, parts.total) : lean,
      regular: parts.total,
      fat: fatLifestyle * drift + fixed,
    };
  };
}

export function stopAgeVariants(plan: StopAgePlan, parts: Parts, leanMultiplier: number, fatMultiplier: number) {
  return stopAgeVariantPricer(plan, leanMultiplier, fatMultiplier)(parts);
}
