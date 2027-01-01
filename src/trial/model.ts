import { money } from "./format";
import { computed, reactive, watch } from "vue";
import { useHouseholdStore, emptyHousehold } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { useFireDerive } from "@/lib/useFireDerive";
import { derive } from "@/lib/derive";
import { latestStopAge } from "@/lib/latest-stop-age";
import { applyQuickAnswers, quickPfInSip } from "@/lib/quick-number";
import { runStressScenarios } from "@/lib/stress-test";
import { loadSeed } from "@/seeds";
import { LocalStorageAdapter } from "@/lib/storage-adapter";
import { todayIsoLocal } from "@/lib/as-of-date";
import { toQuick, emptyDraft, type Draft } from "./answers";
import { applyExtras, type Extras } from "./extras";
import type { PlannedFutureLine } from "@/types/household";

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
    // `draft` is what is being typed; `saved` is what every screen shows.
    draft: keep.get<Draft>("draft") ?? emptyDraft(),
    saved: keep.get<Draft>("saved") ?? emptyDraft(),
    done: keep.get<boolean>("done") ?? false,
    mode: keep.get<Mode>("mode") ?? null,
  });
  watch(state, () => {
    keep.set("draft", state.draft);
    keep.set("saved", state.saved);
    keep.set("done", state.done);
    keep.set("mode", state.mode);
  }, { deep: true });

  const build = (d: Draft) => applyExtras(applyQuickAnswers(emptyHousehold(), toQuick(d), { assumptions: a.values }).household, d.extras);

  function useOwn() {
    h.resetAll();
    a.reset();
    h.replaceAll(build(state.saved));
    h.autoFlowEMIToRecurring();
    h.autoFlowSalaryToEPF();
    h.markProfileComplete();
    h.markWizardComplete();
    state.done = true;
    state.mode = "own";
  }
  function commit() {
    state.saved = JSON.parse(JSON.stringify(state.draft)) as Draft;
    useOwn();
  }
  function discard() {
    if (state.done) state.draft = JSON.parse(JSON.stringify(state.saved)) as Draft;
  }
  // The spending figure they confirmed or changed; from then on money left over is not spending.
  function fixSpend(monthly: number) {
    state.saved = { ...state.saved, spendFixed: true, typed: { ...state.saved.typed, spend: String(monthly) } };
    state.draft = JSON.parse(JSON.stringify(state.saved)) as Draft;
    useOwn();
  }
  function useFamily() {
    loadSeed("sharmas");
    delete tried.abroad;
    state.mode = "family";
  }
  function startOver() {
    h.resetAll();
    Object.assign(state, { draft: emptyDraft(), saved: emptyDraft(), done: false, mode: null });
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
  // Need and "would have" are the app's own figures (useFireDerive.needAtAge); nothing is recomputed here.
  function atUncached(stopAge: number) {
    const d = kernel(h.data, stopAge);
    const n = fire.needAtAge(stopAge, null);
    return {
      age: stopAge,
      need: n.needReal,
      // Monthly investing the calculation assumes, first and last working year, today's money.
      ...(() => {
        const s = d.householdContributionSchedule;
        const at = (year: number) => (typeof s === "function" ? s(year) : s);
        const last = Math.max(0, stopAge - fire.anchorAge.value - 1);
        return { investNow: at(0), investLast: at(last) };
      })(),
      // Goals due before this age: not in the need, paid from savings first.
      paidFirst: Math.max(0, n.progressNeedReal - n.needReal),
      have: n.haveAtTargetReal,
      ok: d.householdFireAge != null && d.householdFireAge <= stopAge && Number.isFinite(d.yearsToRegular),
      parts: { living: n.needBaseReal, family: n.needPlannedGoalsReal, health: n.needHealthcareReservationReal },
      swr: n.swrUsed,
      growth: d.blendedReturn,
      tax: n.withdrawalTaxAnnualReal,
      planToAge: d.planToAge,
    };
  }
  function at(stopAge: number) {
    let r = memo.value.get(stopAge);
    if (!r) memo.value.set(stopAge, (r = atUncached(stopAge)));
    return r;
  }

  // The first goal the savings cannot pay on its date.
  // Provident funds, PPF and pension cannot all be drawn before about 60.
  const locked = computed(() => h.data.investments.filter((i) => ["EPF_VPF", "PPF", "NPS"].includes(i.type)).reduce((s, i) => s + i.value, 0));

  const unpaid = computed(() => fire.goalShortfalls.value[0]);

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
      sharesShare: d.sharesShare,
      inflation: d.householdInflation,
      planYears: d.planToAge - d.anchorAge,
    }).results.find((r) => r.scenario.id === "market-correction-3yr");
    if (!result) return null;
    const age = d.anchorAge + Math.ceil(result.yearsToFire);
    return { age: Number.isFinite(age) && age <= d.planToAge ? age : null };
  });

  /** When no age works: changes re-run through the same calculation. Slow, so only on request. */
  async function waysForward(goal?: number): Promise<string[]> {
    const base = toQuick(state.saved);
    const reach = async (patch: Partial<typeof base>, latest = 65) => {
      // Each run takes a while; hand the page back in between so it never freezes.
      await new Promise((r) => setTimeout(r));
      const k = kernel(applyExtras(applyQuickAnswers(emptyHousehold(), { ...base, ...patch }, { assumptions: a.values }).household, state.saved.extras));
      return k.householdFireAge != null && k.householdFireAge <= latest && Number.isFinite(k.yearsToRegular) ? k.householdFireAge : null;
    };
    const least = async (max: number, patch: (c: number) => Partial<typeof base>, latest = 65) => {
      const top = Math.floor(max / 1000);
      if (top < 1) return null;
      // Whole thousands, but all that is left can be what does it.
      if ((await reach(patch(top * 1000), latest)) == null) {
        const age = max > top * 1000 ? await reach(patch(Math.round(max)), latest) : null;
        return age == null ? null : { amount: Math.round(max), age };
      }
      let lo = 0;
      let hi = top;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if ((await reach(patch(mid * 1000), latest)) != null) hi = mid;
        else lo = mid;
      }
      return { amount: hi * 1000, age: await reach(patch(hi * 1000), latest) };
    };
    const latest = latestStopAge(at(head.value.goal).planToAge);
    const typed = base.sip ?? 0;
    const income = base.income ?? 0;
    // The app counts provident fund cut from pay even when it is more than what was typed: start from what is counted.
    const pf = h.data.investments.filter((i) => i.type === "EPF_VPF").reduce((s, i) => s + (i.monthlyContribution ?? 0), 0);
    const sip = Math.max(typed, pf);
    const left = income - base.spend - (base.emi ?? 0) - (typed - quickPfInSip(base, a.values, h.data));
    if (left < 0) return [`You spend${typed > 0 && base.spend + (base.emi ?? 0) <= income ? " and invest" : ""} ${money(-left)} a month more than comes home. Close that gap first, then we can show what else would help.`];
    const total = (c: number) => `${money(sip + c)} a month in total, provident fund included`;
    // With an age already, the question is what brings it down to the goal.
    if (goal != null) {
      const out: string[] = [];
      const extra = await least(left, (c) => ({ sip: sip + c }), goal);
      if (extra) out.push(`Invest ${money(extra.amount)} more a month from what is left. You could stop at ${extra.age}.`);
      const lower = await least(base.spend * 0.4, (c) => ({ spend: base.spend - c, sip: sip + c }), goal);
      if (lower && !extra) out.push(`Spend ${money(lower.amount)} less a month and invest it. You could stop at ${lower.age}.`);
      const pay = await least(income * 0.5, (c) => ({ income: income + c, sip: sip + c }), goal);
      if (pay && !extra) out.push(`Take home ${money(pay.amount)} more a month and invest it. You could stop at ${pay.age}.`);
      if (out.length) return out;
      const all = left >= 1000 ? await reach({ sip: sip + left }, latest) : null;
      return [all != null ? `No single change reaches ${goal}. Investing all ${money(left)} left over gives age ${all}.` : `No single change reaches ${goal}. ${base.spendFixed ? "Spending less helps. Earning more helps only if you invest it." : "Spending less or earning more helps only if you invest the difference."}${h.data.expenses.plannedFuture.length ? " Smaller goals help too." : ""}`];
    }
    const spare = await least(left, (c) => ({ sip: sip + c }));
    if (spare) {
      const what = pf > typed ? `Invest ${total(spare.amount)} (${money(spare.amount)} more than is counted now).` : `Invest ${money(spare.amount)} more a month from what is left.`;
      return [`${what} You could stop at ${spare.age}.`];
    }
    // Before asking anyone to spend less or earn more: does what is left over do it by 75?
    const late = await least(left, (c) => ({ sip: sip + c }), latest);
    if (late) {
      const what = pf > typed ? `Invest ${total(late.amount)}.` : `Invest ${money(late.amount)} more a month from what is left.`;
      return [`${what} You could stop at ${late.age}.`];
    }
    const out: string[] = [];
    const less = await least(base.spend * 0.4, (c) => ({ spend: base.spend - c, sip: sip + c }));
    if (less) out.push(`Spend ${money(less.amount)} less a month and invest ${pf > typed ? total(less.amount) : "it"}. You could stop at ${less.age}.`);
    const more = await least(income * 0.5, (c) => ({ income: income + c, sip: sip + c }));
    if (more) out.push(`Take home ${money(more.amount)} more a month and invest ${pf > typed ? total(more.amount) : "it"}. You could stop at ${more.age}.`);
    if (out.length) return out;
    // Neither alone reaches 65: try both together, allowing up to 75.
    const cut = (f: number) => Math.round((base.spend * 0.4 * f) / 1000) * 1000;
    const add = (f: number) => Math.round((income * 0.5 * f) / 1000) * 1000;
    const both = await least(100_000, (p) => {
      const f = p / 100_000;
      return { spend: base.spend - cut(f), income: income + add(f), sip: sip + cut(f) + add(f) };
    }, latest);
    if (both) {
      const f = both.amount / 100_000;
      return [`Spend ${money(cut(f))} less, take home ${money(add(f))} more, and invest ${pf > typed ? total(cut(f) + add(f)) : "both"}. You could stop at ${both.age}.`];
    }
    // A far deeper cut, with everything not spent invested.
    const spare70 = (c: number) => ({ spend: base.spend - c, sip: income - (base.emi ?? 0) - (base.spend - c) + pf });
    const deep = await least(base.spend * 0.7, spare70, latest);
    if (deep)
      return [`Spend ${money(deep.amount)} less a month, which is ${Math.round((deep.amount / base.spend) * 100)}% of spending, and invest everything left over. You could stop at ${deep.age}.${deep.amount > base.spend * 0.25 ? " That is a very large cut." : ""}`];
    return [`Even spending 70% less and investing everything left over is not enough by ${latest}.`];
  }


  // Own additions are saved with the answers; the made-up family's last only until it is loaded again.
  const tried = reactive<Extras>({});
  function change(next: Extras) {
    state.saved.extras = next;
    state.draft.extras = JSON.parse(JSON.stringify(next)) as Extras;
    useOwn();
  }
  const current = () => (state.mode === "own" ? (state.saved.extras ?? {}) : tried);
  const abroad = computed(() => current().abroad ?? []);
  function setHealth(v: number | undefined) {
    if (state.mode === "own") return change({ ...current(), health: v ?? null });
    if (v === undefined) delete h.data.healthPremiumAfterJob;
    else h.data.healthPremiumAfterJob = v;
  }
  function setAbroad(list: NonNullable<Extras["abroad"]>) {
    if (state.mode === "own") return change({ ...current(), abroad: list });
    const health = h.data.healthPremiumAfterJob;
    loadSeed("sharmas");
    tried.abroad = list;
    h.replaceAll(applyExtras(JSON.parse(JSON.stringify(h.data)) as typeof h.data, { abroad: list, health }));
  }
  const addAbroad = (line: Omit<PlannedFutureLine, "id">, replaces?: string) => setAbroad([...abroad.value, { line: JSON.parse(JSON.stringify(line)) as Omit<PlannedFutureLine, "id">, replaces }]);
  const updateAbroad = (i: number, line: Omit<PlannedFutureLine, "id">) =>
    setAbroad(abroad.value.map((a, n) => (n === i ? { ...a, line: JSON.parse(JSON.stringify(line)) as Omit<PlannedFutureLine, "id"> } : a)));
  const removeAbroad = (i: number) => setAbroad(abroad.value.filter((_, n) => n !== i));
  /** The age with another yearly premium, everything else unchanged. */
  const ageWithPremium = (premium: number) => {
    const k = kernel({ ...h.data, healthPremiumAfterJob: premium });
    return k.householdFireAge != null && k.householdFireAge <= k.planToAge && Number.isFinite(k.yearsToRegular) ? k.householdFireAge : null;
  };

  /** The age with other assumptions, everything else unchanged. Nothing is saved. */
  const ageWith = (over: Partial<typeof a.values>, premiumRise?: number) => {
    const k = derive(premiumRise === undefined ? h.data : { ...h.data, healthPremiumRise: premiumRise }, { ...a.values, ...over }, { isFamilyView: false, viewingMemberId: null, currentFY: ui.currentFY, asOfDate: todayIsoLocal() }, { currentYear: new Date().getFullYear() });
    return k.householdFireAge != null && k.householdFireAge <= latestStopAge(k.planToAge) && Number.isFinite(k.yearsToRegular) ? k.householdFireAge : null;
  };

  /** Switch from the made-up family to the saved answers; false when there are none yet. */
  function useMine() {
    if (!state.done) return false;
    useOwn();
    return true;
  }

  // Rebuilt on every load, so a reload shows exactly what the first visit showed.
  if (state.mode === "own") useOwn();
  else if (state.mode === "family") useFamily();

  return { locked, unpaid, updateAbroad, abroad, addAbroad, removeAbroad, setHealth, ageWithPremium, ageWith, useMine, state, household: h, assumptions: a, fire, head, at, worstCase, waysForward, useOwn, commit, discard, fixSpend, useFamily, startOver };
}
export type Trial = ReturnType<typeof useTrial>;
