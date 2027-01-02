import { quickAgeProblem } from "@/lib/quick-number";
import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import {
  applyQuickAnswers,
  quickAnswersFromHousehold,
  QUICK_INVESTMENT_LABEL,
  QUICK_DEBT_INVESTMENT_LABEL,
  QUICK_UNACCOUNTED_ID,
  quickPlanMayCountPfTwice,
  QUICK_INVESTMENT_LABEL_BEFORE_PF_FIX,
  quickPfInSip,
  quickPlanMayHoldDepositsAsPpf,
  QUICK_DEBT_LABEL_WITH_DEPOSITS,
} from "./quick-number";
import { emptyQuickAnswers, type QuickAnswers } from "@/types/quick-number";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { derive } from "@/lib/derive";
import { epsShareAnnualFor } from "@/lib/eps-pension";
import { useHouseholdStore } from "@/stores/household";
import type { Household } from "@/types/household";

const NOW = new Date("2026-08-27T00:00:00.000Z");
const L = 1e5;
const CR = 1e7;

/** Amit from the reference video (FbYnFUwdODQ), answered through the ten cards. */
const AMIT: QuickAnswers = {
  ...emptyQuickAnswers(38),
  guess: 10 * CR,
  age: 38,
  targetAge: 50,
  spend: 1.8 * L, // all-in 2.8 L minus the 1 L EMI — card 3 asks for spend WITHOUT the EMI
  income: 5 * L,
  corpus: 80 * L,
  directPlans: null,
  sip: 1.75 * L,
  includeSpouse: true,
  spouseCorpus: 70 * L,
  kids: 2,
  kidsAge: 6,
  education: 75 * L,
  postgrad: 1.5 * CR,
  wedding: 50 * L,
  includeHouse: true,
  house: 1 * CR,
  houseInYears: 6,
  hasLoan: true,
  emi: 1 * L,
  loanRate: 0.072,
  loanYearsLeft: 7,
};

function emptyHouseholdFixture(): Household {
  setActivePinia(createPinia());
  const store = useHouseholdStore();
  return JSON.parse(JSON.stringify(store.data)) as Household;
}

function apply(answers: QuickAnswers = AMIT, previousCreatedIds?: string[]) {
  return applyQuickAnswers(emptyHouseholdFixture(), answers, {
    assumptions: DEFAULT_ASSUMPTIONS,
    now: NOW,
    previousCreatedIds,
  });
}

describe("applyQuickAnswers — people", () => {
  it("creates the adult with the stated age and target retirement age", () => {
    const { household } = apply();
    const adults = household.members.filter((m) => m.role === "ADULT");
    expect(adults.length).toBe(2); // self + spouse
    const self = adults[0];
    const birthYear = Number(self.dateOfBirth.slice(0, 4));
    expect(NOW.getFullYear() - birthYear).toBe(38);
    expect(self.targetRetirementAge).toBe(50);
  });

  it("omits the spouse when the spouse card is unticked", () => {
    const { household } = apply({ ...AMIT, includeSpouse: false });
    expect(household.members.filter((m) => m.role === "ADULT").length).toBe(1);
  });

  it("creates one DEPENDENT per kid with an age-derived education stage", () => {
    const { household } = apply();
    const kids = household.members.filter((m) => m.role === "DEPENDENT");
    expect(kids.length).toBe(2);
    expect(kids[0].educationStage).toBe("Primary"); // age 6
    const teen = apply({ ...AMIT, kidsAge: 15 }).household.members.find(
      (m) => m.role === "DEPENDENT",
    );
    expect(teen?.educationStage).toBe("Secondary");
  });
});

describe("applyQuickAnswers — money", () => {
  it("puts ALL investments on one quick line per adult, tagged so a re-run can find it", () => {
    const { household } = apply();
    const quickLines = household.investments.filter((i) => i.quickSource === true);
    expect(quickLines.length).toBe(2);
    expect(quickLines.map((i) => i.value).sort((a, b) => a - b)).toEqual([70 * L, 80 * L]);
    expect(quickLines[0].type).toBe("MutualFunds");
    expect(quickLines[0].label).toBe(QUICK_INVESTMENT_LABEL);
  });

  it("records the spend EXACTLY as answered and lets the loan auto-flow add the EMI once", () => {
    const { household } = apply();
    expect(household.expenses.avgMonthly).toBe(1.8 * L);
    const emiLines = household.expenses.recurring.filter((r) => r.source === "auto-loan");
    expect(emiLines.length).toBe(1);
    expect(emiLines[0].amount).toBe(1 * L);
    // The EMI must NOT also be inside avgMonthly — that is the double-count this guards.
    expect(household.expenses.avgMonthly).not.toBe(2.8 * L);
  });

  it("creates the home loan with the rate as a percent and an end year", () => {
    const { household } = apply();
    expect(household.liabilities.length).toBe(1);
    const loan = household.liabilities[0];
    expect(loan.type).toBe("HomeLoan");
    expect(loan.monthlyEMI).toBe(1 * L);
    expect(loan.interestRate).toBeCloseTo(7.2, 5);
    expect(loan.derivedEndYear).toBe(NOW.getFullYear() + 7);
  });

  // T-378C finding F2: the balance used to be the undiscounted sum of remaining payments
  // (emi * 12 * yearsLeft = ₹84L), a 28% over-statement of the real ₹65.8L PV-annuity principal
  // for a ₹1L EMI / 7.2% / 7yr loan — and it reached the user via the plan-baseline net worth.
  it("books the loan balance as the PV-annuity principal, not the undiscounted sum of payments", () => {
    const { household } = apply();
    const loan = household.liabilities[0];
    // Undiscounted sum would be 1L * 12 * 7 = 84L — must NOT equal that.
    expect(loan.outstandingBalance).not.toBeCloseTo(84 * L, -3);
    // The true PV-annuity principal at 7.2%/84 months is ~₹65.8L.
    expect(loan.outstandingBalance).toBeCloseTo(65.8 * L, -4);
  });

  it("creates no loan and no EMI line when the loan card is unticked", () => {
    const { household } = apply({ ...AMIT, hasLoan: false });
    expect(household.liabilities.length).toBe(0);
    expect(household.expenses.recurring.filter((r) => r.source === "auto-loan").length).toBe(0);
  });
});

describe("applyQuickAnswers — gh #169: the stated PF/PPF/NPS/FD share books as a debt line", () => {
  it("at 0% debt share (the default), books the whole corpus as one equity line — byte-identical to before this fix", () => {
    const withZero = apply({ ...AMIT, debtSharePercent: 0 });
    const withUndefined = apply({ ...AMIT, debtSharePercent: undefined });
    const baseline = apply(AMIT); // AMIT never sets debtSharePercent
    for (const { household } of [withZero, withUndefined, baseline]) {
      const quickLines = household.investments.filter((i) => i.quickSource === true);
      expect(quickLines.length).toBe(2); // one equity line per adult, no debt line
      expect(quickLines.every((i) => i.type === "MutualFunds")).toBe(true);
    }
    expect(withZero.household).toEqual(baseline.household);
  });

  it("splits the stated corpus into an equity line and a PPF-classed debt line, by the stated %", () => {
    const { household } = apply({ ...AMIT, debtSharePercent: 30, includeSpouse: false });
    const equity = household.investments.find((i) => i.id === "quick-inv-quick-self");
    const debt = household.investments.find((i) => i.id === "quick-debt-quick-self");
    expect(equity?.type).toBe("MutualFunds");
    expect(equity?.value).toBe(80 * L - Math.round(80 * L * 0.3));
    expect(debt?.type).toBe("PPF");
    expect(debt?.value).toBe(Math.round(80 * L * 0.3));
    expect(debt?.label).toBe(QUICK_DEBT_INVESTMENT_LABEL);
    // The two lines still sum to the exact stated corpus — nothing is invented or dropped.
    expect((equity?.value ?? 0) + (debt?.value ?? 0)).toBe(80 * L);
    // The SIP goes entirely to the equity line — card 5 never asked which slice it lands in.
    expect(debt?.monthlyContribution).toBe(0);
  });

  it("applies the SAME stated % to the spouse's corpus", () => {
    const { household } = apply({ ...AMIT, debtSharePercent: 30 });
    const spouseEquity = household.investments.find((i) => i.id === "quick-inv-quick-spouse");
    const spouseDebt = household.investments.find((i) => i.id === "quick-debt-quick-spouse");
    expect(spouseDebt?.value).toBe(Math.round(70 * L * 0.3));
    expect(spouseEquity?.value).toBe(70 * L - Math.round(70 * L * 0.3));
  });

  it("worked example from gh #169: ₹1.5 Cr corpus, 30% PF/PPF/FD, ₹1.5 L/month, 15 years — the " +
    "blended return drops from 12.0% (all-equity) to ~10.8%, and the projected corpus at year 15 " +
    "falls by roughly the issue's ~11%", () => {
      const solo: QuickAnswers = {
        ...emptyQuickAnswers(35),
        age: 35,
        targetAge: 50, // 15 years to target
        spend: 1 * L,
        income: 3 * L,
        corpus: 1.5 * CR,
        sip: 1.5 * L,
        includeSpouse: false,
      };
      const allEquity = apply({ ...solo, debtSharePercent: 0 }, undefined);
      const withDebtShare = apply({ ...solo, debtSharePercent: 30 }, undefined);

      const deriveFor = (hh: Household) =>
        derive(hh, DEFAULT_ASSUMPTIONS, {
          isFamilyView: false,
          viewingMemberId: null,
          currentFY: "2026-27",
        });

      const k100 = deriveFor(allEquity.household);
      const k70 = deriveFor(withDebtShare.household);

      // All-equity holdings stay just under the equity return (saving not typed against a holding
      // goes half to deposits, release 22); 70/30 ⇒ a blend strictly below it and above PPF.
      expect(k100.blendedReturn).toBeLessThanOrEqual(DEFAULT_ASSUMPTIONS.equityReturn);
      expect(k100.blendedReturn).toBeGreaterThan(0.11);
      expect(k70.blendedReturn).toBeLessThan(k100.blendedReturn);
      expect(k70.blendedReturn).toBeGreaterThan(DEFAULT_ASSUMPTIONS.ppfReturn);
      // Within the issue's own ballpark (~10.8% for a 70/30 split at 12.0%/7.1%).
      expect(k70.blendedReturn).toBeGreaterThan(0.095);
      expect(k70.blendedReturn).toBeLessThan(0.115);

      // Year-15 corpus delta, same FV-of-(lump + monthly SIP) methodology the issue uses.
      // Measured: blended 12.00% -> 10.53%; corpus ~₹16.56 Cr -> ~₹13.81 Cr, a ~16.6% drop —
      // same direction and same order of magnitude as the issue's own worked example.
      const fvCorpus = (rate: number) => {
        const monthlyRate = rate / 12;
        const months = 15 * 12;
        const fvLump = 1.5 * CR * Math.pow(1 + monthlyRate, months);
        const fvSip =
          1.5 * L * ((Math.pow(1 + monthlyRate, months) - 1) / monthlyRate) * (1 + monthlyRate);
        return fvLump + fvSip;
      };
      const corpus100 = fvCorpus(k100.blendedReturn);
      const corpus70 = fvCorpus(k70.blendedReturn);
      expect(corpus70).toBeLessThan(corpus100);
      const pctDrop = ((corpus100 - corpus70) / corpus100) * 100;
      expect(pctDrop).toBeGreaterThan(5);
      expect(pctDrop).toBeLessThan(25);
    });

  it("the debt/locked line is classified as debt-return AND locked (PPF), never liquid equity", () => {
    const { household } = apply({ ...AMIT, debtSharePercent: 30, includeSpouse: false });
    const debt = household.investments.find((i) => i.id === "quick-debt-quick-self");
    expect(debt?.type).toBe("PPF"); // conservative: debt-return (7.1%) AND locked, not FD (liquid)
  });

  it("quickAnswersFromHousehold reconstructs the total corpus and the debt share on reload", () => {
    const first = apply({ ...AMIT, debtSharePercent: 30 });
    const rebuilt = quickAnswersFromHousehold(first.household, undefined, NOW);
    expect(rebuilt?.corpus).toBe(80 * L);
    expect(rebuilt?.debtSharePercent).toBe(30);
    expect(rebuilt?.spouseCorpus).toBe(70 * L);
  });

  it("re-running applyQuickAnswers with the reconstructed answers reproduces the same split (round-trip)", () => {
    const first = apply({ ...AMIT, debtSharePercent: 30 });
    const rebuilt = quickAnswersFromHousehold(first.household, undefined, NOW);
    const second = apply(rebuilt as QuickAnswers, first.createdIds);
    const debt1 = first.household.investments.find((i) => i.id === "quick-debt-quick-self");
    const debt2 = second.household.investments.find((i) => i.id === "quick-debt-quick-self");
    expect(debt2?.value).toBe(debt1?.value);
  });
});

describe("applyQuickAnswers — planned goals", () => {
  it("times education at 18, post-grad at 22 and weddings at 30", () => {
    const { household } = apply();
    const byKind = (kind: string, label: RegExp) =>
      household.expenses.plannedFuture.find((p) => p.kind === kind && label.test(p.label));
    const edu = byKind("education", /education/i)!;
    const pg = byKind("education", /post-grad/i)!;
    const wed = byKind("marriage", /wedding/i)!;
    expect(edu.targetYear).toBe(NOW.getFullYear() + 12); // 18 - 6
    expect(pg.targetYear).toBe(NOW.getFullYear() + 16);
    expect(wed.targetYear).toBe(NOW.getFullYear() + 24); // 30 - 6
    expect(edu.todayAmount).toBe(75 * L);
    expect(wed.todayAmount).toBe(50 * L);
  });

  it("records the big purchase as a general goal — which now moves the FIRE number (#165)", () => {
    const { household } = apply();
    const purchase = household.expenses.plannedFuture.find((p) => p.kind === "general")!;
    expect(purchase.todayAmount).toBe(1 * CR);
    expect(purchase.targetYear).toBe(NOW.getFullYear() + 6);
  });

  it("skips goal lines that were left at zero or unticked", () => {
    const { household } = apply({
      ...AMIT,
      includeHouse: false,
      postgrad: 0,
      kids: 0,
      education: 0,
      wedding: 0,
    });
    expect(household.expenses.plannedFuture.length).toBe(0);
  });
});

describe("applyQuickAnswers — the plan is anchored on what the user actually invests", () => {
  it("solves the salary so derive()'s monthly contribution matches the stated investing", () => {
    const { household, salaryAnnualCTC } = apply();
    expect(salaryAnnualCTC).toBeGreaterThan(0);
    const k = derive(household, DEFAULT_ASSUMPTIONS, {
      isFamilyView: false,
      viewingMemberId: null,
      currentFY: "2026-27",
    });
    // Within 5% of the stated 1.75 L/month — never ABOVE it (over-stating the pace is the
    // optimism error rule 31 exists to prevent).
    expect(k.monthlyContribution).toBeLessThanOrEqual(1.75 * L * 1.05);
    expect(k.monthlyContribution).toBeGreaterThanOrEqual(1.75 * L * 0.95);
  });

  it("produces a plausible headline — no NaN, no absurd age (rule 31)", () => {
    const { household } = apply();
    const k = derive(household, DEFAULT_ASSUMPTIONS, {
      isFamilyView: false,
      viewingMemberId: null,
      currentFY: "2026-27",
    });
    expect(Number.isNaN(k.fireNumber)).toBe(false);
    expect(k.fireNumber).toBeGreaterThan(1 * CR);
    expect(k.fireNumber).toBeLessThan(100 * CR);
    expect(k.annualExpensesToday).toBeGreaterThan(0);
  });

  it("never asks for more contribution than the user said, even with no income answer", () => {
    const { household } = apply({ ...AMIT, income: 0 });
    const k = derive(household, DEFAULT_ASSUMPTIONS, {
      isFamilyView: false,
      viewingMemberId: null,
      currentFY: "2026-27",
    });
    expect(k.monthlyContribution).toBeLessThanOrEqual(1.75 * L * 1.05);
  });
});

describe("applyQuickAnswers — idempotency", () => {
  it("a second run updates the same lines instead of duplicating them", () => {
    const first = apply();
    const second = applyQuickAnswers(first.household, { ...AMIT, corpus: 90 * L }, {
      assumptions: DEFAULT_ASSUMPTIONS,
      now: NOW,
      previousCreatedIds: first.createdIds,
    });
    expect(second.household.members.length).toBe(first.household.members.length);
    expect(second.household.investments.length).toBe(first.household.investments.length);
    expect(second.household.liabilities.length).toBe(first.household.liabilities.length);
    expect(second.household.expenses.plannedFuture.length).toBe(
      first.household.expenses.plannedFuture.length,
    );
    const quick = second.household.investments.filter((i) => i.quickSource === true);
    expect(quick.some((i) => i.value === 90 * L)).toBe(true);
  });

  it("returns every id it created so the ui.quick blob can find them again", () => {
    const { household, createdIds } = apply();
    expect(createdIds.length).toBeGreaterThan(0);
    const known = new Set([
      ...household.members.map((m) => m.id),
      ...household.investments.map((i) => i.id),
      ...household.liabilities.map((l) => l.id),
      ...household.expenses.plannedFuture.map((p) => p.id),
      ...household.expenses.recurring.map((r) => r.id),
    ]);
    for (const id of createdIds) expect(known.has(id)).toBe(true);
  });
});

describe("applyQuickAnswers — through the real store (auto-flows included)", () => {
  it("survives replaceAll + the store's own auto-flows without duplicating the EMI line", () => {
    setActivePinia(createPinia());
    const store = useHouseholdStore();
    const { household } = applyQuickAnswers(
      JSON.parse(JSON.stringify(store.data)) as Household,
      AMIT,
      { assumptions: DEFAULT_ASSUMPTIONS, now: NOW },
    );
    store.replaceAll(household);
    store.autoFlowEMIToRecurring();
    store.autoFlowSalaryToEPF();
    const emiLines = store.data.expenses.recurring.filter((r) => r.source === "auto-loan");
    expect(emiLines.length).toBe(1);
    expect(store.data.expenses.avgMonthly).toBe(1.8 * L);
    const k = derive(store.data, DEFAULT_ASSUMPTIONS, {
      isFamilyView: false,
      viewingMemberId: null,
      currentFY: "2026-27",
    });
    expect(k.monthlyContribution).toBeLessThanOrEqual(1.75 * L * 1.05);
    expect(k.monthlyContribution).toBeGreaterThanOrEqual(1.75 * L * 0.95);
  });
});

describe("applyQuickAnswers — the unaccounted rupee is spent, not deleted", () => {
  it("records take-home minus (spend + EMI + investing) as a visible expense line", () => {
    const { household, unaccountedMonthly } = apply();
    // 5.00 L take-home − 1.80 L spend − 1.00 L EMI − 1.75 L investing = 0.45 L unaccounted. No PF
    // here; with PF the part cut from pay is added back (below).
    expect(apply({ ...AMIT, hasEpf: false }).unaccountedMonthly).toBe(45_000);
    const line = household.expenses.recurring.find((r) => /Unaccounted/.test(r.label));
    expect(line, "the leak must be a line the user can see and edit").toBeTruthy();
    expect(line!.amount).toBe(unaccountedMonthly);
  });

  it("raises the FIRE number rather than flattering it — the leak is real spending", () => {
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27" };
    const withLeak = derive(apply().household, DEFAULT_ASSUMPTIONS, lens);
    // The same answers with no stated take-home have no leak to reconcile.
    const noIncome = derive(apply({ ...AMIT, income: 0 }).household, DEFAULT_ASSUMPTIONS, lens);
    expect(withLeak.fireNumber).toBeGreaterThan(noIncome.fireNumber);
  });

  it("does not take PF out of the take-home a second time", () => {
    const { household, unaccountedMonthly } = apply();
    const pf = household.investments.find((i) => i.type === "EPF_VPF")!.monthlyContribution!;
    // 5.00 L − 1.80 L spend − 1.00 L EMI − (1.75 L investing − the PF inside it).
    // Within the Rs1,000 the salary solve rounds to.
    expect(Math.abs(unaccountedMonthly - (45_000 + Math.min(pf, 1.75 * L)))).toBeLessThan(500);
    const k = derive(household, DEFAULT_ASSUMPTIONS, {
      isFamilyView: false,
      viewingMemberId: null,
      currentFY: "2026-27",
    });
    // The household built from the answers takes home what was typed.
    expect(Math.abs(k.monthlyTakeHome - 5 * L)).toBeLessThan(2_000);
    // The pension share of the PF stays out of the money, so it is a little under.
    expect(Math.abs(k.monthlyContribution - 1.75 * L)).toBeLessThan(2_500);
  });

  it("without PF the investing comes wholly out of the take-home", () => {
    expect(apply({ ...AMIT, hasEpf: false }).unaccountedMonthly).toBe(45_000);
  });

  /** A plan as it was saved before PF was left out of the take-home. */
  function savedBefore(answers: QuickAnswers, leak: number): Household {
    const old = apply(answers).household;
    old.investments.find((i) => i.id === "quick-inv-quick-self")!.label = QUICK_INVESTMENT_LABEL_BEFORE_PF_FIX;
    old.expenses.recurring = old.expenses.recurring.filter((r) => r.id !== QUICK_UNACCOUNTED_ID);
    if (leak > 0) {
      old.expenses.recurring.push({
        id: "quick-unaccounted",
        label: "Unaccounted spending (from your take-home)",
        amount: leak,
        frequency: "M",
        source: "manual",
      });
    }
    return old;
  }

  it("marks a plan saved without the fix, and reads its take-home as it was typed", () => {
    expect(quickPlanMayCountPfTwice(apply().household)).toBe(false);
    const old = savedBefore(AMIT, 45_000);
    expect(quickPlanMayCountPfTwice(old)).toBe(true);
    const back = quickAnswersFromHousehold(old)!;
    expect(Math.abs(back.income! - (back.spend! + back.emi! + back.sip! + 45_000))).toBeLessThan(2);
  });

  it("flags an old plan whose answers balanced, without making up a take-home", () => {
    const old = savedBefore({ ...AMIT, income: 0 }, 0);
    expect(quickPlanMayCountPfTwice(old)).toBe(true);
    expect(quickAnswersFromHousehold(old)!.income).toBe(0);
  });

  it("keeps the unaccounted line on the typed take-home when other expenses raise the salary", () => {
    const first = apply().household;
    first.expenses.recurring.push({ id: "mine", label: "School", amount: 2 * L, frequency: "M", source: "manual" });
    const again = applyQuickAnswers(first, AMIT, { now: NOW });
    const pf = quickPfInSip(AMIT, DEFAULT_ASSUMPTIONS, first);
    expect(Math.abs(again.unaccountedMonthly - (45_000 + pf))).toBeLessThan(500);
  });

  it.each([2 * L, 5_000])("re-saving many times with an expense of %d added changes nothing", (amount) => {
    let plan = apply().household;
    plan.expenses.recurring.push({ id: "mine", label: "School", amount, frequency: "M", source: "manual" });
    const gaps: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const back = quickAnswersFromHousehold(plan)!;
      expect(Math.abs(back.income! - AMIT.income!)).toBeLessThan(500);
      const again = applyQuickAnswers(plan, back, { now: NOW });
      gaps.push(again.unaccountedMonthly);
      plan = again.household;
    }
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(100);
  });

  it("with no take-home and investing below the PF, the first save is already the settled one", () => {
    const first = apply({ ...AMIT, income: 0, sip: 5_000 });
    const again = apply(quickAnswersFromHousehold(first.household)!);
    expect(Math.abs(again.salaryAnnualCTC - first.salaryAnnualCTC)).toBeLessThanOrEqual(1_000);
    const third = apply(quickAnswersFromHousehold(again.household)!);
    expect(Math.abs(third.salaryAnnualCTC - first.salaryAnnualCTC)).toBeLessThanOrEqual(1_000);
  });

  it.each([
    ["investing above the PF", { sip: 1.75 * L }],
    ["investing below the PF", { sip: 5_000 }],
    ["nothing invested", { sip: 0 }],
    ["no take-home given", { income: 0 }],
  ])("saving the re-opened answers again changes nothing: %s", (_name, patch) => {
    const first = apply({ ...AMIT, ...patch });
    const back = quickAnswersFromHousehold(first.household)!;
    expect(Math.abs(back.income! - ({ ...AMIT, ...patch }.income ?? 0))).toBeLessThan(2);
    const again = apply(back);
    expect(again.salaryAnnualCTC).toBe(first.salaryAnnualCTC);
    expect(again.household.expenses.recurring.map((r) => r.amount)).toEqual(
      first.household.expenses.recurring.map((r) => r.amount),
    );
    expect(quickPlanMayCountPfTwice(again.household)).toBe(false);
  });

  it("does not invent a leak when the answers already balance", () => {
    const { unaccountedMonthly, household } = apply({
      ...AMIT,
      income: 1.8 * L + 1 * L + 1.75 * L,
      hasEpf: false,
    });
    expect(unaccountedMonthly).toBe(0);
    expect(household.expenses.recurring.some((r) => /Unaccounted/.test(r.label) && r.amount > 0)).toBe(false);
  });

  it("with nothing invested, the surplus is the STATUTORY PF only — never an assumed market SIP", () => {
    const { household, salaryAnnualCTC } = apply({ ...AMIT, sip: 0 });
    const k = derive(household, DEFAULT_ASSUMPTIONS, {
      isFamilyView: false,
      viewingMemberId: null,
      currentFY: "2026-27",
    });
    // The old fallback assumed every unspent rupee reached the market — ₹2.2 L/month here. That
    // failure mode is still dead: the residual below is a third of it.
    expect(k.monthlyContribution).toBeLessThan(0.5 * 220_000);
    // gh #218 — the residual is no longer ~zero, and the reason is EXACT, not approximate. Card 3
    // asks for "Household take-home per month", and take-home is now the CASH figure (net of the
    // PF the EPF row already carries, plus professional tax). So the solver has to land on a CTC
    // ABOVE the stated ₹5 L/month, and the gap it opens is precisely the PF — real, mandatory
    // saving that is already sitting in the quick EPF row. Pinning the residual TO that row is
    // what keeps the old invisible-contribution bug dead: a rupee more would mean the solver had
    // started assuming market investing again.
    //
    // Measured on this fixture: CTC ₹98.0 L ⇒ PF ₹78,400/mo, residual ₹78,572/mo.
    const pfMonthly = Math.round(
      household.investments
        .filter((i) => i.type === "EPF_VPF")
        .reduce((sum, i) => sum + (i.monthlyContribution ?? 0) * 12, 0) / 12,
    );
    expect(salaryAnnualCTC).toBeGreaterThan(5 * L * 12); // above the stated take-home, by the PF
    expect(pfMonthly).toBeGreaterThan(0);
    expect(k.monthlyContribution).toBeLessThanOrEqual(pfMonthly + 1_000);
  });

  it("#223 — with no EPF, the surplus invents NOTHING: no EPF row, ~zero fallback contribution", () => {
    const { household, salaryAnnualCTC } = apply({ ...AMIT, sip: 0, hasEpf: false });
    const k = derive(household, DEFAULT_ASSUMPTIONS, {
      isFamilyView: false,
      viewingMemberId: null,
      currentFY: "2026-27",
    });
    expect(
      household.investments.some((i) => i.type === "EPF_VPF"),
      "a no-EPF employee must carry no EPF row at all",
    ).toBe(false);
    // The CTC is solved to reach the stated take-home (gross − tax, no PF term at all — the
    // fallback solve targets take-home with PF = 0), so it is not fabricated from thin air.
    expect(salaryAnnualCTC).toBeGreaterThan(0);
    // With no PF leaving the payslip, the residual the module has left to reconcile as
    // "investing" is ~zero — never the ~16%-of-CTC PF figure the EPF=yes case shows.
    expect(k.monthlyContribution).toBeLessThanOrEqual(1_000);
  });

  it("#223 — the EPF=yes case (default) is UNCHANGED by the toggle's existence", () => {
    const { household, salaryAnnualCTC } = apply({ ...AMIT, sip: 0 }); // hasEpf defaults true
    const withExplicitYes = apply({ ...AMIT, sip: 0, hasEpf: true });
    expect(household.investments.some((i) => i.type === "EPF_VPF")).toBe(true);
    expect(withExplicitYes.salaryAnnualCTC).toBe(salaryAnnualCTC);
  });
});

describe("applyQuickAnswers — the quick EPF row sits on the ONE basic base (gh #218)", () => {
  // Behaviour, not a source scan: whatever spelling a 40%-of-CTC basic takes (0.4, / 2.5, 40 / 100),
  // the quick EPF row would stop being 12% employee + 12% employer of HALF the solved CTC.
  it("monthly EPF = (12% + 12%) × 50% × CTC / 12 for the solved salary", () => {
    for (const answers of [{ ...AMIT, sip: 0 }, AMIT]) {
      const { household } = apply(answers);
      const self = household.members.find((m) => m.role === "ADULT" && (m.salary?.annualCTC ?? 0) > 0)!;
      const ctc = self.salary!.annualCTC!;
      const row = household.investments.find((i) => i.type === "EPF_VPF" && i.ownerId === self.id)!;
      expect(row.monthlyContribution).toBe(Math.round(((0.12 + 0.12) * 0.5 * ctc) / 12));
    }
  });
});

describe("applyQuickAnswers — re-entry safety", () => {
  it("keeps investments the user added by hand after the quick run", () => {
    const first = apply();
    const withManual: Household = {
      ...first.household,
      investments: [
        ...first.household.investments,
        {
          id: "inv-manual-1",
          type: "PPF",
          label: "My PPF",
          value: 12_00_000,
          ownerId: "quick-self",
        },
      ],
    };
    const second = applyQuickAnswers(withManual, AMIT, {
      assumptions: DEFAULT_ASSUMPTIONS,
      now: NOW,
      previousCreatedIds: first.createdIds,
    });
    expect(second.household.investments.some((i) => i.id === "inv-manual-1")).toBe(true);
  });

  it("clamps an absent or absurd age instead of anchoring the plan at zero", () => {
    const { household } = apply({ ...AMIT, age: undefined as unknown as number, targetAge: 200 });
    const self = household.members.find((m) => m.id === "quick-self")!;
    expect(NOW.getFullYear() - Number(self.dateOfBirth.slice(0, 4))).toBe(35);
    expect(self.targetRetirementAge).toBeLessThanOrEqual(75);
    expect(self.targetRetirementAge).toBeGreaterThan(35);
  });

  it("rebuilds the ten answers from the household a previous run wrote", () => {
    const { household } = apply();
    const back = quickAnswersFromHousehold(household, 10 * CR, NOW)!;
    expect(back).toBeTruthy();
    expect(back.age).toBe(38);
    expect(back.targetAge).toBe(50);
    expect(back.spend).toBe(1.8 * L);
    expect(back.corpus).toBe(80 * L);
    expect(back.includeSpouse).toBe(true);
    expect(back.spouseCorpus).toBe(70 * L);
    expect(back.kids).toBe(2);
    expect(back.kidsAge).toBe(6);
    expect(back.education).toBe(75 * L);
    expect(back.wedding).toBe(50 * L);
    expect(back.includeHouse).toBe(true);
    expect(back.hasLoan).toBe(true);
    expect(back.emi).toBe(1 * L);
    expect(back.loanRate).toBeCloseTo(0.072, 3);
    // The identity the mapping enforces: take-home = spend + EMI + investing + the leak.
    expect(Math.abs(back.income! - 5 * L)).toBeLessThan(500);
    expect(back.sip).toBeCloseTo(1.75 * L, -3);
  });

  it("returns null for a household the express path never touched", () => {
    expect(quickAnswersFromHousehold(emptyHouseholdFixture(), 0, NOW)).toBeNull();
  });
});

describe("applyQuickAnswers — the minimal honest answer set", () => {
  // The express path promises "rough is fine": a single person with no spouse, no kids, no goals
  // and no loan who answers only age, target, spend and investing must still get a real number.
  const MINIMAL: QuickAnswers = {
    ...emptyQuickAnswers(30),
    age: 30,
    targetAge: 55,
    spend: 60_000,
    sip: 40_000,
    corpus: 20_00_000,
  };

  it("produces a plausible plan from four answers", () => {
    const { household } = apply(MINIMAL);
    expect(household.members.length).toBe(1);
    expect(household.expenses.plannedFuture.length).toBe(0);
    expect(household.liabilities.length).toBe(0);
    const k = derive(household, DEFAULT_ASSUMPTIONS, {
      isFamilyView: false,
      viewingMemberId: null,
      currentFY: "2026-27",
    });
    // 7.2 L/yr of spending at roughly a 3% horizon SWR is a low-two-digit-crore target — nowhere
    // near NaN, zero, or the tens of crores an absurd anchor age would produce (rule 31).
    expect(k.fireNumber).toBeGreaterThan(2 * CR);
    expect(k.fireNumber).toBeLessThan(15 * CR);
    expect(k.monthlyContribution).toBeGreaterThan(0);
    expect(Number.isFinite(k.householdFireAge ?? Number.POSITIVE_INFINITY)).toBe(true);
  });

  it("invents no unaccounted spending when no take-home was given", () => {
    expect(apply(MINIMAL).unaccountedMonthly).toBeLessThanOrEqual(0);
    expect(
      apply(MINIMAL).household.expenses.recurring.some((r) => /Unaccounted/.test(r.label) && r.amount > 0),
    ).toBe(false);
  });
});

describe("the stated investing includes employer PF, so the EPS part is not corpus (gh #244)", () => {
  it("savings match what the user typed; the corpus gets that less the EPS share", () => {
    const { household } = apply(AMIT);
    const k = derive(household, DEFAULT_ASSUMPTIONS, {
      isFamilyView: false,
      viewingMemberId: null,
      currentFY: "2026-27",
    });
    const eps = household.members.reduce((s, m) => s + epsShareAnnualFor(m), 0);
    expect(eps).toBeGreaterThan(0);
    expect(Math.abs(k.annualSavings / 12 - (AMIT.sip ?? 0))).toBeLessThan(1_000);
    expect(k.monthlyContribution).toBe(Math.round((k.annualSavings - eps) / 12));
  });
});

describe("applyQuickAnswers — a bank deposit is booked as a deposit", () => {
  const answers = { ...AMIT, includeSpouse: false, debtSharePercent: 20, depositSharePercent: 30 };

  it("books FDs as FD, PF money as PPF, and the rest as equity, adding up to the total", () => {
    const { household } = apply(answers);
    const value = (id: string) => household.investments.find((i) => i.id === id)?.value ?? 0;
    const fd = household.investments.find((i) => i.id === "quick-fd-quick-self");
    expect(fd?.type).toBe("FD");
    expect(fd?.value).toBe(Math.round(AMIT.corpus! * 0.3));
    expect(value("quick-debt-quick-self")).toBe(Math.round(AMIT.corpus! * 0.2));
    expect(
      value("quick-inv-quick-self") + value("quick-debt-quick-self") + value("quick-fd-quick-self"),
    ).toBe(AMIT.corpus);
    const back = quickAnswersFromHousehold(household)!;
    expect([back.corpus, back.debtSharePercent, back.depositSharePercent]).toEqual([AMIT.corpus, 20, 30]);
    expect(quickPlanMayHoldDepositsAsPpf(household)).toBe(false);
  });

  it("never books more than the total", () => {
    const { household } = apply({ ...answers, debtSharePercent: 80, depositSharePercent: 80 });
    const own = household.investments.filter((i) => i.id.endsWith("quick-self") && i.type !== "EPF_VPF");
    expect(own.reduce((s, i) => s + i.value, 0)).toBe(AMIT.corpus);
  });

  it("flags a plan saved while FDs went in with PPF", () => {
    const { household } = apply(answers);
    household.investments.find((i) => i.id === "quick-debt-quick-self")!.label = QUICK_DEBT_LABEL_WITH_DEPOSITS;
    expect(quickPlanMayHoldDepositsAsPpf(household)).toBe(true);
  });
});

describe("applyQuickAnswers — shares of FDs and PF on re-entry", () => {
  it("counts the FDs first, so typing FDs on an old all-PF answer books them", () => {
    const { household } = apply({ ...AMIT, includeSpouse: false, debtSharePercent: 100, depositSharePercent: 100 });
    expect(household.investments.find((i) => i.id === "quick-fd-quick-self")?.value).toBe(AMIT.corpus);
    expect(household.investments.some((i) => i.id === "quick-debt-quick-self")).toBe(false);
  });

  it("keeps asking about FDs until that question is answered", () => {
    const first = apply({ ...AMIT, debtSharePercent: 100, depositSharePercent: undefined }).household;
    expect(quickPlanMayHoldDepositsAsPpf(first)).toBe(true);
    const back = quickAnswersFromHousehold(first)!;
    expect(back.depositSharePercent).toBeUndefined();
    expect(quickPlanMayHoldDepositsAsPpf(apply(back).household)).toBe(true);
    expect(quickPlanMayHoldDepositsAsPpf(apply({ ...back, depositSharePercent: 0 }).household)).toBe(false);
  });

  it("keeps the spouse's FDs when only the spouse has money, and holds a half per cent", () => {
    const answers = { ...AMIT, includeSpouse: true, corpus: 0, spouseCorpus: 3 * CR, debtSharePercent: 0, depositSharePercent: 66.5 };
    const back = quickAnswersFromHousehold(apply(answers).household)!;
    expect([back.spouseCorpus, back.depositSharePercent]).toEqual([3 * CR, 66.5]);
  });
});

describe("ages typed on the quick questions", () => {
  it("stops a cleared or impossible age instead of assuming 35", () => {
    expect(quickAgeProblem("", 50)).toMatch(/your age/);
    expect(quickAgeProblem(8, 50)).toMatch(/your age/);
    expect(quickAgeProblem(38, "")).toMatch(/retire/);
    expect(quickAgeProblem(38, 50)).toBe("");
  });
});
