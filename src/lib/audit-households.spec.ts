/**
 * Twenty made-up households from the FIRE number audit of 31 December 2026: 15 who came through the
 * quick calculator and 5 who filled in the planner. Each fault the audit found has a rule here so it
 * cannot come back, and the headline of every household is recorded: a change that moves one must
 * update the record on purpose (`npx vitest run -u audit-households`).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { applyQuickAnswers } from "@/lib/quick-number";
import { derive } from "@/lib/derive";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";
import { monthlyEpfContributionFor } from "@/lib/salary-cash";
import { feasibilityNoteCopy } from "@/lib/fire-milestone-copy";
import { emptyHousehold } from "@/stores/household";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { quickAnswersSchema } from "@/types/quick-number";
import type { Household } from "@/types/household";
import QUICK from "@/lib/__fixtures__/audit-households.json";
import { pinClock } from "@/test-clock";

const TODAY = "2026-12-31";
const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: TODAY };
const L = 100_000;

function plannerHouseholds(): Record<string, Household> {
  const mem = (id: string, age: number, extra: any = {}) => ({ id, name: id, dateOfBirth: `${2026 - age}-01-01`, role: "ADULT", city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Single", targetRetirementAge: 55, ...extra });
  const inv = (id: string, type: string, value: number, m: number, owner = "a") => ({ id, type, label: id, value, monthlyContribution: m, ownerId: owner });
  const sal = (ctc: number, has = true) => ({ annualCTC: ctc, hikePercent: 0, hasEpf: has });
  const epf = (ctc: number, owner = "a") => inv("epf-" + owner, "EPF_VPF", 0, monthlyEpfContributionFor({ annualCTC: ctc } as any), owner);
  const mk = (patch: any) => { const h = emptyHousehold(); Object.assign(h, { profileComplete: true, wizardCompleted: true }, patch); h.expenses = { ...emptyHousehold().expenses, ...patch.expenses }; return h; };
  const planner: Record<string, any> = {
    "P16 business40": mk({ members: [mem("a", 40)], businesses: [{ id: "b", name: "Shop", ownerId: "a", annualProfit: 2400000, frequency: "A", sharePercent: 100, isOperated: true }], investments: [inv("mf", "MutualFunds", 5000000, 40000)], expenses: { avgMonthly: 70000 } }),
    "P17 parents33": mk({ members: [mem("a", 33)], investments: [inv("mf", "MutualFunds", 1500000, 30000), { ...epf(1800000), value: 500000 }], expenses: { avgMonthly: 45000, recurring: [{ id: "p", label: "Support for parents", amount: 25000, frequency: "M", source: "manual", kind: "parents" }] } }),
    "P18 dual36": mk({ members: [mem("a", 36, { salary: sal(2000000) }), mem("b", 34, { salary: sal(1200000), marital: "Married" })], investments: [inv("mf", "MutualFunds", 3000000, 50000), { ...epf(2000000, "a"), value: 1000000 }, { ...epf(1200000, "b"), value: 600000 }], expenses: { avgMonthly: 100000 } }),
    "P19 fdOnly45": mk({ members: [mem("a", 45, { salary: sal(1500000, false) })], investments: [inv("fd", "FD", 10000000, 30000)], expenses: { avgMonthly: 60000 } }),
    "P20 mix42": mk({ members: [mem("a", 42, { salary: sal(3600000) })], investments: [inv("mf", "MutualFunds", 4000000, 60000), { ...epf(3600000), value: 2500000 }, inv("ppf", "PPF", 1500000, 12500), inv("gold", "Gold", 800000, 0)], otherIncome: [{ id: "r", type: "Rental", label: "Rent", amount: 20000, frequency: "M", ownerId: "a", isTaxExempt: false }], expenses: { avgMonthly: 100000, plannedFuture: [{ id: "g", label: "College", todayAmount: 3000000, targetYear: 2034, isMultiYear: false, kind: "education" }] } }),
  };
  planner["P17 parents33"].members[0].salary = sal(1800000);
  return planner;
}

const run = (h: Household) => derive(h, DEFAULT_ASSUMPTIONS, LENS, { currentYear: 2026 });
const headline = (h: Household) => {
  const k = run(h);
  return [k.householdFireAge, Math.round(k.yearsToRegular * 12), Math.round(k.fireNumber / 1000)];
};
const quick = () =>
  QUICK.map(({ id, ...answers }) => {
    const parsed = quickAnswersSchema.parse(answers);
    return { id, answers: parsed, ...applyQuickAnswers(emptyHousehold(), parsed, { now: new Date(TODAY) }) };
  });

describe("audit households", () => {
  beforeAll(() => {
    vi.useFakeTimers({ now: new Date(`${TODAY}T06:00:00Z`) });
  });
  afterAll(() => {
    pinClock();
  });

  it("records every household's FIRE age, months to it and FIRE number (thousands)", () => {
    const table: Record<string, (number | null)[]> = {};
    for (const q of quick()) table[q.id] = headline(q.household);
    for (const [id, h] of Object.entries(plannerHouseholds())) table[id] = headline(h);
    expect(Object.keys(table)).toHaveLength(20);
    expect(table).toMatchSnapshot();
  });

  it("quick calculator: PF is taken off pay once, so the typed take-home comes out", () => {
    let checked = 0;
    for (const q of quick()) {
      const pf = q.household.investments.find((i) => i.type === "EPF_VPF")?.monthlyContribution ?? 0;
      // Only where the answers leave something over: over-committed answers cannot all be true.
      if (!(q.answers.income! > 0) || q.unaccountedMonthly < 0 || !((q.answers.sip ?? 0) >= pf)) continue;
      expect(Math.abs(run(q.household).monthlyTakeHome - q.answers.income!), q.id).toBeLessThan(2_000);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(14);
  });

  it("quick calculator: bank deposits are booked as deposits", () => {
    const q = quick().find((x) => x.id.startsWith("Q05"))!;
    expect(q.household.investments.some((i) => i.type === "FD" && i.value > 0)).toBe(true);
    expect(q.household.investments.some((i) => i.type === "PPF")).toBe(false);
  });

  it("'left to live on' adds back the PF inside the monthly amount", () => {
    let notes = 0;
    for (const q of quick()) {
      const r = requiredMonthlyContributionFor({
        snapshot: q.household,
        assumptions: DEFAULT_ASSUMPTIONS,
        lens: LENS,
        // Two years before the date at today's pace: more than they invest now, yet within reach.
        targetAge: Math.min(100, (run(q.household).householdFireAge ?? 100) - 2),
        currentYear: 2026,
      });
      const takeHome = run(q.household).monthlyTakeHome;
      const note = feasibilityNoteCopy({
        requiredMonthlyReal: r.requiredMonthlyReal,
        feasibleMonthlyCeilingReal: r.feasibleMonthlyCeilingReal,
        monthlyTakeHome: takeHome,
        monthlyPfSaved: r.monthlyPfSavedReal,
        mustInvestMore: r.requiredMonthlyReal > r.currentMonthlyReal,
        formatCurrency: (n) => `[${Math.round(n)}]`,
      });
      const left = note?.match(/leave \[(\d+)\]/)?.[1];
      if (!left) continue;
      const hasPf = q.household.investments.some((i) => i.type === "EPF_VPF");
      expect(r.monthlyPfSavedReal > 0, q.id).toBe(hasPf);
      expect(Number(left), q.id).toBe(Math.round(takeHome - Math.max(0, r.requiredMonthlyReal - r.monthlyPfSavedReal)));
      notes += 1;
    }
    expect(notes).toBeGreaterThan(0);
  });

  it("a family that already pays more than the chart for health cover is planned at what it pays", () => {
    const h = plannerHouseholds()["P20 mix42"]!;
    const paying: Household = {
      ...h,
      insurance: [
        { id: "h", type: "Health", provider: "Made up", insuredPersonId: "a", sumAssured: 1_000_000, annualPremium: 200_000 },
      ],
    };
    expect(run(paying).healthPremiumReserve).toBeGreaterThan(run(h).healthPremiumReserve);
  });

  // Business income taxed in what gets saved has its own spec: derive.business-income-tax.spec.ts.
});
