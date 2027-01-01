import { computed } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";
import { useHouseholdStore } from "@/stores/household";
import { computeFreedomScore } from "@/lib/freedom-score";
import { healthCoverAdequacy, householdLifeCover } from "@/lib/adequacy";
import { useCoverNeed } from "@/composables/useCoverNeed";

/** The one Freedom Score, so the dashboard and the Health Score screen cannot differ. */
export function useFreedomScore() {
  const fire = useFireDerive();
  const household = useHouseholdStore();
  const { needs, needOf, healthTarget } = useCoverNeed();
  return computed(() => {
    const fh = fire.memberFinancials.value;
    const monthlyBurn = fh.annualExpenses / 12;
    return computeFreedomScore({
      savingsRatePercent: fh.savingsRatePercent,
      dtiPercent: fh.monthlyTakeHome > 0 ? (fh.monthlyEMI / fh.monthlyTakeHome) * 100 : 0,
      hasIncome: fh.monthlyTakeHome > 0,
      emergencyMonths: monthlyBurn > 0 ? fh.liquid / monthlyBurn : 0,
      lifeAdequate: fh.isMemberView
        ? fh.primaryIncome > 0 && fh.primaryMemberId != null && fh.lifeCover >= needOf(fh.primaryMemberId)
        : needs.value.length > 0 && householdLifeCover(needs.value, household.data.insurance).adequate,
      healthAdequate: healthCoverAdequacy(
        // A floater covers the family, so all health policies count in every view.
        household.data.insurance.filter((p) => p.type === "Health").reduce((s, p) => s + p.sumAssured, 0),
        healthTarget.value,
      ).status === "adequate",
      fireProgressPercent: fh.fireProgressPercent,
    });
  });
}
