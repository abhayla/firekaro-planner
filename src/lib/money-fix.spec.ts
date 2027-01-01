import { setActivePinia, createPinia } from "pinia";
import { beforeEach, describe, expect, it } from "vitest";
import { howLongMoneyLasts } from "@/lib/money-lasts";
import { moneyAtStop } from "@/lib/money-at-stop";
import { moneyFix, moneyFixes, previewFix } from "@/lib/money-fix";
import { loadSeedPersona } from "@/lib/seed-persona";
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
  ["iyers", (h, a) => loadIyersSeed(h, a)],
  ["vermas", (h, a) => loadVermasSeed(h, a, LENS.currentFY)],
];

describe("the one change suggested when the money runs short", () => {
  beforeEach(() => setActivePinia(createPinia()));

  for (const [name, load] of SEEDS) {
    it(`${name}: is enough, and no bigger than it needs to be`, () => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      load(h, a);
      const snapshot = JSON.parse(JSON.stringify(h.data)) as typeof h.data;
      for (const stopAge of [40, 45, 50, 55]) {
        const input = { snapshot, assumptions: a.values, lens: LENS, currentYear: YEAR, stopAge };
        const before = howLongMoneyLasts(moneyAtStop(input)).steadyRunsOutAge;
        const fix = moneyFix(input);
        if (before === null) {
          expect(fix).toBeNull();
          continue;
        }
        expect(fix).not.toBeNull();
        if (fix?.kind === "stop-later") {
          expect(fix.age).toBeGreaterThan(stopAge);
          expect(howLongMoneyLasts(moneyAtStop({ ...input, stopAge: fix.age })).steadyRunsOutAge).toBeNull();
          expect(howLongMoneyLasts(moneyAtStop({ ...input, stopAge: fix.age - 1 })).steadyRunsOutAge).not.toBeNull();
        }
        if (fix?.kind === "spend-less") expect(fix.monthlySpend).toBeLessThan(fix.monthlyPlanned);
        if (fix?.kind === "save-more") expect(fix.monthlyMore).toBeGreaterThan(0);
      }
    });
  }

  const withoutSalary = () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, LENS.currentFY);
    const snapshot = JSON.parse(JSON.stringify(h.data)) as typeof h.data;
    for (const m of snapshot.members) delete m.salary;
    snapshot.expenses.plannedFuture = [];
    return { snapshot, assumptions: a.values, lens: LENS, currentYear: YEAR };
  };

  it("never suggests saving more, or a cut past half, to a household with no salary", () => {
    const seen = new Set<string>();
    for (let scale = 0.3; scale < 100; scale *= 1.15) {
      const base = withoutSalary();
      for (const inv of base.snapshot.investments) inv.value *= scale;
      const fix = moneyFix({ ...base, stopAge: 45 });
      seen.add(fix?.kind ?? "none");
      if (fix?.kind === "spend-less") expect(fix.monthlySpend).toBeGreaterThanOrEqual(fix.monthlyPlanned / 2 - 500);
    }
    expect(seen).toContain("spend-less");
    expect(seen).not.toContain("save-more");
  });

  it("runs short before the stop when only locked money is left to pay the gap", () => {
    const base = withoutSalary();
    const row = base.snapshot.investments[0]!;
    base.snapshot.investments = [
      { ...row, id: "bank", type: "FD", value: 2e5, monthlyContribution: 0 },
      { ...row, id: "pf", type: "EPF_VPF", value: 1e8, monthlyContribution: 0 },
    ];
    const money = moneyAtStop({ ...base, stopAge: 55 });
    expect(money.workStopsYear).toBe(25);
    expect(howLongMoneyLasts(money).steadyRunsOutAge).toBe(30);
  });

  it("does not offer a later stop to a household with no salary", () => {
    for (let scale = 0.5; scale < 40; scale *= 1.4) {
      const base = withoutSalary();
      for (const inv of base.snapshot.investments) inv.value *= scale;
      expect(moneyFix({ ...base, stopAge: 45 })?.kind).not.toBe("stop-later");
    }
  });
});

describe("trying a suggested change", () => {
  beforeEach(() => setActivePinia(createPinia()));

  for (const [name, load] of SEEDS) {
    it(`${name}: every change offered makes the money last`, () => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      load(h, a);
      const snapshot = JSON.parse(JSON.stringify(h.data)) as typeof h.data;
      let offered = 0;
      for (const stopAge of [40, 45, 50, 55]) {
        const input = { snapshot, assumptions: a.values, lens: LENS, currentYear: YEAR, stopAge };
        for (const fix of moneyFixes(input)) {
          offered++;
          const after = previewFix(input, fix);
          expect(after.status).toBe("ok");
          expect(after.steadyRunsOutAge, `${fix.kind} at ${stopAge}`).toBeNull();
        }
      }
      expect(offered).toBeGreaterThan(0);
    });
  }
});
