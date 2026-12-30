import { computed } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";
import { useHouseholdStore } from "@/stores/household";
import { computeFreedomScore } from "@/lib/freedom-score";
import { healthCoverAdequacy, householdLifeCover, lifeCoverAdequacy } from "@/lib/adequacy";

/** The one Freedom Score, so the dashboard and the Health Score screen cannot differ. */
export function useFreedomScore() {
  const fire = useFireDerive();
  const household = useHouseholdStore();
  return computed(() => {
    const fh = fire.memberFinancials.value;
    const monthlyBurn = fh.annualExpenses / 12;
    return computeFreedomScore({
      savingsRatePercent: fh.savingsRatePercent,
      dtiPercent: fh.monthlyTakeHome > 0 ? (fh.monthlyEMI / fh.monthlyTakeHome) * 100 : 0,
      hasIncome: fh.monthlyTakeHome > 0,
      emergencyMonths: monthlyBurn > 0 ? fh.liquid / monthlyBurn : 0,
      lifeAdequate: fh.isMemberView
        ? fh.primaryIncome > 0 && lifeCoverAdequacy(fh.lifeCover, fh.primaryIncome).status === "adequate"
        : householdLifeCover(household.data.members, household.data.insurance).adequate,
      healthAdequate: healthCoverAdequacy(fh.healthCover, true).status === "adequate",
      fireProgressPercent: fh.fireProgressPercent,
    });
  });
}
