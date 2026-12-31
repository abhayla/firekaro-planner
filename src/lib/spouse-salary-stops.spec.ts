import { describe, it, expect } from "vitest";
import { derive } from "./derive";
import { realAnnualSurplusAt, realIncomeAt, realIncomeScaleAt, salaryStopAges } from "./income-path";
import { baselineYearsToFire, runStressScenarios } from "./stress-test";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";

setActivePinia(createPinia());
loadSeedPersona(useHouseholdStore(), useAssumptionsStore(), "2026-27");
const seeded = useHouseholdStore().data;
const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-30" };
const years = (secondBornIn: number, secondStopsAt: number) =>
  derive(
    {
      ...seeded,
      members: seeded.members.map((m) =>
        m.id === "priya"
          ? { ...m, dateOfBirth: `${secondBornIn}-04-01`, targetRetirementAge: secondStopsAt, planToAge: 90 }
          : m,
      ),
    },
    DEFAULT_ASSUMPTIONS,
    lens,
    { currentYear: 2026 },
  ).yearsToRegular;

describe("a partner's salary stops at their own retirement", () => {
  it("pays nothing from the stop age", () => {
    const path = { annualAmount: 100, ageAtYear0: 55, realGrowthPercent: 0, taperAge: 50, stopAge: 60 };
    expect(realIncomeAt(path, 4)).toBe(100);
    expect(realIncomeAt(path, 5)).toBe(0);
  });

  it("gives a later date than the same salary lasting longer", () => {
    expect(years(1972, 60)).toBeGreaterThan(years(1972, 75));
  });
});

describe("which salaries stop", () => {
  const owner = { id: "owner", age: 35, targetRetirementAge: 47, salary: 100 };
  const partner = (targetRetirementAge?: number, age = 40) => ({ id: "partner", age, targetRetirementAge, salary: 100 });
  const stops = (...earners: Parameters<typeof salaryStopAges>[0]) => [...salaryStopAges(earners)];

  it("stops a partner at the age chosen for them, older or younger", () => {
    expect(stops(owner, partner(50))).toEqual([["partner", 50]]);
    expect(stops(owner, partner(45, 30))).toEqual([["partner", 45]]);
  });

  it("counts a partner with no chosen age to 60", () => {
    expect(stops(owner, partner(undefined))).toEqual([["partner", 60]]);
  });

  it("counts one more year when the chosen age has passed", () => {
    expect(stops(owner, partner(38))).toEqual([["partner", 41]]);
  });

  it("never stops the first earner, whose date is the one being worked out", () => {
    expect(stops(owner).length).toBe(0);
    expect(stops({ ...owner, salary: 0 }, partner(50))).toEqual([["partner", 50]]);
  });

  it("stops nothing for a partner with no salary", () => {
    expect(stops(owner, { ...partner(50), salary: 0 })).toEqual([]);
  });

  it("keeps no contribution once the only salary has stopped", () => {
    const only = { annualAmount: 100, ageAtYear0: 56, realGrowthPercent: 0, taperAge: 50, stopAge: 60 };
    expect(realIncomeScaleAt([only], 4)).toBe(0);
  });

  it("taxes the salary that is left at its own rate, not the blended one", () => {
    const paths = [
      { annualAmount: 4_000_000, ageAtYear0: 40, realGrowthPercent: 0, taperAge: 50, ownTaxRate: 0.2 },
      { annualAmount: 1_200_000, ageAtYear0: 55, realGrowthPercent: 0, taperAge: 50, ownTaxRate: 0, stopAge: 60 },
    ];
    const at = (year: number) =>
      realAnnualSurplusAt(
        { paths, nonSalaryIncome0: 0, effectiveTaxRate0: 800_000 / 5_200_000, annualExpenses0: 0, realExpenseDrift: 0 },
        year,
      );
    expect(at(0)).toBeCloseTo(4_400_000);
    expect(at(5)).toBeCloseTo(3_200_000);
  });
});

describe("after the only salary stops", () => {
  it("still invests what the other income leaves over when a monthly amount is tried", () => {
    const base = seeded.members.find((m) => m.id === "rohit")!;
    const partner = seeded.members.find((m) => m.id === "priya")!;
    const household = {
      ...seeded,
      members: [
        { ...base, dateOfBirth: "1967-04-01", targetRetirementAge: 60 },
        { ...partner, salary: undefined },
      ],
      investments: [],
      businesses: [{ ...seeded.businesses[0], ownerId: "priya", annualProfit: 100, isOperated: true }],
      otherIncome: [
        { id: "r", ownerId: "priya", type: "Rental" as const, label: "Flats", amount: 10_000_000, frequency: "yearly" as const },
      ],
    };
    const run = derive(household as unknown as typeof seeded, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2026, monthlyContributionReal: 400_000 });
    const schedule = run.nominalContributionSchedule as (year: number) => number;
    expect(schedule(5)).toBeGreaterThan(0);
  });
});

describe("what the FIRE screen is told about stopped salaries", () => {
  const withPartner = (born: string, stopsAt: number) =>
    derive(
      {
        ...seeded,
        members: seeded.members.map((m) =>
          m.id === "priya" ? { ...m, dateOfBirth: born, targetRetirementAge: stopsAt } : m,
        ),
      },
      DEFAULT_ASSUMPTIONS,
      lens,
      { currentYear: 2026 },
    ).salaryStops;

  it("names the salary that ends before the FIRE date, and the age", () => {
    expect(withPartner("1970-04-01", 60)).toMatchObject([{ memberId: "priya", stopAge: 60, inYears: 4 }]);
  });

  it("flags a chosen age earlier than the age the salary is counted to", () => {
    expect(withPartner("1970-04-01", 50)).toMatchObject([{ stopAge: 57, chosenAge: 50 }]);
    expect(withPartner("1970-04-01", 60)).toMatchObject([{ stopAge: 60, chosenAge: 60 }]);
  });

  it("never brings the date later when the partner works longer", () => {
    const dates = [45, 50, 55, 65].map((age) => years(1984, age));
    for (let i = 1; i < dates.length; i++) expect(dates[i]).toBeLessThanOrEqual(dates[i - 1]!);
    expect(dates[0]).toBeGreaterThan(dates[dates.length - 1]!);
  });

  it("says nothing when the salary outlasts the FIRE date", () => {
    expect(withPartner("1993-04-01", 90)).toEqual([]);
  });
});

describe("spending more than is left after the partner stops", () => {
  const run = (extraMonthly: number, partnerStops: number) =>
    derive(
      {
        ...seeded,
        members: seeded.members.map((m) => (m.id === "priya" ? { ...m, targetRetirementAge: partnerStops } : m)),
        expenses: {
          ...seeded.expenses,
          recurring: [{ id: "x", label: "x", amount: extraMonthly, frequency: "M" as const, source: "manual" as const }],
        },
      },
      DEFAULT_ASSUMPTIONS,
      lens,
      { currentYear: 2026 },
    );

  it("draws the shortfall from the corpus instead of forgetting it", () => {
    const schedule = run(210_000, 31).nominalContributionSchedule as (year: number) => number;
    expect(schedule(0)).toBeGreaterThan(0);
    expect(schedule(5)).toBeLessThan(0);
  });

  it("says so, for the screens that cannot model it", () => {
    expect(run(210_000, 31).drawsDownBeforeDate).toBe(true);
    expect(run(0, 60).drawsDownBeforeDate).toBe(false);
  });

  it("says so even when no date is ever reached and the target age comes first", () => {
    const k = run(400_000, 60);
    expect(Number.isFinite(k.yearsToRegular) && k.yearsToRegular < 55).toBe(false);
    expect(k.drawsDownBeforeDate).toBe(true);
  });

  it("is never helped in a stress test by spending more", () => {
    const k = run(210_000, 31);
    const args = {
      annualExpenses: k.annualExpensesToday,
      swr: k.effectiveSWR,
      expectedReturn: k.blendedReturn,
      totalCorpus: k.totalCorpus,
      annualIncomeTotal: k.annualIncome.total,
      fireNumberToday: k.fireNumber,
      targetGrowthNominal: k.effectiveTargetGrowthNominal,
      contributionSchedule: k.nominalContributionSchedule,
      expectedReturnSchedule: k.expectedReturnSchedule,
    };
    const base = baselineYearsToFire(args);
    for (const r of runStressScenarios(args).results) {
      if (r.scenario.apply(args as never).annualExpenses > args.annualExpenses) expect(r.yearsToFire).toBeGreaterThanOrEqual(base);
    }
  });

  it("is never earlier for spending more", () => {
    expect(run(210_000, 31).yearsToRegular).toBeGreaterThanOrEqual(run(150_000, 31).yearsToRegular);
  });
});
