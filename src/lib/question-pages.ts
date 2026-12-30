/**
 * The maths behind the three public question pages (/questions/*).
 *
 * Nothing here is a second model. Every answer is read off the planner's own tested modules:
 * `derive()` for the FIRE number, safe rate, locked-money bridge and returns;
 * `computeReadiness` for the verdict; `withdrawal-tax.ts` for tax;
 * `sequenceRiskWarning` / `simulateDrawdown` for the drawdown tests.
 *
 * PURE: the caller passes an empty household (the store's `emptyHousehold()`), so the planner's
 * own default buffers apply. Nothing the visitor types is stored.
 */
import { DEFAULT_ASSUMPTIONS, type Assumptions } from "@/types/assumptions";
import type { Household, Investment, InvestmentType } from "@/types/household";
import { derive } from "@/lib/derive";
import { computeReadiness } from "@/lib/readiness";
import { corpusFor, taxOnDraw } from "@/lib/withdrawal-tax";
import { sequenceRiskWarning, simulateDrawdown, DECUMULATION_EARLY_SHOCK } from "@/lib/decumulation";
import { getHorizonSWR } from "@/lib/fire-math";
import { resolveHouseholdInflation } from "@/lib/assumption-math";

export const QUESTION_TAX_FY = "2026-27";

/** Money the visitor holds today, in the three groups that behave differently. */
export interface Savings {
  /** Shares and equity mutual funds. */
  equity: number;
  /** Fixed deposits and savings accounts. */
  deposits: number;
  /** EPF and PPF: tax-free, but treated as locked until 60. */
  locked: number;
}

/** The dates the kernel needs; injected so tests never depend on the clock. */
export interface Clock {
  today: string;
  year: number;
  fy: string;
}

const clean = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0);

/** Why the pages cannot answer for these inputs, or null. Inputs are never silently altered. */
export function inputProblem(v: {
  age: number;
  planToAge: number;
  equityPercent?: number;
  ratePercent?: number;
}): string | null {
  if (!(Number.isInteger(v.age) && v.age >= 18 && v.age <= 80))
    return "Enter your age in whole years, from 18 to 80.";
  if (!(Number.isInteger(v.planToAge) && v.planToAge > v.age && v.planToAge <= 110))
    return "The money must last to an age after the one above, up to 110.";
  if (v.equityPercent != null && !(v.equityPercent >= 0 && v.equityPercent <= 100))
    return "The share in equity is from 0 to 100%.";
  if (v.ratePercent != null && !(v.ratePercent > 0 && v.ratePercent <= 20))
    return "Enter a rate above 0 and up to 20%.";
  return null;
}

export const savingsTotal = (s: Savings): number =>
  clean(s.equity) + clean(s.deposits) + clean(s.locked);

interface PlanInput {
  age: number;
  planToAge: number;
  monthlySpend: number;
  savings: Savings;
}

/** One adult who stops working today, run through the planner's kernel. */
function planFor(
  base: Household,
  input: PlanInput,
  clock: Clock,
  assumptions: Assumptions,
) {
  const holding = (id: string, type: InvestmentType, label: string, value: number): Investment[] =>
    clean(value) > 0 ? [{ id, type, label, value, monthlyContribution: 0, ownerId: "you" }] : [];
  const household: Household = {
    ...base,
    members: [
      {
        id: "you",
        name: "You",
        dateOfBirth: `${clock.year - input.age}-01-01`,
        role: "ADULT",
        targetRetirementAge: input.age,
        planToAge: input.planToAge,
        city: "Metro",
        health: "Healthy",
        riskAppetite: "Moderate",
        marital: "Single",
      },
    ],
    investments: [
      ...holding("equity", "MutualFunds", "Equity funds", input.savings.equity),
      ...holding("deposits", "FD", "Fixed deposits", input.savings.deposits),
      ...holding("locked", "PPF", "EPF and PPF", input.savings.locked),
    ],
    expenses: { avgMonthly: clean(input.monthlySpend), recurring: [], plannedFuture: [] },
  };
  return derive(
    household,
    assumptions,
    { isFamilyView: false, viewingMemberId: null, currentFY: clock.fy, asOfDate: clock.today },
    { currentYear: clock.year, targetRetirementAge: input.age, lockedMoneyTaxedAsEpf: true },
  );
}

// ---------------------------------------------------------------------------
// 1. Is my money enough to retire?
// ---------------------------------------------------------------------------

export interface EnoughResult {
  verdict: "enough" | "locked-money" | "short" | "unknown";
  /** Monthly spending money this corpus gives after tax (page 2's figure). */
  monthlyAfterTax: number;
  have: number;
  need: number;
  /** need − have, floored at 0. */
  gap: number;
  /** need split into its three parts; they add up to `need`. */
  parts: { spending: number; familyBuffer: number; medicalBuffer: number };
  safeRate: number;
  /** With `locked-money`: the age from which the money that can be reached lasts. */
  workableFromAge: number | null;
}

export function isItEnough(
  base: Household,
  input: PlanInput,
  clock: Clock,
  assumptions: Assumptions = DEFAULT_ASSUMPTIONS,
): EnoughResult {
  const k = planFor(base, input, clock, assumptions);
  const have = k.fireWithdrawableCorpus;
  const need = clean(input.monthlySpend) > 0 ? k.fireNumber : 0;
  const readiness = computeReadiness({
    bridge: k.bridgeCoverage,
    currentAge: k.anchorAge,
    targetRetirementAge: input.age,
  });
  // Same figure as page 2, so the two pages can never disagree.
  const monthlyAfterTax =
    need > 0
      ? monthlyWithdrawal(
          base,
          { retireAge: input.age, planToAge: input.planToAge, savings: input.savings },
          clock,
          assumptions,
        ).monthlyAfterTax
      : 0;
  let verdict: EnoughResult["verdict"];
  if (!(need > 0) || input.planToAge <= input.age) verdict = "unknown";
  else if (have < need) verdict = "short";
  else if (readiness.state !== "ready-now") verdict = "locked-money";
  else verdict = "enough";
  return {
    verdict,
    monthlyAfterTax,
    have,
    need,
    gap: Math.max(0, need - have),
    parts: {
      spending: k.baseFireNumber,
      familyBuffer: k.familyLayerCorpus,
      medicalBuffer: k.healthcareReservation,
    },
    safeRate: k.effectiveSWR,
    workableFromAge: verdict === "locked-money" ? readiness.readyAtAge : null,
  };
}

// ---------------------------------------------------------------------------
// 2. How much can I withdraw each month, after tax and inflation?
// ---------------------------------------------------------------------------

export interface WithdrawalInput {
  retireAge: number;
  planToAge: number;
  savings: Savings;
}

export interface WithdrawalResult {
  safeRate: number;
  /** Part of the money held back for the planner's family and medical buffers. */
  setAside: number;
  yearlyBeforeTax: number;
  tax: { equity: number; interest: number; total: number };
  yearlyAfterTax: number;
  monthlyBeforeTax: number;
  monthlyAfterTax: number;
  inflation: number;
  /** What the same monthly buying power costs in later years' rupees. */
  later: { years: number; monthly: number }[];
  /** The locked-money check failed for this monthly spend. */
  lockedMoneyShort: boolean;
}

/** Only used to read the rate, buffers and tax profile off the planner. */
const REFERENCE_MONTHLY_SPEND = 100_000;

export function monthlyWithdrawal(
  base: Household,
  input: WithdrawalInput,
  clock: Clock,
  assumptions: Assumptions = DEFAULT_ASSUMPTIONS,
): WithdrawalResult {
  const total = savingsTotal(input.savings);
  const plan = (monthlySpend: number) =>
    planFor(base, { age: input.retireAge, planToAge: input.planToAge, monthlySpend, savings: input.savings }, clock, assumptions);

  // One reference run gives the planner's safe rate, buffers and tax profile; none of the three
  // depends on the spending.
  const k = plan(REFERENCE_MONTHLY_SPEND);
  const safeRate = k.effectiveSWR;
  const contingency =
    ((k.familyLayer.extendedContingency?.amount ?? 0) * 12) / (REFERENCE_MONTHLY_SPEND * 12);
  const corpusAt = (yearly: number) => corpusFor(yearly, safeRate, k.taxProfile);
  /** Page 1's number for a yearly spend: the corpus, its family buffer and its medical buffer. */
  const needFor = (yearly: number) =>
    corpusAt(yearly * (1 + contingency)) + k.healthcareReservationPercent * corpusAt(yearly);
  const usable = input.planToAge > input.retireAge && safeRate > 0 && total > 0;
  // The tax does not rise in a straight line with spending, so page 1 is inverted by halving.
  let low = 0;
  let high = usable ? total * safeRate : 0;
  for (let i = 0; i < 60 && usable; i++) {
    const mid = (low + high) / 2;
    if (needFor(mid) > total) high = mid;
    else low = mid;
  }
  const corpus = usable ? corpusAt(low) : 0;
  const yearlyBeforeTax = corpus * safeRate;
  const taxTotal = Math.max(0, yearlyBeforeTax - low);
  // With money locked until 60 there are two mixes; the one that pays more tax decides the split.
  const interest = k.taxProfile.mixes
    .map((mix) => ({
      total: taxOnDraw(yearlyBeforeTax, corpus, mix, k.taxProfile),
      interest: taxOnDraw(0, corpus, mix, k.taxProfile),
    }))
    .reduce((worst, t) => (t.total > worst.total ? t : worst), { total: 0, interest: 0 }).interest;
  const tax = {
    equity: Math.max(0, taxTotal - interest),
    interest: Math.min(interest, taxTotal),
    total: taxTotal,
  };
  const yearlyAfterTax = Math.max(0, yearlyBeforeTax - tax.total);
  const monthlyAfterTax = yearlyAfterTax / 12;
  const inflation = resolveHouseholdInflation(assumptions);

  return {
    safeRate,
    setAside: usable ? total - corpus : 0,
    yearlyBeforeTax,
    tax,
    yearlyAfterTax,
    monthlyBeforeTax: yearlyBeforeTax / 12,
    monthlyAfterTax,
    inflation,
    later: [10, 20].map((years) => ({ years, monthly: monthlyAfterTax * (1 + inflation) ** years })),
    lockedMoneyShort:
      monthlyAfterTax > 0 && plan(monthlyAfterTax * 0.999).bridgeCoverage?.covered === false,
  };
}

// ---------------------------------------------------------------------------
// 3. Is a 4% withdrawal rate safe if I retire at 40?
// ---------------------------------------------------------------------------

export interface RateTestInput {
  retireAge: number;
  planToAge: number;
  /** Share of the money in equity, 0–100; the rest is in fixed deposits. */
  equityPercent: number;
  /** The rate to test, as a fraction. */
  rate: number;
}

export interface RateOutcome {
  rate: number;
  /** Age the money runs out, or null when it lasts to `planToAge`. */
  steady: number | null;
  sharesFall: number | null;
  everythingFalls: number | null;
}

export interface RateTestResult {
  realReturn: number;
  years: number;
  tested: RateOutcome;
  planner: RateOutcome;
}

export function testRate(
  base: Household,
  input: RateTestInput,
  clock: Clock,
  assumptions: Assumptions = DEFAULT_ASSUMPTIONS,
): RateTestResult {
  const equity = Math.min(100, Math.max(0, Number.isFinite(input.equityPercent) ? input.equityPercent : 0));
  const corpus = 10_000_000;
  const k = planFor(
    base,
    {
      age: input.retireAge,
      planToAge: input.planToAge,
      monthlySpend: 0,
      savings: { equity: (corpus * equity) / 100, deposits: (corpus * (100 - equity)) / 100, locked: 0 },
    },
    clock,
    assumptions,
  );
  const realReturn = k.realBlendedReturn;
  const years = Math.max(0, input.planToAge - input.retireAge);

  const outcome = (rate: number): RateOutcome => {
    const withdrawal = corpus * clean(rate);
    const stress = (earlyShock: number): number | null =>
      sequenceRiskWarning({
        corpus,
        annualRealWithdrawal: withdrawal,
        expectedRealReturn: realReturn,
        yearsInRetirement: years,
        fireAge: input.retireAge,
        earlyShock,
      }).depletionAge ?? null;
    const steady = simulateDrawdown(corpus, withdrawal, years, () => realReturn).depletionYear;
    return {
      rate,
      steady: steady == null ? null : input.retireAge + steady,
      // With no shares there is nothing for this test to hit.
      sharesFall:
        equity > 0
          ? stress((DECUMULATION_EARLY_SHOCK * equity) / 100)
          : steady == null ? null : input.retireAge + steady,
      everythingFalls: stress(DECUMULATION_EARLY_SHOCK),
    };
  };

  return {
    realReturn,
    years,
    tested: outcome(input.rate),
    planner: outcome(getHorizonSWR({ retirementAge: input.retireAge, planToAge: input.planToAge })),
  };
}
