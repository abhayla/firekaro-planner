import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { howLongMoneyLasts, type MoneyLastsInput, type MoneyPot } from "@/lib/money-lasts";

const LAKH = 100_000;

const taxProfile: MoneyLastsInput["taxProfile"] = {
  ownerShares: [1],
  pensionAnnual: 0,
  otherTaxableAnnual: 0,
  depositReturn: 0.07,
  fy: "2026-27",
};

const open = (valueAtStop: number, opensYear = 0, sharesShare = 0, taxAs: MoneyPot["taxAs"] = "equity"): MoneyPot => ({
  opensYear,
  valueAtStop,
  sharesShare,
  taxAs,
});

/** Stops now at 50, plans to 60, no growth: the sums can be done by hand. */
const input = (over: Partial<MoneyLastsInput> = {}): MoneyLastsInput => ({
  anchorAge: 50,
  stopYear: 0,
  endYear: 10,
  pots: [open(30 * LAKH)],
  spendAt: () => 3 * LAKH,
  goals: [],
  heldBack: 0,
  heldBackMaxShare: 1 / 6,
  taxProfile,
  realReturn: () => 0,
  ...over,
});


describe("howLongMoneyLasts", () => {
  it("lasts when the money is exactly enough for the plan", () => {
    expect(howLongMoneyLasts(input()).steadyRunsOutAge).toBeNull();
  });

  it("names the first year the money falls short", () => {
    expect(howLongMoneyLasts(input({ endYear: 15 })).steadyRunsOutAge).toBe(60);
  });

  it("counts a shortfall in open money even though locked money opens later", () => {
    const result = howLongMoneyLasts(input({ pots: [open(20 * LAKH), open(40 * LAKH, 8)], spendAt: () => 4 * LAKH }));
    expect(result.steadyRunsOutAge).toBe(55);
  });

  it("takes a goal out in its year", () => {
    expect(howLongMoneyLasts(input({ goals: [{ year: 4, amount: 5 * LAKH }] })).steadyRunsOutAge).toBe(58);
  });

  it("never spends the money held back for a medical shock", () => {
    expect(howLongMoneyLasts(input({ heldBack: 6 * LAKH })).steadyRunsOutAge).toBe(58);
  });

  it("starts counting at the stop year and gives the age then", () => {
    const result = howLongMoneyLasts(input({ stopYear: 5, endYear: 20 }));
    expect(result.steadyRunsOutAge).toBe(65);
  });

  it("is earlier after a fall in shares, and unchanged for money in no shares", () => {
    const shares = howLongMoneyLasts(input({ pots: [open(30 * LAKH, 0, 1)] }));
    expect(shares.steadyRunsOutAge).toBeNull();
    expect(shares.badStartRunsOutAge).toBe(57);
    expect(howLongMoneyLasts(input()).badStartRunsOutAge).toBeNull();
  });

  it("takes the tax on the sale as well as the spending", () => {
    const rich = input({ pots: [open(300 * LAKH)], spendAt: () => 30 * LAKH });
    expect(howLongMoneyLasts(rich).steadyRunsOutAge).toBeLessThan(60);
  });

  it("lets a pension pay part of the spending", () => {
    const result = howLongMoneyLasts(input({ endYear: 15, taxProfile: { ...taxProfile, pensionAnnual: LAKH } }));
    expect(result.steadyRunsOutAge).toBeNull();
  });

  it("says when there is nothing to work out", () => {
    expect(howLongMoneyLasts(input({ stopYear: 10 })).status).toBe("past-plan");
    expect(howLongMoneyLasts(input({ spendAt: () => 0 })).status).toBe("no-spending");
    expect(howLongMoneyLasts(input({ spendAt: () => Number.NaN })).status).toBe("cannot-say");
  });

  it("treats money that is not a number as no money", () => {
    expect(howLongMoneyLasts(input({ pots: [open(Number.NaN)] })).steadyRunsOutAge).toBe(50);
  });

  it("gives no answer when a later figure is not a number", () => {
    const late = (year: number) => (year < 5 ? 3 * LAKH : Number.NaN);
    expect(howLongMoneyLasts(input({ spendAt: late })).status).toBe("cannot-say");
    expect(howLongMoneyLasts(input({ heldBack: Number.POSITIVE_INFINITY })).status).toBe("cannot-say");
    expect(howLongMoneyLasts(input({ heldBackMaxShare: Number.NaN })).status).toBe("cannot-say");
    expect(howLongMoneyLasts(input({ goals: [{ year: 2, amount: Number.NaN }] })).status).toBe("cannot-say");
  });

  it("pays a goal that is already due in the stop year", () => {
    expect(howLongMoneyLasts(input({ goals: [{ year: -1, amount: 5 * LAKH }] })).steadyRunsOutAge).toBe(58);
  });

  it("sets aside no more than its share of the money", () => {
    expect(howLongMoneyLasts(input({ heldBack: 500 * LAKH, spendAt: () => 6 * LAKH })).steadyRunsOutAge).toBe(54);
  });

  it("gives the same answer whichever way round the money is listed", () => {
    const shares = open(30 * LAKH, 0, 1);
    const deposits = open(30 * LAKH, 0, 0, "deposits");
    const over = { endYear: 20, spendAt: () => 4 * LAKH, heldBack: 5 * LAKH };
    expect(howLongMoneyLasts(input({ ...over, pots: [shares, deposits] }))).toEqual(
      howLongMoneyLasts(input({ ...over, pots: [deposits, shares] })),
    );
  });

  it("taxes the interest on money set aside", () => {
    const rich = { endYear: 40, spendAt: () => 30 * LAKH, pots: [open(600 * LAKH, 0, 0, "deposits")] };
    const free = howLongMoneyLasts(input(rich)).steadyRunsOutAge!;
    const held = howLongMoneyLasts(input({ ...rich, heldBack: 100 * LAKH })).steadyRunsOutAge!;
    // Holding 1 crore back costs more than the 1 crore alone: its interest is still taxed.
    const without = howLongMoneyLasts(input({ ...rich, pots: [open(500 * LAKH, 0, 0, "deposits")] })).steadyRunsOutAge!;
    expect(held).toBeLessThanOrEqual(without);
    expect(held).toBeLessThan(free);
  });

  it("taxes the interest of money that was locked once it is what is left", () => {
    const nps: MoneyPot = { ...open(300 * LAKH, 10, 0, "deposits"), untaxedWhileLocked: true };
    const household = { endYear: 45, spendAt: () => 18 * LAKH, pots: [open(300 * LAKH), nps] };
    const taxed = howLongMoneyLasts(input(household)).steadyRunsOutAge!;
    const exempt = howLongMoneyLasts(input({ ...household, taxProfile: { ...taxProfile, depositReturn: 0 } })).steadyRunsOutAge;
    expect(taxed).toBeLessThan(exempt ?? Number.POSITIVE_INFINITY);
  });

  it("never gains from spending more or having less, and a bad start never helps", () => {
    const money = fc.integer({ min: 0, max: 2000 }).map((n) => n * LAKH);
    const spend = fc.integer({ min: 1, max: 60 }).map((n) => n * LAKH);
    const bucket = fc.constantFrom<MoneyPot["taxAs"]>("equity", "deposits", "otherGains", "crypto", "taxFree");
    const until = (age: number | null) => age ?? Number.POSITIVE_INFINITY;
    fc.assert(
      fc.property(
        fc.record({
          a: money, b: money, s: spend, t: spend, locked: money, goal: money, held: money, taxAs: bucket, lockedAs: bucket,
          shares: fc.double({ min: 0, max: 1, noNaN: true }),
          r: fc.double({ min: -0.03, max: 0.06, noNaN: true }),
        }),
        (h) => {
          const run = (value: number, spending: number) =>
            howLongMoneyLasts(
              input({
                endYear: 40,
                pots: [open(value, 0, h.shares, h.taxAs), open(h.locked, 10, 0, h.lockedAs)],
                spendAt: () => spending,
                goals: [{ year: 6, amount: h.goal / 10 }],
                heldBack: h.held / 10,
                realReturn: () => h.r,
              }),
            );
          const [less, more] = [Math.min(h.a, h.b), Math.max(h.a, h.b)];
          const [low, high] = [Math.min(h.s, h.t), Math.max(h.s, h.t)];
          const base = run(more, low);
          expect(until(run(less, low).steadyRunsOutAge)).toBeLessThanOrEqual(until(base.steadyRunsOutAge));
          expect(until(run(more, high).steadyRunsOutAge)).toBeLessThanOrEqual(until(base.steadyRunsOutAge));
          expect(until(base.badStartRunsOutAge)).toBeLessThanOrEqual(until(base.steadyRunsOutAge));
        },
      ),
      { numRuns: 500 },
    );
  });

  it("starts the pension and the fall when work stops, not when the run starts", () => {
    const shares = [open(100 * LAKH, 0, 1)];
    const later = input({ endYear: 30, pots: shares, workStopsYear: 10, spendAt: (y) => (y < 10 ? 0 : 4 * LAKH) });
    const fallNow = input({ endYear: 30, pots: shares, spendAt: (y) => (y < 10 ? 0 : 4 * LAKH) });
    expect(howLongMoneyLasts(later).badStartRunsOutAge).toBeLessThanOrEqual(howLongMoneyLasts(fallNow).badStartRunsOutAge ?? 999);
    const pension = { ...taxProfile, pensionAnnual: 3 * LAKH };
    const bills = input({ workStopsYear: 10, pots: [open(12 * LAKH)], taxProfile: pension });
    expect(howLongMoneyLasts(bills).steadyRunsOutAge).toBe(54);
  });

  it("pays the tax on interest from what is left of the pay while still working", () => {
    const pf = open(2000 * LAKH, 20, 0, "deposits");
    const working = input({ endYear: 12, workStopsYear: 8, pots: [open(LAKH / 2), pf], spendAt: (y) => (y < 8 ? 0 : LAKH / 10) });
    expect(howLongMoneyLasts(working).steadyRunsOutAge).toBe(50);
    expect(howLongMoneyLasts({ ...working, savedAt: () => 100 * LAKH }).steadyRunsOutAge ?? 99).toBeGreaterThan(55);
  });

  it("adds what is saved before work stops to the money that can be spent", () => {
    const base = input({ endYear: 15, workStopsYear: 5 });
    expect(howLongMoneyLasts(base).steadyRunsOutAge).toBe(60);
    expect(howLongMoneyLasts({ ...base, savedAt: () => 3 * LAKH }).steadyRunsOutAge).toBeNull();
  });

  it("does not call a few hundred rupees short, while still working, running out", () => {
    const working = input({ pots: [open(0)], workStopsYear: 5, spendAt: (y) => (y < 5 ? 1_000 : 0) });
    expect(howLongMoneyLasts(working).steadyRunsOutAge).toBeNull();
    expect(howLongMoneyLasts({ ...working, spendAt: (y) => (y < 5 ? 60_000 : 0) }).steadyRunsOutAge).toBe(50);
  });
});
