import { computed } from "vue";
import { toQuick } from "./answers";
import type { Trial } from "./model";

/** What the typed answers mean for money coming in and going out each month. */
export function useFacts(trial: Trial) {
  const money_ = computed(() => {
    const q = toQuick(trial.state.saved);
    return { sip: q.sip ?? 0, spend: q.spend, left: (q.income ?? 0) - q.spend - (q.emi ?? 0) - (q.sip ?? 0) };
  });
  const pf = computed(() => trial.household.data.investments.filter((i) => i.type === "EPF_VPF").reduce((s, i) => s + (i.monthlyContribution ?? 0), 0));
  // The app counts provident fund cut from pay even when it is more than what was typed.
  const counted = computed(() => Math.max(money_.value.sip, pf.value));
  return { money_, pf, counted };
}
