import { describe, it, expect } from "vitest";
import { derive } from "@/lib/derive";
import { resolveHouseholdBasket } from "@/lib/assumption-math";
import { incomeIfYouStopToday } from "@/lib/income-today";
import { NOT_A_LISTED_PROPERTY, propertyAssumptionText, rentContinues } from "@/lib/let-property";
import { DEFAULT_ASSUMPTIONS as A } from "@/types/assumptions";
import type { Household } from "@/types/household";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2027-01-02" };
const CLOCK = { today: "2027-01-02", year: 2027, fy: "2026-27" };

type Flat = { id: string; value: number; rent: number; answer?: "Sell" | "Keep" };

/** Made-up couple with the given let flats. */
function couple(flats: Flat[]): Household {
  const person = (id: string, born: number, annualCTC: number) => ({
    id, name: id, role: "ADULT" as const, dateOfBirth: `${born}-03-01`, targetRetirementAge: 46,
    salary: { hikePercent: 0, annualCTC, hasEpf: true },
  });
  const money = (id: string, type: "MutualFunds" | "EPF_VPF" | "FD", value: number, monthlyContribution = 0) =>
    ({ id, type, label: id, value, monthlyContribution, ownerId: "a" });
  return {
    id: "h", name: "Made up",
    members: [person("a", 1985, 6000000), person("b", 1986, 1500000)],
    liabilities: [], insurance: [], businesses: [],
    investments: [
      money("mf", "MutualFunds", 40000000, 100000),
      money("pf", "EPF_VPF", 12000000, 40000),
      money("fd", "FD", 12000000),
      ...flats.map((f) => ({
        id: f.id, type: "RealEstate" as const, label: f.id, value: f.value, ownerId: "a",
        ...(f.answer ? { whenYouStop: f.answer } : {}),
      })),
    ],
    otherIncome: flats.map((f) => ({
      id: `rent-${f.id}`, type: "Rental" as const, source: "Direct", sourceEntityId: f.id,
      label: f.id, amount: f.rent, frequency: "M" as const, ownerId: "a", isTaxExempt: false,
    })),
    expenses: { avgMonthly: 250000, recurring: [], plannedFuture: [] },
  } as unknown as Household;
}

const plan = (h: Household) => derive(h, A, LENS, { currentYear: 2027 });
const age = (h: Household) => plan(h).anchorAge + Math.ceil(plan(h).yearsToRegular);
const flat = (rent: number, answer?: "Sell" | "Keep") => couple([{ id: "f1", value: 30000000, rent, answer }]);

describe("a let property is sold or kept, never both", () => {
  it("a kept property's value is not counted, and its rent pays spending", () => {
    const k = plan(flat(100000, "Keep"));
    expect(k.totalCorpus).toBe(64000000);
    expect(k.taxProfile.rentNetAnnual).toBeGreaterThan(0);
    expect(k.propertyAssumed).toBeNull();
  });

  it("kept rent rises with prices, so it pays off less of a faster-rising spend each year", () => {
    const k = plan(flat(100000, "Keep"));
    const base = (t: number) => k.regularTargetComponentsRealAt(t).base;
    const spendingOnly = (1 + resolveHouseholdBasket(A)) / (1 + A.inflation);
    expect(base(10) / base(0)).toBeGreaterThan(spendingOnly ** 10 * 1.001);
  });

  it("a sold property's value is counted, and its rent stops", () => {
    const k = plan(flat(100000, "Sell"));
    expect(k.totalCorpus).toBe(94000000);
    expect(k.taxProfile.rentNetAnnual).toBe(0);
  });

  it.each([25000, 100000, 200000])("unanswered takes whichever gives the later date (rent %i)", (rent) => {
    const open = plan(flat(rent));
    const later = Math.max(age(flat(rent, "Sell")), age(flat(rent, "Keep")));
    expect(age(flat(rent))).toBe(later);
    if (age(flat(rent, "Keep")) !== age(flat(rent, "Sell")))
      expect(open.propertyAssumed).toBe(age(flat(rent, "Keep")) > age(flat(rent, "Sell")) ? "Keep" : "Sell");
  });

  it("a rent linked to no property is counted whichever way", () => {
    const h = flat(100000, "Sell");
    h.otherIncome[0]!.sourceEntityId = NOT_A_LISTED_PROPERTY;
    expect(plan(h).taxProfile.rentNetAnnual).toBeGreaterThan(0);
  });

  it("with several properties, an unlinked rent counts only when they are assumed kept", () => {
    const h = couple([
      { id: "f1", value: 20000000, rent: 60000, answer: "Keep" },
      { id: "f2", value: 10000000, rent: 20000, answer: "Sell" },
    ]);
    const line = { ...h.otherIncome[0]!, sourceEntityId: undefined };
    expect(rentContinues(line, h.investments, "Keep")).toBe(true);
    expect(rentContinues(line, h.investments, "Sell")).toBe(false);
  });

  it("says what was assumed only for what is unanswered, by name", () => {
    expect(propertyAssumptionText(flat(100000), "Keep")).toContain("keep f1");
    expect(propertyAssumptionText(flat(100000, "Keep"), "Sell")).toBeNull();
    const two = couple([
      { id: "f1", value: 20000000, rent: 60000, answer: "Keep" },
      { id: "f2", value: 10000000, rent: 20000, answer: "Keep" },
    ]);
    two.otherIncome[0]!.sourceEntityId = undefined;
    expect(propertyAssumptionText(two, "Sell")).not.toContain("you sell");
  });

  it("money set against the plan's need uses the plan's own assumption", () => {
    const h = flat(100000);
    const money = (answer: "Sell" | "Keep") => incomeIfYouStopToday(flat(100000, answer), A, CLOCK).basis.money;
    expect(incomeIfYouStopToday(h, A, CLOCK, "Keep").basis.money).toBe(money("Keep"));
    expect(incomeIfYouStopToday(h, A, CLOCK, "Sell").basis.money).toBe(money("Sell"));
  });

  it("stop today shows the lower of the two while unanswered", () => {
    const monthly = (answer?: "Sell" | "Keep") => incomeIfYouStopToday(flat(100000, answer), A, CLOCK).monthlyAfterTax;
    expect(monthly()).toBe(Math.min(monthly("Sell"), monthly("Keep")));
  });
});
