import { computed } from "vue";
import { useHouseholdStore } from "@/stores/household";
import { useUiStore } from "@/stores/ui";
import { todayIsoLocal } from "@/lib/as-of-date";
import { healthCoverTarget, lifeCoverNeeds } from "@/lib/cover-need";

/** Every insurance screen reads the same need, so they cannot differ. */
export function useCoverNeed() {
  const household = useHouseholdStore();
  const ui = useUiStore();
  const needs = computed(() => lifeCoverNeeds(household.data, new Date(todayIsoLocal()), ui.currentFY));
  const needOf = (memberId: string) => needs.value.find((n) => n.memberId === memberId)?.need ?? 0;
  const healthTarget = computed(() => healthCoverTarget(household.data, new Date(todayIsoLocal())));
  return { needs, needOf, healthTarget };
}
