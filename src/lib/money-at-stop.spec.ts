import { setActivePinia, createPinia } from "pinia";
import { beforeEach, describe, expect, it } from "vitest";
import { howLongMoneyLasts } from "@/lib/money-lasts";
import { moneyAtStop, yearlyLivingNeed } from "@/lib/money-at-stop";
import { derive } from "@/lib/derive";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadIyersSeed } from "@/seeds/iyers";
import { loadVermasSeed } from "@/seeds/vermas";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-06-01" } as const;
const YEAR = 2026;

type H = ReturnType<typeof useHouseholdStore>;
type A = ReturnType<typeof useAssumptionsStore>;
const SEEDS: Array<[string, (h: H, a: A) => void]> = [
  ["sharmas", (h, a) => loadSeedPersona(h, a, LENS.currentFY)],
  ["mehtas", (h, a) => loadMehtasSeed(h, a)],
  ["iyers", (h, a) => loadIyersSeed(h, a)],
  ["vermas", (h, a) => loadVermasSeed(h, a, LENS.currentFY)],
];

const until = (age: number | null) => age ?? Number.POSITIVE_INFINITY;

describe("the sample households' money at a stop age", () => {
  beforeEach(() => setActivePinia(createPinia()));

  for (const [name, load] of SEEDS) {
    const run = (stopAge: number, scale = 1) => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      load(h, a);
      const snapshot = JSON.parse(JSON.stringify(h.data)) as typeof h.data;
      for (const inv of snapshot.investments) inv.value *= scale;
      const args = { snapshot, assumptions: a.values, lens: LENS, currentYear: YEAR };
      return {
        snapshot,
        money: moneyAtStop({ ...args, stopAge }),
        solved: requiredMonthlyContributionFor({ ...args, targetAge: stopAge, solve: false }),
      };
    };

    it(`${name}: splits exactly the money today's saving reaches`, () => {
      for (const stopAge of [40, 50, 62]) {
        const { money, solved } = run(stopAge);
        const total = money.pots.reduce((s, p) => s + p.valueAtStop, 0);
        // Only the cost of selling a property comes off.
        const property = run(stopAge).snapshot.investments.some((i) => i.type === "RealEstate");
        if (property) expect(total).toBeLessThanOrEqual(solved.haveAtTargetReal + 5);
        else expect(total).toBeCloseTo(solved.haveAtTargetReal, -1);
        expect(money.pots.every((p) => p.valueAtStop >= 0 && p.opensYear >= money.stopYear)).toBe(true);
        expect(money.spendAt(money.stopYear)).toBeGreaterThan(0);
        expect(money.heldBack).toBeGreaterThanOrEqual(0);
        expect(howLongMoneyLasts(money).status).toBe("ok");
      }
    });

    it(`${name}: more money and a later stop never run out sooner`, () => {
      const at = (stopAge: number, scale = 1) => howLongMoneyLasts(run(stopAge, scale).money).steadyRunsOutAge;
      expect(until(at(50, 3))).toBeGreaterThanOrEqual(until(at(50)));
      expect(until(at(62))).toBeGreaterThanOrEqual(until(at(50)));
      expect(until(at(50, 40))).toBe(Number.POSITIVE_INFINITY);
    });

    it(`${name}: money that reaches the target does not run out in a steady run`, () => {
      const short: string[] = [];
      let reached = 0;
      for (const stopAge of [40, 45, 50, 55, 60, 65]) {
        for (let scale = 1; scale <= 30; scale *= 1.3) {
          const { money, solved } = run(stopAge, scale);
          if (solved.haveAtTargetReal < solved.needReal) continue;
          reached++;
          const age = howLongMoneyLasts(money).steadyRunsOutAge;
          if (age !== null) short.push(`${stopAge} x${scale.toFixed(1)}: ${age}`);
        }
      }
      expect(reached).toBeGreaterThan(0);
      expect(short).toEqual([]);
    });
  }

  const sharmas = () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, LENS.currentFY);
    return { snapshot: JSON.parse(JSON.stringify(h.data)) as typeof h.data, assumptions: a.values };
  };

  it("counts nothing to spend until a flat that is all the money is sold", () => {
    const { snapshot, assumptions } = sharmas();
    const flat = { ...snapshot.investments[0]!, id: "flat", type: "RealEstate" as const, value: 2e7, monthlyContribution: 0, realEstateRole: "Investment" as const };
    snapshot.investments = [flat];
    const args = { snapshot, assumptions, lens: LENS, currentYear: YEAR, stopAge: 30 };
    const money = moneyAtStop(args);
    expect(money.pots.filter((p) => p.opensYear === money.stopYear).reduce((s, p) => s + p.valueAtStop, 0)).toBeCloseTo(0, -2);
    expect(howLongMoneyLasts(money).steadyRunsOutAge).toBe(money.anchorAge);
  });

  it("takes a goal paid before the stop out of what there is at the stop, once (ADR-0010)", () => {
    const { snapshot, assumptions } = sharmas();
    const car = (targetYear: number) => [{ id: "car", label: "Car", todayAmount: 2e6, targetYear, isMultiYear: false }];
    const at = (goals: typeof snapshot.expenses.plannedFuture) => {
      snapshot.expenses.plannedFuture = goals;
      return moneyAtStop({ snapshot, assumptions, lens: LENS, currentYear: YEAR, stopAge: 47 });
    };
    const none = at([]);
    const before = at(car(YEAR + 2));
    // Already out of the money, so it is not paid a second time after the stop...
    expect(before.goals).toEqual([]);
    // It stays listed, so the screen can say it was counted.
    expect(before.paidGoals).toEqual([{ year: 2, label: "Car", todayAmount: 2e6 }]);
    // ...and the money is short by more than its price, which would have earned until the stop.
    expect(none.haveAtStop - before.haveAtStop).toBeGreaterThan(2e6);

    // A goal due in the stop year, or after it, is still to be paid: once, out of what there is.
    for (const year of [before.stopYear, before.stopYear + 3]) {
      const later = at(car(YEAR + year));
      expect(later.haveAtStop).toBe(none.haveAtStop);
      expect(later.goals).toHaveLength(1);
      expect(later.paidGoals).toEqual([]);
      expect(later.goals[0]!.year).toBe(year);
    }
  });


  it("takes the cost of selling off the property, not off the savings added since", () => {
    const { snapshot, assumptions } = sharmas();
    snapshot.investments = [
      { ...snapshot.investments[0]!, id: "flat", type: "RealEstate", value: 5e6, monthlyContribution: 0, realEstateRole: "Investment", plannedSaleAge: 35 },
    ];
    const args = { snapshot, assumptions, lens: LENS, currentYear: YEAR };
    const money = moneyAtStop({ ...args, stopAge: 50 });
    const total = money.pots.reduce((s, p) => s + p.valueAtStop, 0);
    const solved = requiredMonthlyContributionFor({ ...args, targetAge: 50, solve: false });
    const flatAtStop = derive(snapshot, assumptions, LENS, { currentYear: YEAR, targetRetirementAge: 50 }).holdingsAtStop[0]!;
    const lost = (flatAtStop.value / Math.pow(1 + assumptions.inflation, money.stopYear)) * 0.1;
    expect(solved.haveAtTargetReal - total).toBeCloseTo(lost, -2);
  });
});

describe("yearlyLivingNeed", () => {
  it("leaves out the health premium, which has its own money", () => {
    const money = { stopYear: 2, spendAt: () => 640_000, premiumAt: () => 40_000 };
    expect(yearlyLivingNeed(money)).toBe(600_000);
  });
});

describe("a few hundred rupees short today", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("still plans from the stop age, so there is money to show there", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, "2026-27");
    const snapshot = JSON.parse(JSON.stringify(h.data)) as typeof h.data;
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-31" };
    const args = { snapshot, assumptions: a.values, lens, currentYear: 2026, stopAge: 47 };
    const line = { id: "gap", label: "gap", amount: 0, frequency: "M", source: "manual" } as (typeof snapshot.expenses.recurring)[number];
    snapshot.expenses.recurring.push(line);
    // Raise spending until today's cash is short by a little.
    let low = 0;
    let high = 2_000_000;
    for (let step = 0; step < 40; step++) {
      line.amount = (low + high) / 2;
      const gap = moneyAtStop(args).gapNow;
      if (gap <= 0) low = line.amount;
      else if (gap > 3_000) high = line.amount;
      else break;
    }
    expect(moneyAtStop(args).gapNow).toBeGreaterThan(0);
    expect(moneyAtStop(args).gapNow).toBeLessThanOrEqual(3_000);
    const money = moneyAtStop(args);
    expect(money.stopYear).toBe(money.workStopsYear);
  });
});
