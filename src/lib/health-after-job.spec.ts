import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { emptyHousehold, useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { derive } from "@/lib/derive";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Household } from "@/types/household";
import {
  estimatedFamilyPremium,
  insuredPeople,
  extraPremiumAt,
  impliedRealRate,
  ownHealthPremiums,
  unclearPremiumLines,
  unclearPremiumRows,
  memberDiscount,
  estimateCoverLakh,
  premiumAgeFactor,
  premiumPriceFactor,
  premiumReserve,
  type PremiumInput,
} from "./health-after-job";

const input: PremiumInput = {
  premiumToday: 30_000,
  ownPremiums: 0,
  insured: [{ name: "A", age: 35 }],
  premiumRise: 0.09,
  generalInflation: 0.06,
  householdInflation: 0.0624,
};
const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-29" };
const run = (h: Household) => derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2026 });

describe("health premium after the job ends (F10)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("follows the insurer's age chart and stops at its ends", () => {
    expect(premiumAgeFactor(35)).toBe(8729);
    expect(premiumAgeFactor(10)).toBe(4079);
    expect(premiumAgeFactor(120)).toBe(72127);
  });

  it("starts at the typed figure, then rises with price and age", () => {
    expect(extraPremiumAt(input, 0)).toBeCloseTo(30_000);
    expect(extraPremiumAt(input, 45)).toBeCloseTo(
      (30_000 * premiumPriceFactor(0.09, 0.06, 45) * premiumAgeFactor(80)) / 8729,
    );
  });

  it("holds the rise for five years, then eases to 1% above inflation", () => {
    const year = (y: number) => premiumPriceFactor(0.101, 0.06, y + 1) / premiumPriceFactor(0.101, 0.06, y);
    expect(year(0)).toBeCloseTo(1.101 / 1.06);
    expect(year(4)).toBeCloseTo(1.101 / 1.06);
    expect(year(10)).toBeLessThan(year(4));
    expect(year(19)).toBeCloseTo(1.07 / 1.06);
    expect(year(40)).toBeCloseTo(1.07 / 1.06);
    // A rise the user sets below the long-run figure is left as it is.
    expect(premiumPriceFactor(0.05, 0.06, 30)).toBeCloseTo(Math.pow(1.05 / 1.06, 30));
  });

  it("subtracts premiums already in spending and never goes below zero", () => {
    expect(extraPremiumAt({ ...input, ownPremiums: 12_000 }, 0)).toBeCloseTo(18_000);
    expect(extraPremiumAt({ ...input, ownPremiums: 90_000 }, 0)).toBe(0);
  });

  it("values a flat premium like any other spending", () => {
    const rate = impliedRealRate(0.0325, 45);
    let value = 0;
    for (let k = 0; k < 45; k++) value += Math.pow(1 + rate, -k);
    expect(value).toBeCloseTo(1 / 0.0325, 4);
    expect(premiumReserve({ ...input, premiumToday: 0 }, 10, 40, rate)).toBe(0);
  });

  it("counts the family's own policies, not a parent's", () => {
    const h: Household = {
      ...emptyHousehold(),
      members: [
        { id: "a", name: "A", dateOfBirth: "1991-01-01", role: "ADULT" },
        { id: "p", name: "P", dateOfBirth: "1960-01-01", role: "ADULT", relation: "Father" },
      ] as Household["members"],
      insurance: [
        { id: "1", type: "Health", provider: "X", sumAssured: 1, annualPremium: 10_000, insuredPersonId: "a" },
        { id: "2", type: "Health", provider: "X", sumAssured: 1, annualPremium: 40_000, insuredPersonId: "p" },
        { id: "3", type: "Life", provider: "X", sumAssured: 1, annualPremium: 5_000, insuredPersonId: "a" },
      ],
    };
    expect(ownHealthPremiums(h)).toBe(10_000);
    expect(insuredPeople(h, 2026)).toMatchObject([{ name: "A", age: 35 }]);
  });

  it("never drops the user or their partner as a child, however they are labelled", () => {
    const h: Household = {
      ...emptyHousehold(),
      members: [
        { id: "a", name: "A", dateOfBirth: "1991-01-01", role: "ADULT", relation: "Son" },
        { id: "b", name: "B", dateOfBirth: "1992-01-01", role: "ADULT", relation: "Daughter-in-law" },
        { id: "c", name: "C", dateOfBirth: "2016-01-01", role: "CHILD", relation: "Daughter" },
      ] as Household["members"],
    };
    expect(insuredPeople(h, 2026)).toMatchObject([
      { name: "A", age: 35 },
      { name: "B", age: 34 },
      { name: "C", age: 10, until: 25 },
    ]);
  });

  it("takes off only the premiums spending holds on the day work stops", () => {
    const own = { ...input, ownPremiums: 20_000 };
    // Twenty years after stopping today, spending still holds today's 20,000 and no more.
    expect(extraPremiumAt(own, 20, 0)).toBeCloseTo(extraPremiumAt(input, 20) - 20_000, 6);
  });

  it("counts an estimate when blank, nothing at zero, and never brings the date earlier", () => {
    const store = useHouseholdStore();
    store.hydrate();
    loadSeedPersona(store, useAssumptionsStore());
    const base = run({ ...store.data, healthPremiumAfterJob: 0 });
    expect(base.healthPremiumReserve).toBe(0);
    const estimated = run({ ...store.data, healthPremiumAfterJob: undefined });
    expect(estimated.fireNumber).toBeGreaterThan(base.fireNumber);
    expect(estimated.yearsToRegular).toBeGreaterThanOrEqual(base.yearsToRegular);
    const withPremium = run({ ...store.data, healthPremiumAfterJob: 60_000 });
    expect(withPremium.fireNumber).toBeGreaterThan(base.fireNumber);
    expect(withPremium.yearsToRegular).toBeGreaterThanOrEqual(base.yearsToRegular);
    expect(withPremium.variants.leanFIRE).toBeGreaterThan(base.variants.leanFIRE);
    const parts = withPremium.regularTargetComponentsRealAt(0);
    expect(parts.total).toBeCloseTo(withPremium.fireNumber, 0);
  });

  it("knows a parent from a user who is one, and gives members their share", () => {
    const member = (id: string, year: number, relation: string) => ({
      id, name: id, dateOfBirth: `${year}-01-01`, role: "ADULT", relation,
    });
    const h = {
      ...emptyHousehold(),
      members: [member("you", 1991, "Father"), member("wife", 1992, "Mother"), member("mom", 1960, "Mom")],
    } as unknown as Household;
    expect(insuredPeople(h, 2026).map((p) => p.age)).toEqual([35, 34]);

    const store = useHouseholdStore();
    store.hydrate();
    loadSeedPersona(store, useAssumptionsStore());
    const before = run(store.data).individualFireByMember;
    const after = run({ ...store.data, healthPremiumAfterJob: 60_000 }).individualFireByMember;
    after.forEach((m, i) => expect(m.individualFireNumber).toBeGreaterThan(before[i]!.individualFireNumber));
  });

  it("sums the chart person by person and drops a child at 25", () => {
    const member = (id: string, year: number, role: string, relation?: string) => ({
      id, name: id, dateOfBirth: `${year}-01-01`, role, relation,
    });
    const h = {
      ...emptyHousehold(),
      members: [
        member("a", 1996, "ADULT"),
        member("b", 1997, "ADULT", "Spouse"),
        member("c", 2022, "DEPENDENT", "Child"),
        member("d", 2024, "DEPENDENT", "Child"),
      ],
      expenses: { ...emptyHousehold().expenses, avgMonthly: 50_000 },
    } as unknown as Household;
    // By hand from the chart: (7,636 + 7,615 + 3,742 + 3,699), less 15% for four members.
    expect(estimatedFamilyPremium(h, 2026)).toBe(19_288);
    const family: PremiumInput = { ...input, premiumToday: 19_288, insured: insuredPeople(h, 2026), premiumRise: 0.06 };
    // In 35 years the children are gone: (39,109 + 38,788), less 5% for two members.
    expect(extraPremiumAt(family, 35)).toBeCloseTo(74_002, -1);
    expect(estimatedFamilyPremium(emptyHousehold(), 2026)).toBe(0);
  });

  it("starts from what a family pays when that is more than the chart", () => {
    const paying = (annualPremium: number) =>
      ({
        ...emptyHousehold(),
        members: [{ id: "a", name: "a", dateOfBirth: "1996-01-01", role: "ADULT" }],
        insurance: [{ id: "p", type: "Health", insuredPersonId: "a", annualPremium }],
        expenses: { ...emptyHousehold().expenses, avgMonthly: 50_000 },
      }) as unknown as Household;
    const chartOnly = estimatedFamilyPremium(paying(0), 2026);
    expect(estimatedFamilyPremium(paying(chartOnly - 1_000), 2026)).toBe(chartOnly);
    expect(estimatedFamilyPremium(paying(chartOnly + 20_000), 2026)).toBe(chartOnly + 20_000);
  });
});

describe("premiums typed as spending", () => {
  const line = (label: string, extra: Partial<Household["expenses"]["recurring"][number]> = {}) => ({
    id: label,
    label,
    amount: 12_000,
    frequency: "A" as const,
    source: "manual" as const,
    ...extra,
  });
  const home = (lines: Household["expenses"]["recurring"]): Household => {
    const h = emptyHousehold();
    return { ...h, expenses: { ...h.expenses, recurring: lines } };
  };

  it("takes off premium lines that say they are the family's", () => {
    const h = home([line("Family health insurance premium"), line("Self mediclaim", { frequency: "M" })]);
    expect(ownHealthPremiums(h)).toBe(156_000);
    expect(unclearPremiumLines(h)).toEqual([]);
  });

  // The two answers the card offers for an unnamed line.
  it("settles an unnamed line by either answer added to its name", () => {
    const ours = home([line("Health insurance premium for my family")]);
    expect(ownHealthPremiums(ours)).toBeGreaterThan(0);
    expect(unclearPremiumLines(ours)).toEqual([]);
    const unnamed = home([line("Health insurance premium"), line("Health insurance premium", { kind: "parents" })]);
    expect(unclearPremiumRows(unnamed).ids).toEqual([unnamed.expenses.recurring[0]!.id]);
    const theirs = home([line("Health insurance premium (parents or others)")]);
    expect(ownHealthPremiums(theirs)).toBe(0);
    expect(unclearPremiumLines(theirs)).toEqual([]);
  });

  it("leaves a line that does not say who it covers, and names it", () => {
    const h = home([line("Health insurance")]);
    expect(ownHealthPremiums(h)).toBe(0);
    expect(unclearPremiumLines(h)).toEqual(["Health insurance"]);
  });

  it("takes no typed line off when someone at home is not on the policy", () => {
    const h = home([line("Family health insurance")]);
    h.members = [
      { id: "a", name: "A", dateOfBirth: "1991-01-01", role: "ADULT", relation: "Self" },
      { id: "m", name: "M", dateOfBirth: "1961-01-01", role: "DEPENDENT", relation: "Mother" },
    ] as Household["members"];
    expect(ownHealthPremiums(h)).toBe(0);
  });

  it("leaves lines that are not the family's lasting health premium", () => {
    const lines = [
      line("Parents health insurance"),
      line("Health insurance", { kind: "parents" }),
      line("Health insurance for dad"),
      line("Life insurance premium"),
      line("Health club membership"),
      line("Health insurance", { endYear: 2030 }),
      line("Health premium", { source: "auto-insurance" }),
      line("Mummy Papa mediclaim"),
      line("In laws health insurance"),
      line("Medical bills not covered by insurance"),
      line("Mediclaim copay and medicines"),
      line("Health and term insurance premium"),
      line("Health & car insurance"),
      line("Pet health insurance"),
      line("Kamla health insurance"),
    ];
    expect(ownHealthPremiums(home(lines))).toBe(0);
  });
});

describe("the insurer's chart", () => {
  it("prices children at their own rates and gives the floater discount", () => {
    // Rows read off the chart; the code is within a rupee of each.
    for (const [age, five, ten] of [[4, 3096, 3742], [30, 6094, 7636], [46, 12200, 15946], [53, 19191, 27159], [64, 29981, 38788]]) {
      expect(Math.abs(premiumAgeFactor(age!, 5) - five!)).toBeLessThanOrEqual(1);
      expect(Math.abs(premiumAgeFactor(age!) - ten!)).toBeLessThanOrEqual(1);
    }
    expect([1, 2, 3, 4, 6].map(memberDiscount)).toEqual([0, 0.05, 0.1, 0.15, 0.15]);
  });

  it("prices ₹5 lakh for a household spending under ₹5 lakh a year", () => {
    const h = emptyHousehold();
    expect(estimateCoverLakh(h)).toBe(10); // nothing typed: keep the dearer cover
    expect(estimateCoverLakh({ ...h, expenses: { ...h.expenses, avgMonthly: 20_000 } })).toBe(5);
    expect(estimateCoverLakh({ ...h, expenses: { ...h.expenses, avgMonthly: 50_000 } })).toBe(10);
  });
});
