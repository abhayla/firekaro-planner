import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { derive } from "@/lib/derive";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27" } as const;

/** Issue 260: the money must last as long as the longest-lived adult, counted in calendar years. */
describe("plan horizon with an age gap between spouses", () => {
  beforeEach(() => setActivePinia(createPinia()));

  function withSpouseYoungerBy(gap: number) {
    setActivePinia(createPinia());
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadMehtasSeed(h, a);
    const [main, spouse] = h.data.members.filter((m) => m.role === "ADULT");
    spouse!.dateOfBirth = `${Number(main!.dateOfBirth.slice(0, 4)) + gap}${main!.dateOfBirth.slice(4)}`;
    main!.planToAge = 90;
    spouse!.planToAge = 90;
    // The same number of salary years whatever the gap, so only the horizon differs.
    spouse!.targetRetirementAge = 53 - gap;
    return derive(h.data, a.values, LENS);
  }

  it("a younger spouse lengthens the horizon by the gap, so FIRE is never earlier", () => {
    const same = withSpouseYoungerBy(0);
    const younger = withSpouseYoungerBy(10);
    expect(same.planToAge).toBe(90);
    expect(younger.planToAge).toBe(100);
    expect(younger.fireNumber).toBeGreaterThan(same.fireNumber);
    expect(younger.yearsToRegular).toBeGreaterThan(same.yearsToRegular);
  });

  it("an older spouse does not shorten the main earner's horizon", () => {
    expect(withSpouseYoungerBy(-10).planToAge).toBe(90);
  });

  it("a grown child entered as an adult does not stretch the plan", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadMehtasSeed(h, a);
    const before = derive(h.data, a.values, LENS).planToAge;
    h.addMember({
      name: "Grown child",
      dateOfBirth: "2004-01-01",
      role: "ADULT",
      relation: "Son",
      planToAge: 90,
      city: "Metro",
      health: "Healthy",
      riskAppetite: "Moderate",
      marital: "Single",
    });
    expect(derive(h.data, a.values, LENS).planToAge).toBe(before);
  });
});
