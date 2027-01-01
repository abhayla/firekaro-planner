import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { derive } from "./derive";
import { stopAgeVariants } from "./stop-age-variants";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadSeed } from "@/seeds";

/**
 * One name, one amount for one stop age: the chart's Lean, Regular and Fat lines at the chart's
 * stop age are what `stopAgeVariants` (milestones card, What-If) gives for that run. The chart
 * names the age; when it is the planned age these are the card's own amounts.
 */
const SEEDS = ["sharmas", "mehtas", "iyers", "vermas", "ravi"] as const;
const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-30" };

describe.each(SEEDS)("named amounts for %s", (seed) => {
  setActivePinia(createPinia());
  loadSeed(seed);
  const assumptions = { ...useAssumptionsStore().values };
  const d = derive(useHouseholdStore().data, assumptions, lens, { currentYear: 2026 });
  const stopAge = d.chartStopAge;
  // The run the chart is drawn from: the one priced for its stop age.
  const plan = derive(useHouseholdStore().data, assumptions, lens, {
    currentYear: 2026,
    targetRetirementAge: stopAge,
    npsExitYears: Math.max(0, stopAge - d.anchorAge),
  });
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
