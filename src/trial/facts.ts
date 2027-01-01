import { computed } from "vue";
import { quickPfInSip } from "@/lib/quick-number";
import { money } from "./format";
import { toQuick } from "./answers";
import type { Trial } from "./model";

/** What the typed answers mean for money coming in and going out each month. */
export function useFacts(trial: Trial) {
  const money_ = computed(() => {
    const q = toQuick(trial.state.saved);
    // PF is cut before take-home, so that part of the investing never came out of it.
    const sip = q.sip ?? 0;
    const inSip = quickPfInSip(q, trial.assumptions.values, trial.household.data);
    return { sip, inSip, spend: q.spend, left: (q.income ?? 0) - q.spend - (q.emi ?? 0) - (sip - inSip) };
  });
  const pf = computed(() => trial.household.data.investments.filter((i) => i.type === "EPF_VPF").reduce((s, i) => s + (i.monthlyContribution ?? 0), 0));
  // The app counts provident fund cut from pay even when it is more than what was typed.
  const counted = computed(() => Math.max(money_.value.sip, pf.value));
  return { money_, pf, counted };
}

/**
 * The quick calculator's coming rule: the spending on screen is the figure used, and money left over is
 * not counted as spending. Off until that calculation is merged; the screens are ready for it.
 */
export const SPENDING_AS_SHOWN = false;

/** One sentence, used on every screen, for what the age counts as invested when more goes out than comes home. */
export function countedNow(investNow: number, hasPf: boolean): string {
  return investNow < 500
    ? `No monthly saving is counted${hasPf ? ", provident fund included" : ""}.`
    : `The age counts ${money(Math.round(investNow / 100) * 100)} a month as invested${hasPf ? ", employer's provident fund share included" : ""}.`;
}
