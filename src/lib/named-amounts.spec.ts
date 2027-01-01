import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { derive } from "./derive";
import { stopAgeVariants } from "./stop-age-variants";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadSeed } from "@/seeds";

/**
 * One name, one amount: the chart's Lean, Regular and Fat lines at the stop year are the amounts
 * the milestones card and What-If show (both price them with `stopAgeVariants`).
 */
const SEEDS = ["sharmas", "mehtas", "iyers", "vermas", "ravi"] as const;
const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-30" };

describe.each(SEEDS)("named amounts for %s", (seed) => {
  setActivePinia(createPinia());
  loadSeed(seed);
  const assumptions = { ...useAssumptionsStore().values };
  const d = derive(useHouseholdStore().data, assumptions, lens, { currentYear: 2026 });
  // The run for the stop age, as `useFireDerive.planRun` hands it to the screens.
  const plan = (d.latePlan ?? d) as typeof d;
  const stopAge = plan.targetRetirementAge;
  const years = stopAge - d.anchorAge;
  const card = stopAgeVariants(plan, plan.regularTargetComponentsRealAt(years), assumptions.leanMultiplier, assumptions.fatMultiplier);
  const point = d.projection[years]!;
  const deflate = Math.pow(1 + assumptions.inflation, years);

  it("draws each target line at the card's amount in the stop year", () => {
    expect(point.targetForLean / deflate / card.lean).toBeCloseTo(1, 5);
    expect(point.targetForRegular / deflate / card.regular).toBeCloseTo(1, 5);
    expect(point.targetForFat / deflate / card.fat).toBeCloseTo(1, 5);
  });

  it("keeps Lean below Regular below Fat, and reaches them in that order", () => {
    expect(card.lean).toBeLessThan(card.regular);
    expect(card.fat).toBeGreaterThan(card.regular);
    const { lean, regular, fat } = d.crossovers;
    if (regular.year != null) expect(lean.year).not.toBeNull();
    if (lean.year != null && regular.year != null) expect(lean.year).toBeLessThanOrEqual(regular.year);
    if (fat.year != null && regular.year != null) expect(fat.year).toBeGreaterThanOrEqual(regular.year);
  });
});
