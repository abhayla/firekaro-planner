import { describe, it, expect } from "vitest";
import { derive } from "./derive";
import { realAnnualSurplusAt, realIncomeAt, realIncomeScaleAt, salaryStopAges } from "./income-path";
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

describe("an older partner's salary stops at their own retirement", () => {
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
  const older = { id: "older", age: 56, targetRetirementAge: 58, salary: 100 };
  const younger = { id: "younger", age: 35, targetRetirementAge: 50, salary: 100 };

  it("does not depend on which partner was typed in first", () => {
    expect([...salaryStopAges([older, younger])]).toEqual([["older", 60]]);
    expect([...salaryStopAges([younger, older])]).toEqual([["older", 60]]);
  });

  it("stops the older salary when the younger partner only runs a business", () => {
    expect([...salaryStopAges([older, { ...younger, salary: 0 }])]).toEqual([["older", 60]]);
  });

  it("settles partners of the same age the same way in either order", () => {
    const a = { id: "a", age: 54, targetRetirementAge: 75, salary: 100 };
    const b = { id: "b", age: 54, targetRetirementAge: 50, salary: 100 };
    expect([...salaryStopAges([a, b])]).toEqual([["b", 60]]);
    expect([...salaryStopAges([b, a])]).toEqual([["b", 60]]);
  });

  it("keeps no contribution once the only salary has stopped", () => {
    const only = { annualAmount: 100, ageAtYear0: 56, realGrowthPercent: 0, taperAge: 50, stopAge: 60 };
    expect(realIncomeScaleAt([only], 4)).toBe(0);
  });

  it("settles identical partners the same way in either order", () => {
    const a = { id: "a", age: 54, salary: 100, hikePercent: 15 };
    const b = { id: "b", age: 54, salary: 100, hikePercent: 5 };
    expect([...salaryStopAges([a, b])]).toEqual([...salaryStopAges([b, a])]);
  });

  it("leaves a sole earner's salary alone", () => {
    expect(salaryStopAges([older]).size).toBe(0);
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
    expect(withPartner("1970-04-01", 57)).toMatchObject([{ stopAge: 60, chosenAge: 57 }]);
    expect(withPartner("1970-04-01", 60)[0]?.chosenAge).toBeUndefined();
  });

  it("says nothing when the salary outlasts the FIRE date", () => {
    expect(withPartner("1993-04-01", 90)).toEqual([]);
  });
});
