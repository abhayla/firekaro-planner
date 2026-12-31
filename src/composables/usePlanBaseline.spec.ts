/**
 * A change of calculation must neither credit itself to the user nor lose the plan they locked.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { effectScope, nextTick, type EffectScope } from "vue";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadEmptySeed } from "@/seeds/empty";
import { makeAdapter } from "@/lib/storage-adapter";
import { getAuthProvider } from "@/lib/auth-provider";
import { CALC_VERSION } from "@/lib/calc-version";
import { usePlanBaseline, PLAN_BASELINE_KEY } from "./usePlanBaseline";
import type { PlanBaseline } from "@/lib/plan-variance";

const kept = new Map<string, string>();
(globalThis as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
  clear: () => kept.clear(),
};

const adapter = () => makeAdapter(getAuthProvider());
const stored = () => adapter().get<PlanBaseline>(PLAN_BASELINE_KEY)!;

// Each use runs in a scope that ends with its test, as a component's would.
let scope: EffectScope;
const use = () => scope.run(() => usePlanBaseline())!;

/** Lock a plan, then make it look like one saved before the current calculation. */
function lockUnderOldCalculation(): PlanBaseline {
  use().lockBaseline();
  const old: PlanBaseline = { ...stored(), calcVersion: undefined, capturedAt: "2026-01-05T00:00:00.000Z", yearsToFire: 30, fireAge: 63 };
  adapter().set(PLAN_BASELINE_KEY, old);
  return old;
}

afterEach(() => scope.stop());

beforeEach(() => {
  scope = effectScope();
  localStorage.clear();
  setActivePinia(createPinia());
  loadSeedPersona(useHouseholdStore(), useAssumptionsStore(), useUiStore().currentFY);
});

describe("usePlanBaseline after a calculation change", () => {
  it("keeps the locked plan and measures from a re-worked copy", async () => {
    const old = lockUnderOldCalculation();
    const { baseline, lockedPlan } = use();
    await nextTick();
    const { rebased, ...locked } = stored();
    expect(locked).toEqual(old);
    expect(rebased?.calcVersion).toBe(CALC_VERSION);
    expect(baseline.value).toEqual(rebased);
    expect(lockedPlan.value?.yearsToFire).toBe(30);
  });

  it("re-works it from whole-household figures even in a member's view", async () => {
    const ui = useUiStore();
    use().lockBaseline();
    const household = stored();
    const member = useHouseholdStore().data.members[0].id;
    ui.isFamilyView = false;
    ui.viewingMemberId = member;
    lockUnderOldCalculation();
    use();
    await nextTick();
    const { rebased } = stored();
    expect([rebased?.yearsToFire, rebased?.fireNumber]).toEqual([household.yearsToFire, household.fireNumber]);
  });

  it("leaves a plan from the current calculation alone", async () => {
    use().lockBaseline();
    const before = stored();
    use();
    await nextTick();
    expect(stored()).toEqual(before);
  });

  it("pauses, keeping the plan, while today's figures have no date", async () => {
    const old = lockUnderOldCalculation();
    loadEmptySeed(useHouseholdStore(), useAssumptionsStore());
    const { baseline } = use();
    await nextTick();
    expect(stored()).toEqual(old);
    expect(baseline.value).toBeNull();
  });
});
