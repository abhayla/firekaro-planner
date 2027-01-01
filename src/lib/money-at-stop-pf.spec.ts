import { describe, it, expect, beforeEach } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { applyQuickAnswers } from "@/lib/quick-number";
import { moneyAtStop } from "@/lib/money-at-stop";
import { howLongMoneyLasts } from "@/lib/money-lasts";
import { emptyHousehold } from "@/stores/household";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { emptyQuickAnswers } from "@/types/quick-number";

const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2027-01-01" };

describe("PF in how long the money lasts", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("is taken off pay once, so spending all the take-home is not a shortfall", () => {
    const { household } = applyQuickAnswers(
      JSON.parse(JSON.stringify(emptyHousehold())),
      { ...emptyQuickAnswers(), age: 35, income: 100_000, spend: 100_000, sip: 15_000 },
      { assumptions: DEFAULT_ASSUMPTIONS, now: new Date("2027-01-01") },
    );
    const money = moneyAtStop({ snapshot: household, assumptions: DEFAULT_ASSUMPTIONS, lens, stopAge: 50, currentYear: 2027 });
    expect(money.gapNow).toBeLessThan(6_000);
    const lasts = howLongMoneyLasts(money);
    expect(lasts.steadyRunsOutAge ?? 200).toBeGreaterThan(35);
  });

  it("still leaves the PF itself out of what can pay bills", () => {
    const { household } = applyQuickAnswers(
      JSON.parse(JSON.stringify(emptyHousehold())),
      { ...emptyQuickAnswers(), age: 35, income: 100_000, spend: 100_000, sip: 15_000 },
      { assumptions: DEFAULT_ASSUMPTIONS, now: new Date("2027-01-01") },
    );
    household.expenses.avgMonthly += 2_000;
    const money = moneyAtStop({ snapshot: household, assumptions: DEFAULT_ASSUMPTIONS, lens, stopAge: 50, currentYear: 2027 });
    expect(money.gapNow).toBeGreaterThan(20_000);
    expect(money.gapNow).toBeLessThan(30_000);
  });
});

describe("PF after leaving work (EPF Scheme 2026)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  const pfPots = (stopAge: number) => {
    const { household } = applyQuickAnswers(
      JSON.parse(JSON.stringify(emptyHousehold())),
      { ...emptyQuickAnswers(), age: 35, income: 100_000, spend: 60_000, sip: 10_000 },
      { assumptions: DEFAULT_ASSUMPTIONS, now: new Date("2027-01-01") },
    );
    household.investments = household.investments.filter((i) => i.type === "EPF_VPF");
    const money = moneyAtStop({ snapshot: household, assumptions: DEFAULT_ASSUMPTIONS, lens, stopAge, currentYear: 2027 });
    // EPF is paid out tax-free, then earns like a deposit; the first row is the PF balance itself.
    return money.pots;
  };

  it("opens three quarters at the stop and the rest a year later, not at 60", () => {
    const pots = pfPots(45);
    const held = pots.filter((p) => p.opensYear === 11);
    expect(held).toHaveLength(1);
    expect(held[0]!.valueAtStop / pots[0]!.valueAtStop).toBeCloseTo(1 / 3, 5);
    expect(pots.every((p) => p.opensYear <= 11)).toBe(true);
  });

  it("opens all of it at a stop of 55 or later", () => {
    expect(pfPots(55).every((p) => p.opensYear === 20)).toBe(true);
  });
});
