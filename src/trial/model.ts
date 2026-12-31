import { computed, reactive, watch } from "vue";
import { useHouseholdStore, emptyHousehold } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { useFireDerive } from "@/lib/useFireDerive";
import { derive } from "@/lib/derive";
import { applyQuickAnswers } from "@/lib/quick-number";
import { runStressScenarios } from "@/lib/stress-test";
import { loadSeed } from "@/seeds";
import { LocalStorageAdapter } from "@/lib/storage-adapter";
import { todayIsoLocal } from "@/lib/as-of-date";
import { toQuick, emptyDraft, type Draft } from "./answers";

export type Mode = "own" | "family" | null;

export function useTrial() {
  const h = useHouseholdStore();
  const a = useAssumptionsStore();
  const ui = useUiStore();
  h.hydrate();
  a.hydrate();
  ui.hydrate();
  const fire = useFireDerive();

  // Kept apart from the household, which is rebuilt when switching between own and made-up figures.
  const keep = new LocalStorageAdapter("trial-answers");
  const state = reactive({
    draft: keep.get<Draft>("draft") ?? emptyDraft(),
    done: keep.get<boolean>("done") ?? false,
    mode: keep.get<Mode>("mode") ?? null,
  });
  watch(state, () => {
    keep.set("draft", state.draft);
    keep.set("done", state.done);
    keep.set("mode", state.mode);
  }, { deep: true });

  const build = (d: Draft) => applyQuickAnswers(emptyHousehold(), toQuick(d), { assumptions: a.values }).household;

  function useOwn() {
    h.resetAll();
    a.reset();
    h.replaceAll(build(state.draft));
    h.autoFlowEMIToRecurring();
    h.autoFlowSalaryToEPF();
    h.markProfileComplete();
    h.markWizardComplete();
    state.done = true;
    state.mode = "own";
  }
  function useFamily() {
    loadSeed("sharmas");
    state.mode = "family";
  }
  function startOver() {
    h.resetAll();
    Object.assign(state, { draft: emptyDraft(), done: false, mode: null });
  }

  const kernel = (household: typeof h.data, stopAge?: number) =>
    derive(
      household,
      a.values,
      { isFamilyView: false, viewingMemberId: null, currentFY: ui.currentFY, asOfDate: todayIsoLocal() },
      { currentYear: new Date().getFullYear(), targetRetirementAge: stopAge },
    );

  const memo = computed(() => {
    void JSON.stringify([h.data, a.values]);
    return new Map<number, ReturnType<typeof atUncached>>();
  });
  function atUncached(stopAge: number) {
    const d = kernel(h.data, stopAge);
    const years = stopAge - d.anchorAge;
    const row = d.projection.find((p) => p.ageYears === stopAge);
    const parts = d.regularTargetComponentsRealAt(years);
    const deflate = (v: number) => v / Math.pow(1 + d.householdInflation, years);
    const need = row ? deflate(row.targetForRegular) : parts.total;
    const have = row ? deflate(row.corpus) : null;
    const k = need / parts.total;
    return {
      age: stopAge,
      need,
      have,
      ok: d.householdFireAge != null && d.householdFireAge <= stopAge && Number.isFinite(d.yearsToRegular),
      parts: { living: parts.base * k, family: parts.plannedGoals * k, health: parts.healthcareReservation * k },
      swr: d.effectiveSWR,
      planToAge: d.planToAge,
    };
  }
  function at(stopAge: number) {
    let r = memo.value.get(stopAge);
    if (!r) memo.value.set(stopAge, (r = atUncached(stopAge)));
    return r;
  }

  const head = computed(() => {
    const hero = fire.heroHeadline.value;
    const now = fire.anchorAge.value;
    const condition = fire.dateCondition.value;
    const goal = h.earners[0]?.targetRetirementAge ?? h.data.members[0]?.targetRetirementAge ?? now + 1;
    const age = hero.fireAge;
    return {
      now,
      goal,
      age,
      canStopNow: age != null && hero.yearsToFire <= 0 && !condition,
      year: age == null ? 0 : new Date().getFullYear() + age - now,
      condition,
    };
  });

  const worstCase = computed(() => {
    const d = kernel(h.data);
    const result = runStressScenarios({
      annualExpenses: d.annualExpensesToday,
      swr: d.effectiveSWR,
      expectedReturn: d.blendedReturn,
      totalCorpus: d.totalCorpus,
      annualIncomeTotal: d.householdAnnualIncome,
      annualTaxTotal: d.householdAnnualTax,
      taxProfile: d.taxProfile,
      fireNumberToday: d.fireNumber,
      targetGrowthNominal: d.effectiveTargetGrowthNominal,
      contributionSchedule: d.nominalContributionSchedule,
      expectedReturnSchedule: d.expectedReturnSchedule,
      headlineYears: d.yearsToRegular,
      planYears: d.planToAge - d.anchorAge,
    }).results.find((r) => r.scenario.id === "market-correction-3yr");
    if (!result) return null;
    const age = d.anchorAge + Math.ceil(result.yearsToFire);
    return { age: Number.isFinite(age) && age <= d.planToAge ? age : null };
  });

  /** When no age works: single changes, each re-run through the same calculation. */
  function waysForward(): string[] {
    const base = toQuick(state.draft);
    const reach = (patch: Partial<typeof base>) => {
      const k = kernel(applyQuickAnswers(emptyHousehold(), { ...base, ...patch }, { assumptions: a.values }).household);
      return k.householdFireAge != null && k.householdFireAge <= 65 ? k.householdFireAge : null;
    };
    const least = (max: number, patch: (c: number) => Partial<typeof base>) => {
      const top = Math.floor(max / 1000);
      if (top < 1 || reach(patch(top * 1000)) == null) return null;
      let lo = 0;
      let hi = top;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (reach(patch(mid * 1000)) != null) hi = mid;
        else lo = mid;
      }
      return { amount: hi * 1000, age: reach(patch(hi * 1000)) };
    };
    const money = (n: number) => "₹" + n.toLocaleString("en-IN");
    const sip = base.sip ?? 0;
    const income = base.income ?? 0;
    const left = income - base.spend - (base.emi ?? 0) - sip;
    const spare = least(left, (c) => ({ sip: sip + c }));
    if (spare) return [`Invest ${money(spare.amount)} more a month from what is left. You could stop at ${spare.age}.`];
    const out: string[] = [];
    const less = least(base.spend * 0.4, (c) => ({ spend: base.spend - c, sip: sip + c }));
    if (less) out.push(`Spend ${money(less.amount)} less a month and invest it. You could stop at ${less.age}.`);
    const more = least(income * 0.5, (c) => ({ income: income + c, sip: sip + c }));
    if (more) out.push(`Take home ${money(more.amount)} more a month and invest it. You could stop at ${more.age}.`);
    return out;
  }

  if (state.mode === "own" && !h.data.members.length) useOwn();

  return { state, household: h, assumptions: a, fire, head, at, worstCase, waysForward, useOwn, useFamily, startOver };
}
export type Trial = ReturnType<typeof useTrial>;
