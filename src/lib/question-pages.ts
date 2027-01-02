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
import { SMALLER_COVER_BELOW } from "@/lib/health-after-job";
import { DEFAULT_ASSUMPTIONS, type Assumptions } from "@/types/assumptions";
import type { Household, Investment, InvestmentType } from "@/types/household";
import { derive } from "@/lib/derive";
import { computeReadiness } from "@/lib/readiness";
import { corpusFor, spendSupportedBy, taxOnDraw } from "@/lib/withdrawal-tax";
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
    // The public pages have no wording for a bad start yet, so they test the amount only
    // until they get it; "locked money" must not stand for a failure it does not describe.
    { currentYear: clock.year, targetRetirementAge: input.age, lockedMoneyTaxedAsEpf: true, amountOnly: true, tableRateOnly: true },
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
  /** need split into its four parts; they add up to `need`. */
  parts: { spending: number; familyBuffer: number; medicalBuffer: number; healthCover: number };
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
    planToAge: k.planToAge,
    olderBy: k.olderAgeShift,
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
      medicalBuffer: k.healthcareReservation - k.healthPremiumReserve,
      healthCover: k.healthPremiumReserve,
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
  /** Part of the money held back for the family and medical buffers and for health premiums. */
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
/** A yearly share of the money small enough to be affordable on the retiring date. */
const REFERENCE_SHARE = 0.015;

export function monthlyWithdrawal(
  base: Household,
  input: WithdrawalInput,
  clock: Clock,
  assumptions: Assumptions = DEFAULT_ASSUMPTIONS,
): WithdrawalResult {
  const total = savingsTotal(input.savings);
  const plan = (monthlySpend: number) =>
    planFor(base, { age: input.retireAge, planToAge: input.planToAge, monthlySpend, savings: input.savings }, clock, assumptions);

  // The rate, buffers and tax profile are the planner's, read at the spending found. The tax
  // profile depends on whether that spending is affordable on the retiring date, so the first run
  // uses a spending that surely is, and each later run the figure found before it. The health
  // premium money is a fixed sum on top, so it comes off the total first.
  const usableInput = input.planToAge > input.retireAge && total > 0;
  let spend = usableInput ? (total * REFERENCE_SHARE) / 12 : REFERENCE_MONTHLY_SPEND;
  let k = plan(spend);
  const usable = usableInput && k.effectiveSWR > 0;
  const contingencyOf = (run: typeof k, monthly: number) =>
    (run.familyLayer.extendedContingency?.amount ?? 0) / monthly;
  let low = 0;
  for (let i = 0; usable && i < 5; i++) {
    low = spendSupportedBy(total - k.healthPremiumReserve, {
      rate: k.effectiveSWR,
      healthRate: k.tableSWR,
      profile: k.taxProfile,
      contingency: contingencyOf(k, spend),
      healthcarePercent: k.healthcareReservationPercent,
    });
    if (!(low > 0)) break;
    spend = low / 12;
    k = plan(spend);
  }
  // The health estimate steps up with spending (bigger cover from ₹5 lakh a year), so the figure
  // found must still be covered when the premium is priced at that spending.
  if (usable && low > 0) {
    const again = spendSupportedBy(total - k.healthPremiumReserve, {
      rate: k.effectiveSWR,
      healthRate: k.tableSWR,
      profile: k.taxProfile,
      contingency: contingencyOf(k, spend),
      healthcarePercent: k.healthcareReservationPercent,
    });
    low = Math.max(0, Math.min(low, again));
    // Tax limits are cliffs and the family buffer is rounded to whole rupees, so the figure can
    // sit a few rupees on the wrong side of one. Step down until page 1 would agree.
    for (let i = 0; i < 20 && low > 0 && plan(low / 12).fireNumber > total; i++) low *= 0.999;
  }
  // Just under the smaller-cover line the health money is less, so more can be affordable there
  // than the dearer cover allowed. Without this, adding savings could lower the figure.
  const under = SMALLER_COVER_BELOW - 12;
  if (usable && low > under * 0.6 && low < under) {
    let more = low;
    let tooMuch = under;
    if (plan(under / 12).fireNumber <= total) more = under;
    else {
      for (let i = 0; i < 16; i++) {
        const mid = (more + tooMuch) / 2;
        if (plan(mid / 12).fireNumber <= total) more = mid;
        else tooMuch = mid;
      }
    }
    if (more > low) {
      low = more;
      k = plan(low / 12);
    }
  }
  const safeRate = k.effectiveSWR;
  const corpusAt = (yearly: number) => corpusFor(yearly, safeRate, k.taxProfile);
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
