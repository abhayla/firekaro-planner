import { computed } from "vue";
import { useFireDerive } from "@/lib/useFireDerive";
import { useHouseholdStore } from "@/stores/household";
import { computeFreedomScore } from "@/lib/freedom-score";
import { healthCoverAdequacy, lifeCoverAdequacy } from "@/lib/adequacy";

/** The one Freedom Score, so the dashboard and the Health Score screen cannot differ. */
export function useFreedomScore() {
  const fire = useFireDerive();
  const household = useHouseholdStore();
  // For the whole household, each earner needs cover against their own salary: one person's
  // large policy does not protect the family if the other earner dies.
  const earnersCovered = (fallback: boolean): boolean => {
    const salaried = household.data.members.filter((m) => (m.salary?.annualCTC ?? 0) > 0);
    if (salaried.length === 0) return fallback;
    return salaried.every((m) => {
      const cover = household.data.insurance
        .filter((p) => p.type === "Life" && p.insuredPersonId === m.id)
        .reduce((sum, p) => sum + p.sumAssured, 0);
      return lifeCoverAdequacy(cover, m.salary?.annualCTC ?? 0).status === "adequate";
    });
  };
  return computed(() => {
    const fh = fire.memberFinancials.value;
    const monthlyBurn = fh.annualExpenses / 12;
    return computeFreedomScore({
      savingsRatePercent: fh.savingsRatePercent,
      dtiPercent: fh.monthlyTakeHome > 0 ? (fh.monthlyEMI / fh.monthlyTakeHome) * 100 : 0,
      hasIncome: fh.monthlyTakeHome > 0,
      emergencyMonths: monthlyBurn > 0 ? fh.liquid / monthlyBurn : 0,
      lifeAdequate: (() => {
        const own =
          fh.primaryIncome > 0 && lifeCoverAdequacy(fh.lifeCover, fh.primaryIncome).status === "adequate";
        return fh.isMemberView ? own : earnersCovered(own);
      })(),
      healthAdequate: healthCoverAdequacy(fh.healthCover, true).status === "adequate",
      fireProgressPercent: fh.fireProgressPercent,
    });
  });
}
