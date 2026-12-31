import { computed } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";
import { runStressScenarios } from "@/lib/stress-test";

/** The one stress run every screen reads, so no two screens can fail a different number of tests. */
export function useStressRun() {
  const fire = useFireDerive();
  return computed(() =>
    runStressScenarios({
      annualExpenses: fire.annualExpensesToday.value,
      swr: fire.effectiveSWR.value,
      expectedReturn: fire.blendedReturn.value,
      totalCorpus: fire.totalCorpus.value,
      annualIncomeTotal: fire.householdAnnualIncome.value,
      annualTaxTotal: fire.householdAnnualTax.value,
      // ADR-0006 Phase 1b — the kernel triple, so the scenarios run the SAME nominal model as the
      // headline (headline target incl. family layer + reservation, nominal returns, the step-up
      // inflow). Without it the absolute years-to-FIRE here contradicted the hero.
      // Phase 1d — and the target grows at `effectiveTargetGrowthNominal`, the rate the headline
      // was actually solved at, not at the raw spending basket (only the base leg's rate).
      taxProfile: fire.taxProfile.value,
      fireNumberToday: fire.fireNumber.value,
      targetGrowthNominal: fire.effectiveTargetGrowthNominal.value,
      contributionSchedule: fire.nominalContributionSchedule.value,
      expectedReturnSchedule: fire.expectedReturnSchedule.value,
      headlineYears: fire.yearsToRegular.value,
      planYears: fire.planToAge.value - fire.anchorAge.value,
    }),
  );
}
