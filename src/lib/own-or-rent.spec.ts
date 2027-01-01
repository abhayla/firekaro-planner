import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore, emptyHousehold } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadSeed } from "@/seeds";
import { derive } from "@/lib/derive";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import {
  buyVersusRent,
  buyVersusStaying,
  minDownPayment,
  emiFor,
  ownOrRent,
  saleProceeds,
  withoutRent,
  OWN_OR_RENT_DEFAULTS,
  type OwnOrRentInput,
} from "./own-or-rent";

const CLOCK = { today: "2026-12-29", year: 2026, fy: "2026-27" };
const input: OwnOrRentInput = {
  ...OWN_OR_RENT_DEFAULTS,
  monthlyRent: 30_000,
  rentInSpending: true,
  price: 8_000_000,
  downPayment: 1_600_000,
  stayYears: 99,
};
const household = () => {
  const store = useHouseholdStore();
  store.hydrate();
  loadSeedPersona(store, useAssumptionsStore());
  return store.data;
};
const run = (change: Partial<OwnOrRentInput> = {}) =>
  ownOrRent(household(), DEFAULT_ASSUMPTIONS, { ...input, ...change }, CLOCK);
const age = (a: number | null | undefined) => a ?? Infinity;

describe("own or rent (F8)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("matches the planner's own date when housing costs nothing", () => {
    const h = household();
    h.expenses.recurring = h.expenses.recurring.filter((r) => !/rent/i.test(r.label));
    const k = derive(h, DEFAULT_ASSUMPTIONS, { isFamilyView: false, viewingMemberId: null, currentFY: CLOCK.fy, asOfDate: CLOCK.today }, { currentYear: CLOCK.year });
    const none = ownOrRent(h, DEFAULT_ASSUMPTIONS, { ...input, monthlyRent: 0, rentInSpending: false }, CLOCK);
    expect(none.rent.fireAge).toBe(k.householdFireAge);
  });

  it("gives the main screen's age for 'as you are now', even across a year boundary", () => {
    // More saving puts this sample a month past a whole year, where stepping monthly rounded down.
    loadSeed("iyers");
    const store = useHouseholdStore();
    store.hydrate();
    const h = store.data;
    h.expenses.recurring = h.expenses.recurring.filter((r) => !/rent/i.test(r.label));
    h.investments.forEach((i) => {
      i.value *= 1.3;
      i.monthlyContribution = (i.monthlyContribution ?? 0) * 1.3;
    });
    const a = useAssumptionsStore().values;
    const k = derive(h, a, { isFamilyView: false, viewingMemberId: null, currentFY: CLOCK.fy, asOfDate: CLOCK.today }, { currentYear: CLOCK.year });
    const none = ownOrRent(h, a, { ...input, monthlyRent: 0, rentInSpending: false }, CLOCK);
    expect(none.rent.fireAge).toBe(k.householdFireAge);
    expect(none.mainAge).toBe(k.householdFireAge);
  });

  it("gives buying no age when today's plan has none", () => {
    loadSeed("mehtas");
    const store = useHouseholdStore();
    store.hydrate();
    const h = store.data;
    h.expenses.recurring = h.expenses.recurring.filter((r) => !/rent/i.test(r.label));
    h.investments.forEach((i) => {
      i.value *= 0.1;
      i.monthlyContribution = (i.monthlyContribution ?? 0) * 0.1;
    });
    h.expenses.avgMonthly *= 1.3;
    const r = ownOrRent(h, useAssumptionsStore().values, { ...input, monthlyRent: 0, rentInSpending: false, price: 2_000_000, downPayment: 200_000 }, CLOCK);
    expect(r.rent.fireAge).toBeNull();
    expect(r.buy).not.toBeNull();
    expect(r.buy!.fireAge).toBeNull();
  });

  it("gets later with more rent, or a dearer house", () => {
    expect(age(run({ monthlyRent: 60_000 }).rent.fireAge)).toBeGreaterThanOrEqual(age(run().rent.fireAge));
    expect(run({ monthlyRent: 60_000 }).rent.fireNumber).toBeGreaterThan(run().rent.fireNumber);
    const cheap = run({ price: 5_000_000, downPayment: 1_000_000 }).buy!;
    const dear = run({ price: 12_000_000, downPayment: 1_000_000 }).buy!;
    expect(dear.fireNumber).toBeGreaterThan(cheap.fireNumber);
    expect(age(dear.fireAge)).toBeGreaterThanOrEqual(age(cheap.fireAge));
  });

  it("shows no buy figure when spendable savings cannot cover the down payment", () => {
    const r = run({ price: 900_000_000, downPayment: 200_000_000 });
    expect(r.buy).toBeNull();
    expect(r.upfront).toBeGreaterThan(r.spendable);
  });

  it("takes rent out of spending once, from a rent line or the monthly figure", () => {
    const base = { ...emptyHousehold(), expenses: { avgMonthly: 100_000, recurring: [], plannedFuture: [] } };
    expect(withoutRent(base, input).expenses.avgMonthly).toBe(70_000);
    expect(withoutRent(base, { ...input, rentInSpending: false }).expenses.avgMonthly).toBe(100_000);
    const lined = { ...base, expenses: { ...base.expenses, recurring: [{ id: "r", label: "House rent", amount: 30_000, frequency: "M" as const }] } };
    const out = withoutRent(lined as never, input);
    expect(out.expenses.recurring).toHaveLength(0);
    expect(out.expenses.avgMonthly).toBe(100_000);
    // Trying a higher rent than the line takes nothing extra out of other spending.
    expect(withoutRent(lined as never, { ...input, monthlyRent: 40_000 }).expenses.avgMonthly).toBe(100_000);
  });

  it("leaves rent paid for someone else in spending", () => {
    const h = emptyHousehold();
    const line = (label: string) => ({ id: label, label, amount: 15_000, frequency: "M" as const });
    const lines = [line("House rent"), line("Parents' house rent"), line("Shop rent")];
    const out = withoutRent({ ...h, expenses: { ...h.expenses, recurring: lines } } as never, input);
    expect(out.expenses.recurring.map((r) => r.label)).toEqual(["Parents' house rent", "Shop rent"]);
  });

  it("gives no date when spending leaves nothing to save", () => {
    const h = household();
    h.expenses.avgMonthly = 10_000_000;
    const r = ownOrRent(h, DEFAULT_ASSUMPTIONS, input, CLOCK);
    expect(r.rent.fireAge).toBeNull();
  });

  it("works out the loan and the sale", () => {
    expect(emiFor(6_400_000, 0.085, 20)).toBeCloseTo(55_541, -1);
    const soon = saleProceeds(input, 1, 0.06);
    const later = saleProceeds(input, 25, 0.06);
    // One year on: 83.1L after costs, less about 62.7L still owed; no gain, so no tax.
    expect(soon).toBeGreaterThan(1_950_000);
    expect(soon).toBeLessThan(2_100_000);
    // No loan left after 25 years: price less 2% costs less tax on the gain.
    const sale = 8_000_000 * Math.pow(1.06, 25) * 0.98;
    expect(later).toBeCloseTo(sale - (sale - 8_560_000) * 0.125 * 1.04 * 1.15, 0);
  });
});

describe("buyVersusRent", () => {
  const at = (fireNumber: number, fireAge: number | null) => ({ fireNumber, fireAge });

  it("states the difference without a verdict", () => {
    expect(buyVersusRent(at(5e7, 50), at(5.5e7, 51))).toMatch(/more than renting; FIRE comes 1 year later\.$/);
    expect(buyVersusRent(at(5e7, 52), at(4e7, 50))).toMatch(/less than renting; FIRE comes 2 years earlier\.$/);
    expect(buyVersusRent(at(5e7, 50), at(5e7, null))).toMatch(/not reached if you buy/);
    expect(buyVersusRent(at(5e7, null), at(4e7, 50), false)).toMatch(/less than renting\.$/);
  });
});

describe("house price rise and bank limits", () => {
  const sale = { ...OWN_OR_RENT_DEFAULTS, price: 1e7, downPayment: 3e6 } as unknown as OwnOrRentInput;

  it("changes what a sale brings in", () => {
    expect(saleProceeds(sale, 10, 0.1)).toBeGreaterThan(saleProceeds(sale, 10, 0));
  });

  it("follows the loan-to-value caps", () => {
    expect(minDownPayment(3e6)).toBeCloseTo(3e5);
    expect(minDownPayment(5e6)).toBeCloseTo(1e6);
    expect(minDownPayment(1e7)).toBeCloseTo(2.5e6);
  });
});

describe("buying set against staying put", () => {
  it("says what another home costs an owner who pays no rent", () => {
    expect(buyVersusStaying({ fireNumber: 1e7, fireAge: 53 }, { fireNumber: 1.2e7, fireAge: 55 })).toBe(
      "Buying another home needs ₹20.00 L more than staying as you are; FIRE comes 2 years later.",
    );
  });

  it("keeps six months' spending aside and leaves unvested shares out of what can be spent", () => {
    const h = household();
    const before = ownOrRent(h, DEFAULT_ASSUMPTIONS, input, CLOCK);
    h.investments.push({ id: "e", type: "ESOP", name: "x", value: 1_000_000, vestedPercent: 25 } as never);
    const after = ownOrRent(h, DEFAULT_ASSUMPTIONS, input, CLOCK);
    expect(before.reserve).toBeGreaterThan(0);
    expect(after.spendable - before.spendable).toBeCloseTo(250_000, -2);
  });

  it("works buying out at the least a bank lends against when less is typed", () => {
    const low = run({ downPayment: 100_000 });
    const least = run({ downPayment: minDownPayment(input.price) });
    expect(low.downPayment).toBe(minDownPayment(input.price));
    expect(low.upfront).toBe(least.upfront);
    expect(low.buy).toEqual(least.buy);
  });

  it("never moves this card's ages onto the main screen's for the family's own rent", () => {
    loadSeed("iyers");
    const store = useHouseholdStore();
    store.hydrate();
    const h = store.data;
    const own = { ...input, monthlyRent: 32_000, price: 6_000_000, downPayment: 1_200_000 };
    const a = useAssumptionsStore().values;
    const r = ownOrRent(h, a, own, CLOCK);
    // A rent two rupees off is not "own rent": the same sums, with nothing hidden or moved.
    const other = ownOrRent(h, a, { ...own, monthlyRent: 32_002 }, CLOCK);
    expect(r.anchored).toBe(false);
    expect(r.buy?.fireAge).toBe(other.buy?.fireAge);
    expect(r.gapOnly).toBe(r.rent.fireAge !== r.mainAge);
    expect(ownOrRent(h, a, { ...own, rentRise: 0.1 }, CLOCK).gapOnly).toBe(false);
  });
});
