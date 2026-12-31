/**
 * One household and one stop age have one FIRE number, whichever card shows it.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadIyersSeed } from "@/seeds/iyers";
import { loadVermasSeed } from "@/seeds/vermas";
import { loadRaviSeed } from "@/seeds/ravi";
import { useUiStore } from "@/stores/ui";
import { useFireDerive } from "@/lib/useFireDerive";
import { corpusFor } from "@/lib/withdrawal-tax";

const loaders = {
  sharmas: () => loadSeedPersona(useHouseholdStore(), useAssumptionsStore(), "2026-27"),
  mehtas: () => loadMehtasSeed(useHouseholdStore(), useAssumptionsStore()),
  iyers: () => loadIyersSeed(useHouseholdStore(), useAssumptionsStore()),
  vermas: () => loadVermasSeed(useHouseholdStore(), useAssumptionsStore(), "2026-27"),
  ravi: () => loadRaviSeed(useHouseholdStore(), useAssumptionsStore()),
};

describe("a chosen age already passed", () => {
  it("is priced and named as the current age, once", () => {
    setActivePinia(createPinia());
    loaders.sharmas();
    useUiStore().whatIfTargetAge = 20;
    const fire = useFireDerive();
    const today = Math.round(fire.anchorAge.value);
    expect([fire.sliderTargetAge.value, fire.householdPlanAge.value, fire.stopAge.value]).toEqual([today, today, today]);
    expect(Math.abs(fire.planParts.value.total - fire.householdNeed.value)).toBeLessThanOrEqual(1);
  });
});

// The risk test stops today once the money is there; its return must be worked out for that age.
it("the risk card's return assumption uses the age it tests", () => {
  const card = readFileSync(fileURLToPath(new URL("../components/dashboard/SequenceRiskCard.vue", import.meta.url)), "utf8");
  expect(card).toMatch(/stopAge: fireAge\.value,/);
  expect(card).toContain("For stopping at {{ fireAge }}");
});

describe.each(Object.entries(loaders))("one FIRE number: %s", (_name, load) => {
  beforeEach(() => {
    setActivePinia(createPinia());
    load();
  });

  it("the cards' plan quotes the headline's number, with Lean below and Fat above it", () => {
    const fire = useFireDerive();
    const parts = fire.planParts.value;
    expect(Math.abs(parts.total - fire.householdNeed.value)).toBeLessThanOrEqual(1);
    const run = fire.planRun.value;
    const today = run.regularTargetComponentsRealAt(0);
    const drift = parts.base / today.base;
    const lifestyle = (mult: number) =>
      corpusFor(run.retirementAnnualExpensesToday * mult, run.effectiveSWR, run.taxProfile) * drift;
    const m = useAssumptionsStore().values;
    expect(lifestyle(m.leanMultiplier)).toBeLessThan(parts.base);
    expect(lifestyle(m.fatMultiplier)).toBeGreaterThan(parts.base);
  });
});
