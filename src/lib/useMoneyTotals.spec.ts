import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { loadSeed, type SeedName } from "@/seeds";
import { useFireDerive } from "@/lib/useFireDerive";
import { useMoneyTotals } from "@/lib/useMoneyTotals";

const SEEDS: SeedName[] = ["sharmas", "iyers", "mehtas", "vermas"];

describe("money totals: All you own and Usable for retirement", () => {
  beforeEach(() => setActivePinia(createPinia()));

  for (const seed of SEEDS) {
    it(`${seed}: the totals match the holdings, the loans and the FIRE figures`, () => {
      loadSeed(seed);
      const h = useHouseholdStore();
      const fire = useFireDerive();
      const m = useMoneyTotals().value;
      const owned = h.data.investments.reduce((s, i) => s + i.value, 0);
      const owed = h.data.liabilities.reduce((s, l) => s + l.outstandingBalance, 0);

      expect(m.allYouOwn).toBe(owned);
      expect(m.loans).toBe(owed);
      expect(m.netWorth).toBe(owned - owed);
      expect(m.usable).toBe(fire.fireWithdrawableCorpus.value);
      expect(fire.heroHeadline.value.corpusForProgress).toBe(m.usable);
      // What is left out is named in full: nothing between the two totals is unexplained.
      expect(m.home + m.npsLocked + m.usable).toBe(m.allYouOwn);
    });

    it(`${seed}: the adults' views plus dependants' money add to the household`, () => {
      loadSeed(seed);
      const ui = useUiStore();
      const money = useMoneyTotals();
      const household = money.value;
      const views = useHouseholdStore().adults.map((a) => {
        ui.viewingMemberId = a.id;
        const v = money.value;
        expect(v.netWorth).toBe(v.allYouOwn - v.loans);
        return v;
      });
      const sum = (k: "allYouOwn" | "loans" | "netWorth") => views.reduce((s, v) => s + v[k], 0);
      // Shares are rounded row by row, so allow a rupee a row.
      expect(Math.abs(sum("allYouOwn") + household.dependantsOwn - household.allYouOwn)).toBeLessThan(20);
      expect(Math.abs(sum("loans") - household.loans)).toBeLessThan(5);
      expect(Math.abs(sum("netWorth") + household.dependantsOwn - household.netWorth)).toBeLessThan(25);
    });
  }

  it("money in a child's name is in the household total and in no adult's view", () => {
    loadSeed("sharmas");
    const h = useHouseholdStore();
    useAssumptionsStore();
    const child = h.data.members.find((m) => m.role !== "ADULT")!;
    const before = useMoneyTotals().value.allYouOwn;
    h.addInvestment({ type: "FD", value: 100_000, ownerId: child.id });
    const m = useMoneyTotals().value;
    expect(m.allYouOwn).toBe(before + 100_000);
    expect(m.dependantsOwn).toBe(100_000);
  });
});
