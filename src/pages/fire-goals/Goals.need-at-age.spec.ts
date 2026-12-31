/**
 * The Goals retirement card names an age, so its amounts must be the need at THAT age (the figure
 * the FIRE screen shows there), not the target for the saved retirement age under another label.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useFireDerive } from "@/lib/useFireDerive";
import { loadSeedPersona } from "@/lib/seed-persona";

describe("Goals retirement card amounts", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("needAtAge matches the hero solver at the same age", () => {
    loadSeedPersona(useHouseholdStore(), useAssumptionsStore());
    const fire = useFireDerive();
    const hero = fire.requiredContribution.value;
    const need = fire.needAtAge(fire.heroTargetAge.value);
    expect(need.needReal).toBe(hero.needReal);
    expect(need.needNominal).toBe(hero.needNominal);
    expect(need.needNominal).toBeGreaterThan(need.needReal);
  });

  it("the card reads the need at its own age, in both rupee frames", () => {
    const goals = readFileSync(fileURLToPath(new URL("./Goals.vue", import.meta.url)), "utf8");
    expect(goals).toMatch(/fire\.needAtAge\(age\)/);
    expect(goals).toMatch(/inflatedAmount: need\?\.hasTarget \? need\.needNominal : null/);
  });
});
