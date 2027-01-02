/**
 * Stress-test scenarios (audit Entry #27, research Ch 05 §5.14).
 *
 * Pure scenario library extracted from the StressTest page so BOTH the page and
 * the Dashboard red-flag chip (A27.3) compute "plan fails X of 10" from one
 * source — no duplicated scenario list.
 *
 * Each scenario applies a lever shift to the baseline (annual expenses, SWR,
 * expected return) and the runner re-computes years-to-FIRE. A scenario passes
 * when it adds ≤ 5 years to the baseline FIRE date (A27.3 tolerance).
 */
import { EPF_HELD_SHARE } from "@/lib/accessibility";
import { corpusFor, baseCorpusFor, withoutRent, type WithdrawalTaxProfile } from "./withdrawal-tax";
import {
  calculateFIRENumber,
  calculateYearsToTarget,
  type ContributionSchedule,
  type ReturnSchedule,
} from "@/lib/fire-math";
import { DECUMULATION_EARLY_SHOCK, DECUMULATION_SHOCK_YEARS } from "@/lib/decumulation";

export interface StressBaseline {
  annualExpenses: number;
  swr: number;
  expectedReturn: number;
}

export interface StressScenario {
  id: string;
  name: string;
  description: string;
  apply: (b: StressBaseline) => StressBaseline;
  /** Shares fall by DECUMULATION_EARLY_SHOCK in the first year, then nothing beats prices. */
  earlyFall?: boolean;
  /** The highest earner has no pay for the first 12 months: their share comes out of the saving. */
  jobLoss?: boolean;
  /** Remediation copy shown on failures. */
  remediation: string;
}

export const STRESS_TOLERANCE_YEARS = 5;

/** The solver stops after 100 years; a result that far out means the money never gets there. */
export const isReached = (years: number, planYears = Number.POSITIVE_INFINITY): boolean =>
  Number.isFinite(years) && years < 100 && years <= planYears;

export const STRESS_SCENARIOS: StressScenario[] = [
  {
    id: "market-correction-3yr",
    name: "30% market correction in first 3 years",
    description: "Modelled as shares falling 30% at once, then no growth above rising prices for two more years. You keep saving.",
    apply: (b) => b,
    earlyFall: true,
    remediation: "Build Bucket 1 (cash + breakable FDs) to cover the first 3 years of expenses. See /investments/buckets.",
  },
  {
    id: "high-inflation",
    name: "High inflation period (CPI 9-10%)",
    description: "Modelled as 50% higher yearly spending.",
    apply: (b) => ({ ...b, annualExpenses: b.annualExpenses * 1.5 }),
    remediation: "Increase equity allocation to outpace inflation; healthcare bucket especially. Review on /preferences#inflation.",
  },
  {
    id: "healthcare-shock",
    name: "Major healthcare event",
    description: "Modelled as ₹2 lakh a year of extra spending.",
    apply: (b) => ({ ...b, annualExpenses: b.annualExpenses + 200_000 }),
    remediation: "Increase senior-citizen health-floater cover + healthcare corpus reservation (currently 20%). See /preferences#family.",
  },
  {
    id: "parents-care-escalation",
    name: "Parents needing in-home care",
    description: "Modelled as 15% higher yearly spending.",
    apply: (b) => ({ ...b, annualExpenses: b.annualExpenses * 1.15 }),
    remediation: "Add a Parents-kind recurring line on /expenses/recurring, and check the healthcare share of your spending in Preferences → Inflation.",
  },
  {
    id: "earner-job-loss",
    name: "Primary earner job loss for 12 months",
    description: "Modelled as no pay for the highest earner for the first 12 months. Spending goes on. The shortfall comes out of money you can get at (not PPF, NPS, property or a quarter of PF). If that is not enough, the rest is borrowed and the test fails.",
    apply: (b) => b,
    jobLoss: true,
    remediation: "Hold enough in savings and deposits to cover all 12 months, which is more than the usual 6.",
  },
  {
    id: "child-education-overseas",
    name: "Children's overseas higher-ed",
    description: "Modelled as 8% higher yearly spending.",
    apply: (b) => ({ ...b, annualExpenses: b.annualExpenses * 1.08 }),
    remediation: "Add a dedicated Education goal (a planned future expense of kind Education); it grows at your education inflation rate (9% by default).",
  },
  {
    id: "longevity-shock",
    name: "Living 10 years longer",
    description: "Modelled as a withdrawal rate 0.5 points lower.",
    apply: (b) => ({ ...b, swr: b.swr - 0.005 }),
    remediation: "Set per-member Plan-to age on Profile; revise SWR via the horizon-driven resolver on /preferences#core.",
  },
  {
    id: "swr-shock",
    name: "SWR drops to 3% (very conservative)",
    description: "Your withdrawal rate falls to 3% a year, if it is higher now.",
    apply: (b) => ({ ...b, swr: Math.min(b.swr, 0.03) }),
    remediation: "Stress 3% is conservative; the FIRE engine accepts your own SWR on /preferences#core.",
  },
  {
    id: "equity-haircut-permanent",
    name: "Permanent 25% equity haircut",
    description: "Modelled as 2 percentage points a year less return.",
    apply: (b) => ({ ...b, expectedReturn: b.expectedReturn - 0.02 }),
    remediation: "Increase savings rate or extend horizon; rebalance via /preferences#returns.",
  },
  {
    id: "currency-depreciation",
    name: "INR depreciation 30% over horizon",
    description: "Modelled as 7% higher yearly spending.",
    apply: (b) => ({ ...b, annualExpenses: b.annualExpenses * 1.07 }),
    remediation: "Add international-equity allocation (15-25%) as natural hedge. Enable via /preferences#features.",
  },
];

export interface StressResult {
  scenario: StressScenario;
  yearsToFire: number;
  fireNumber: number;
  passed: boolean;
  delta: number;
}

export interface StressSummary {
  passed: number;
  failed: number;
  total: number;
}

export interface StressRunArgs extends StressBaseline {
  totalCorpus: number;
  /** Whole-household income and the tax on it: what a scenario's spending comes out of. */
  annualIncomeTotal: number;
  annualTaxTotal?: number;
  /**
   * ADR-0006 Phase 1b — the KERNEL TRIPLE. Supply all four and this module runs the SAME nominal
   * model the headline does, so its absolute `yearsToFire` agrees with the FIRE age on the hero
   * instead of contradicting it. Omit them and the legacy scalar path runs, byte-identical.
   *
   * Why it matters: without them the target here is `annualExpenses / swr` — no family layer, no
   * medical reservation — held CONSTANT in today's rupees, the corpus grows at a flat real return
   * and the savings step-up does not exist. That is the pre-ADR-0006 model, and it produced a
   * baseline FIRE date years apart from the one the dashboard prints for the same household. The
   * per-scenario DELTA (what this page is really about) survived either way; the absolutes did not.
   */
  /** `derive().taxProfile`, so a scenario re-works the tax as well as the spending. */
  taxProfile?: WithdrawalTaxProfile;
  /** `derive().fireNumber` — the headline target in today's rupees (base + family layer + reservation). */
  fireNumberToday?: number;
  /**
   * `derive().effectiveTargetGrowthNominal` — the NOMINAL rate the headline target actually grows
   * at over the horizon the headline was solved at.
   *
   * ADR-0006 Phase 1d: this used to be `derive().householdInflation`, the scalar spending basket,
   * and was named `targetInflation` to match. That is only the BASE leg's rate: it is blind to the
   * medical reservation compounding at medical inflation and to every dated goal's due-year cap,
   * so the stress page's own baseline FIRE age drifted away from the dashboard's for the same
   * household. Renamed as well as re-pointed — a field called "inflation" invites the next caller
   * to hand it an inflation rate, which is exactly how the base-leg mistake keeps recurring.
   */
  targetGrowthNominal?: number;
  /** `derive().nominalContributionSchedule` — the real inflow grown at CPI, incl. the step-up. */
  contributionSchedule?: ContributionSchedule;
  /** `derive().expectedReturnSchedule` — NOMINAL, glide-tapered. */
  expectedReturnSchedule?: ReturnSchedule;
  /** `derive().yearsToRegular`: the figure the rest of the app prints. */
  headlineYears?: number;
  /** `derive().sharesShare`: the part of the money a fall in shares hits. All of it when not given. */
  sharesShare?: number;
  /** The highest earner's yearly pay before tax. The whole household income when not given. */
  primaryPayAnnual?: number;
  /** Money that can be got at in a year without pay. All of `totalCorpus` when not given. */
  reachableCorpus?: number;
  /** `derive().householdInflation`, for the years after a fall in the nominal model. */
  inflation?: number;
  /** Years from today to the age the plan runs to. A date later than that counts as not reached. */
  planYears?: number;
}

/**
 * This module rebuilds the target from one growth rate, so it can differ from the planner's own
 * figure. A LATER planner date (say the bridge moved it) is always carried onto every row; an
 * earlier one only when the difference is this small.
 */
const MAX_ROUNDING_GAP_YEARS = 0.25;

/** The corpus for a scenario's spending and rate, with the withdrawal tax when a profile is given. */
function standaloneTarget(args: StressRunArgs, b: StressBaseline): number {
  if (!args.taxProfile) return calculateFIRENumber(b.annualExpenses, b.swr);
  const base = baseCorpusFor(b.annualExpenses, b.swr, args.taxProfile);
  if (!((args.taxProfile.rentNetAnnual ?? 0) > 0)) return base;
  // With rent the medical buffer does not move with what is left to draw, so it is scaled apart.
  return base + (args.taxProfile.medicalBufferShare ?? 0.2) * corpusFor(b.annualExpenses, b.swr, withoutRent(args.taxProfile));
}

/** How much the scenario moves the headline target, as a multiple of it. */
function targetScale(args: StressRunArgs, shifted: StressBaseline): number {
  const base = standaloneTarget(args, {
    annualExpenses: args.annualExpenses,
    swr: args.swr,
    expectedReturn: args.expectedReturn,
  });
  return base > 0 && Number.isFinite(base) ? standaloneTarget(args, shifted) / base : 1;
}

/**
 * The headline target under a scenario. With rent, what is left to draw swings far more than
 * spending does, so the change in that part is added: multiplying the goals and the rest of the
 * target by it would overstate them.
 */
function shiftedTarget(args: StressRunArgs, shifted: StressBaseline): number {
  const headline = args.fireNumberToday as number;
  if (!((args.taxProfile?.rentNetAnnual ?? 0) > 0)) return headline * targetScale(args, shifted);
  const base = standaloneTarget(args, {
    annualExpenses: args.annualExpenses,
    swr: args.swr,
    expectedReturn: args.expectedReturn,
  });
  const change = standaloneTarget(args, shifted) - base;
  return Number.isFinite(change) ? Math.max(0, headline + change) : headline;
}

/**
 * Years-to-FIRE for one (possibly shifted) baseline. Uses the kernel triple when the caller
 * supplies it, else the legacy scalar model.
 *
 * A scenario shifts `annualExpenses`, `swr` and/or `expectedReturn`. In kernel mode those shifts
 * are applied PROPORTIONALLY to the headline target (the shift is a shock to the expense line, and
 * the family layer + reservation scale with it exactly as `derive()` builds them) and ADDITIVELY to
 * the nominal return schedule — so a scenario means the same thing in both modes.
 */
function yearsToFireFor(
  args: StressRunArgs,
  shifted: StressBaseline,
  { earlyFall = false, jobLoss = false }: Pick<StressScenario, "earlyFall" | "jobLoss"> = {},
): number {
  const takeHome = args.annualIncomeTotal - (args.annualTaxTotal ?? 0);
  const monthlyReal = Math.max(0, (takeHome - shifted.annualExpenses) / 12);
  const kernelMode =
    args.fireNumberToday != null &&
    Number.isFinite(args.fireNumberToday) &&
    args.contributionSchedule != null &&
    args.expectedReturnSchedule != null;

  if (!kernelMode) {
    const target = standaloneTarget(args, shifted);
    // This path is in today's rupees, so "no growth above prices" is a return of nothing.
    const returns = earlyFall ? fallingReturns(args, shifted.expectedReturn, 0) : shifted.expectedReturn;
    const saving = jobLoss
      ? withoutPay(args, () => monthlyReal)
      : earlyFall
        ? () => monthlyReal
        : monthlyReal;
    return calculateYearsToTarget(earlyFall ? afterFall(args) : args.totalCorpus, target, saving, returns);
  }

  // Proportional expense/SWR shock on the headline target, then grown at the rate the headline
  // itself was solved at (`effectiveTargetGrowthNominal`) — not at the raw spending basket, which
  // is only one of the target's three legs.
  const targetToday = shiftedTarget(args, shifted);
  const growth = Number.isFinite(args.targetGrowthNominal) ? (args.targetGrowthNominal as number) : 0;
  const target = (yearIndex: number) => targetToday * Math.pow(1 + growth, yearIndex);

  const returnDelta = shifted.expectedReturn - args.expectedReturn;
  const baseReturns = args.expectedReturnSchedule as ReturnSchedule;
  const shiftedReturns: ReturnSchedule =
    returnDelta === 0
      ? baseReturns
      : (yearIndex: number) =>
          (typeof baseReturns === "function" ? baseReturns(yearIndex) : baseReturns) + returnDelta;

  // A scenario that lifts spending takes the extra out of each year's saving. Scaling the schedule
  // by today's ratio instead kept saving money in years a stopped salary had left nothing over.
  const extraMonthly = (shifted.annualExpenses - args.annualExpenses) / 12;
  const baseInflow = args.contributionSchedule as ContributionSchedule;
  const inflow: ContributionSchedule =
    extraMonthly === 0
      ? baseInflow
      : (yearIndex: number) =>
          // Not floored: a shortfall comes out of the corpus, which stops at nothing.
          (typeof baseInflow === "function" ? baseInflow(yearIndex) : baseInflow) -
          extraMonthly * Math.pow(1 + growth, yearIndex);

  const inflation = Number.isFinite(args.inflation) ? (args.inflation as number) : growth;
  const returns = earlyFall ? fallingReturns(args, shiftedReturns, inflation) : shiftedReturns;
  return calculateYearsToTarget(
    earlyFall ? afterFall(args) : args.totalCorpus,
    target,
    // As a plain number, no saving reads as "never"; money that fell can still grow back.
    jobLoss
      ? withoutPay(args, (year) => (typeof inflow === "function" ? inflow(year) : inflow))
      : earlyFall && typeof inflow === "number"
        ? () => inflow
        : inflow,
    returns,
  );
}

/** What stops coming in each month: the highest earner's share of the pay after tax. */
function lostPayMonthly(args: StressRunArgs): number {
  const income = args.annualIncomeTotal;
  if (!(income > 0)) return 0;
  const share = Math.min(1, Math.max(0, (args.primaryPayAnnual ?? income) / income));
  return (share * Math.max(0, income - (args.annualTaxTotal ?? 0))) / 12;
}

/** The monthly saving in the first year, as `yearsToFireFor` reads it. */
function usualFirstMonth(args: StressRunArgs, shifted: StressBaseline): number {
  const c = args.contributionSchedule;
  if (c != null && args.fireNumberToday != null) return typeof c === "function" ? c(0) : c;
  return Math.max(0, (args.annualIncomeTotal - (args.annualTaxTotal ?? 0) - shifted.annualExpenses) / 12);
}

/** What a year without pay needs beyond the money saved: it has to be borrowed. */
function borrowedInJobLoss(args: StressRunArgs, usualFirstYear: number): number {
  return Math.max(0, 12 * (lostPayMonthly(args) - usualFirstYear) - args.totalCorpus);
}

/** Monthly saving with no pay in the first year; anything borrowed is repaid before saving restarts. */
function withoutPay(args: StressRunArgs, usual: (year: number) => number) {
  const borrowed = borrowedInJobLoss(args, usual(0));
  return (year: number) => {
    if (year === 0) return usual(0) - lostPayMonthly(args);
    let owed = borrowed;
    for (let y = 1; y < year; y++) owed -= 12 * Math.max(0, usual(y));
    return owed > 0 ? Math.min(usual(year), Math.max(0, usual(year) - owed / 12)) : usual(year);
  };
}

/** PPF, NPS and property cannot be drawn on in a year without pay, nor can the share of PF held back. */
export function reachableInJobLoss(investments: { type: string; value?: number }[]): number {
  return investments
    .filter((i) => i.type !== "PPF" && i.type !== "NPS" && i.type !== "RealEstate")
    .reduce((sum, i) => sum + Math.max(0, i.value || 0) * (i.type === "EPF_VPF" ? 1 - EPF_HELD_SHARE : 1), 0);
}

/** The highest salary; all the income when nobody draws one. */
export function primaryPayOf(
  members: { salary?: { annualCTC?: number } | null }[],
  annualIncomeTotal: number,
): number {
  const top = Math.max(0, ...members.map((m) => m.salary?.annualCTC ?? 0));
  return top > 0 ? top : annualIncomeTotal;
}

const partHit = (args: StressRunArgs): number => Math.min(1, Math.max(0, args.sharesShare ?? 1));

/**
 * The fall lands at once, so money already at the target is tested too. The shares earn nothing
 * more that year, and the two years after it earn no more than prices rise.
 */
const afterFall = (args: StressRunArgs): number =>
  args.totalCorpus * (1 - DECUMULATION_EARLY_SHOCK * partHit(args));

function fallingReturns(args: StressRunArgs, planned: ReturnSchedule, inflation: number): ReturnSchedule {
  return (year: number) => {
    const rate = typeof planned === "function" ? planned(year) : planned;
    if (year === 0) return (1 - partHit(args)) * rate;
    return year < DECUMULATION_SHOCK_YEARS ? Math.min(rate, inflation) : rate;
  };
}

/** Baseline years-to-FIRE before any scenario shift. */
export function baselineYearsToFire(args: StressRunArgs): number {
  return yearsToFireFor(args, {
    annualExpenses: args.annualExpenses,
    swr: args.swr,
    expectedReturn: args.expectedReturn,
  });
}

export function runStressScenarios(args: StressRunArgs): {
  baselineYears: number;
  results: StressResult[];
  summary: StressSummary;
} {
  const base: StressBaseline = {
    annualExpenses: args.annualExpenses,
    swr: args.swr,
    expectedReturn: args.expectedReturn,
  };
  const solved = baselineYearsToFire(args);
  const headline = args.headlineYears ?? solved;
  // A date after the age the plan runs to is no date at all.
  const planYears = args.planYears;
  const outOfReach = !isReached(headline, planYears);
  const gap = headline - solved;
  const close = !outOfReach && isReached(solved) && gap >= -MAX_ROUNDING_GAP_YEARS ? gap : 0;
  const baselineYears = outOfReach ? headline : solved + close;

  const results: StressResult[] = STRESS_SCENARIOS.map((s) => {
    const shifted = s.apply(base);
    const raw = yearsToFireFor(args, shifted, s);
    // A plan the app calls out of reach cannot be reached under stress either.
    const years = outOfReach ? headline : isReached(raw) ? Math.max(0, raw + close) : raw;
    const target =
      args.fireNumberToday != null && Number.isFinite(args.fireNumberToday)
        ? shiftedTarget(args, shifted)
        : standaloneTarget(args, shifted);
    const delta = years - baselineYears;
    const borrows = s.jobLoss === true &&
      borrowedInJobLoss({ ...args, totalCorpus: args.reachableCorpus ?? args.totalCorpus }, usualFirstMonth(args, shifted)) > 0;
    return {
      scenario: s,
      yearsToFire: years,
      fireNumber: target,
      delta,
      passed: !borrows && isReached(years, planYears) && delta <= STRESS_TOLERANCE_YEARS,
    };
  });

  const passed = results.filter((r) => r.passed).length;
  return {
    baselineYears,
    results,
    summary: { passed, failed: results.length - passed, total: results.length },
  };
}
