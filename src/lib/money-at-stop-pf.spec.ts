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
