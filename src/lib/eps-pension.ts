/**
 * eps-pension.ts — Phase D of the accessible-money layer (#14).
 *
 * The Employees' Pension Scheme (EPS) is funded by the 8.33% employer slice of
 * the EPF contribution and pays a LIFELONG monthly pension from 58. The app
 * currently models none of it — the EpfVpf holding `value` is the user-entered
 * EPF balance and EXCLUDES the EPS pot (see investment-traits A3/#7). For the
 * salaried accumulator that is real money the FIRE plan was missing: a pension
 * that helps cover the 58→later bridge span AND ongoing post-FIRE income.
 *
 * Current EPS formula (EPS 1995, post wage-ceiling rules):
 *   monthly pension = Σ (pensionable salary × service in that period) / 70
 *     - pensionable salary: avg of last 60 months, CAPPED at the wage ceiling of
 *       each period (pro rata — EPS 2026 paras 11(1) and 12(2), G.S.R. 527(E),
 *       29 Jun 2026) unless the member opted for higher pension on actual salary
 *       (2022 SC ruling).
 *     - ceilings: ₹6,500 to 31 Aug 2014, ₹15,000 from 1 Sep 2014 (PIB, 10 Aug
 *       2015: https://www.pib.gov.in/newsite/PrintRelease.aspx?relid=124740),
 *       ₹25,000 from 17 Sep 2026 (S.O. 5109(E), 17 Sep 2026:
 *       https://www.labour.gov.in/static/uploads/2026/09/2b0f1dbbd3769fc388416186ec145328.pdf).
 *     - pensionable service: years with contributions (EPS 2026 para 10(1)), so it ends when
 *       work ends and stops at superannuation (58). The +2 year weightage needs BOTH
 *       superannuating and 20 years (para 10(2)), so an early retiree never gets it.
 *       https://egazette.gov.in/WriteReadData/2026/273951.pdf
 *     - ≥ 10 years' service required to draw a monthly pension at all (else a
 *       one-time withdrawal benefit, not modelled here).
 *     - ₹1,000/month statutory minimum.
 *   Normal start age 58 (early from 50 reduced 4%/yr; deferred to 60 increased
 *   4%/yr — MVP models the standard 58 start, noted).
 *
 * Pure — no store/DOM access. (Service derives from the retirement age, not the
 * current date; `asOf` is only the fallback for an unreadable date of birth.)
 */
import type { Investment, Member } from "@/types/household";
import type { AssumptionNote } from "@/lib/accessibility";
import { basicForNpsCap, resolveBasicAnnual } from "@/lib/salary-cash";

export const EPS_WAGE_CEILING = 25_000; // ₹/month cap for service from 17 Sep 2026
/** Basic pay at or below the 2014–2026 ceiling settles membership without asking. */
export const EPS_PREVIOUS_WAGE_CEILING = 15_000;
/** G.S.R. 847(E), 25 Sep 2026: EPF members on pay up to the ₹25,000 ceiling join EPS from this date. */
export const EPS_WIDENED_FROM = "2026-09-17";
/** ₹/month pensionable-salary cap by service period; `before` is exclusive (ISO date). */
export const EPS_WAGE_CEILING_PERIODS = [
  { before: "2014-09-01", ceiling: 6_500 },
  { before: "2026-09-17", ceiling: 15_000 },
  { before: null, ceiling: EPS_WAGE_CEILING },
] as const;
export const EPS_FORMULA_DIVISOR = 70;
/** Share of the employer's PF contribution that goes to the pension fund, on wages up to the ceiling. */
export const EPS_CONTRIBUTION_RATE = 0.0833;
export const EPS_SERVICE_BONUS_THRESHOLD = 20; // years
export const EPS_SERVICE_BONUS = 2; // years
export const EPS_MIN_SERVICE_FOR_PENSION = 10; // years to be pension-eligible
export const EPS_MIN_MONTHLY_PENSION = 1_000; // ₹/month statutory floor
export const EPS_NORMAL_START_AGE = 58;
/** Assumed age a salaried career (and EPS contribution) begins, when unknown. */
export const ASSUMED_CAREER_START_AGE = 23;

export interface EpsPensionInput {
  /**
   * Monthly pensionable salary (basic + DA). Capped per period unless
   * `higherPensionOpted`. Omitted ⇒ use each ceiling (+ a disclosure note).
   */
  monthlyPensionableSalary?: number;
  /** Contributory service in years (before the +2 bonus). */
  serviceYears: number;
  /** Member works until superannuation (58). Required for the +2 year weightage. */
  superannuates?: boolean;
  /** Date contributory service began — splits service across the ceiling periods. */
  serviceStart: Date;
  /** Pension start age (default 58). */
  pensionStartAge?: number;
  /** Member opted for higher pension on actual salary (2022 SC ruling). */
  higherPensionOpted?: boolean;
}

export interface EpsPensionResult {
  monthlyPension: number;
  annualPension: number;
  pensionStartAge: number;
  /** Service-weighted average of the per-period pensionable salaries. */
  pensionableSalaryUsed: number;
  /** Service used in the formula (incl. the +2 bonus). */
  serviceYearsUsed: number;
  /** Whether the member clears the 10-year monthly-pension eligibility bar. */
  eligible: boolean;
  assumptions: AssumptionNote[];
}

const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

/** Split `years` of service from `start` into the wage-ceiling periods, oldest first. */
function splitByCeiling(start: Date, years: number): { years: number; ceiling: number }[] {
  let used = 0;
  return EPS_WAGE_CEILING_PERIODS.map(({ before, ceiling }) => {
    const until =
      before == null ? years : (Date.parse(before) - start.getTime()) / MS_PER_YEAR;
    const upto = Math.min(years, Math.max(used, until));
    const slice = { years: upto - used, ceiling };
    used = upto;
    return slice;
  });
}

/** Pure EPS pension formula. */
export function calculateEpsPension(input: EpsPensionInput): EpsPensionResult {
  const assumptions: AssumptionNote[] = [];
  const pensionStartAge = input.pensionStartAge ?? EPS_NORMAL_START_AGE;
  const serviceYears = Number.isFinite(input.serviceYears) ? Math.max(0, input.serviceYears) : 0;

  // The early-from-50 (−4%/yr) / deferred-to-60 (+4%/yr) adjustments are NOT
  // modelled (MVP scopes the standard 58 start). Disclose if a caller overrides
  // the start age so the unadjusted figure is never presented as exact.
  if (pensionStartAge !== EPS_NORMAL_START_AGE) {
    assumptions.push({
      id: "eps-start-age-unadjusted",
      assumed: `EPS pension shown at the standard amount for a start age of ${pensionStartAge}`,
      why: `the ±4%/yr early (from 50) / deferred (to 60) adjustment off the normal ${EPS_NORMAL_START_AGE} start is not modelled`,
      impact: "starting earlier reduces, and deferring increases, the actual monthly pension",
    });
  }

  // Pensionable salary: ceiling-capped unless higher pension was opted.
  const rawSalary = Number.isFinite(input.monthlyPensionableSalary ?? NaN)
    ? Math.max(0, input.monthlyPensionableSalary as number)
    : null;
  if (rawSalary == null) {
    assumptions.push({
      id: "eps-salary-ceiling",
      assumed: `EPS pensionable salary assumed at the statutory wage ceiling (₹${EPS_WAGE_CEILING.toLocaleString("en-IN")}/mo from 17 Sep 2026, lower before)`,
      why: "your basic salary is not recorded, so the pensionable-salary cap is used",
      impact: "if your basic pay is below the cap, your EPS pension is smaller — record basic pay",
      fixField: "basicAnnual",
    });
  }

  // The +2 weightage is added to the OLDEST period that has service (the lowest
  // ceiling) — the conservative reading.
  const slices = splitByCeiling(input.serviceStart, serviceYears).filter((s) => s.years > 0);
  const bonus =
    input.superannuates && serviceYears >= EPS_SERVICE_BONUS_THRESHOLD ? EPS_SERVICE_BONUS : 0;
  if (bonus > 0 && slices[0]) slices[0] = { ...slices[0], years: slices[0].years + bonus };
  const salaryIn = (ceiling: number) =>
    input.higherPensionOpted
      ? (rawSalary ?? ceiling)
      : Math.min(rawSalary ?? ceiling, ceiling);
  const serviceYearsUsed = serviceYears + bonus;
  const salaryService = slices.reduce((sum, s) => sum + salaryIn(s.ceiling) * s.years, 0);
  const pensionableSalaryUsed =
    serviceYearsUsed > 0 ? Math.round(salaryService / serviceYearsUsed) : 0;

  const eligible = serviceYears >= EPS_MIN_SERVICE_FOR_PENSION;
  if (!eligible) {
    assumptions.push({
      id: "eps-not-eligible",
      assumed: "No EPS monthly pension modelled",
      why: `EPS needs ≥ ${EPS_MIN_SERVICE_FOR_PENSION} years of service for a pension; less than that pays a one-time withdrawal benefit (not modelled)`,
      impact: "extending your contributory service past 10 years unlocks a lifelong pension",
    });
    return {
      monthlyPension: 0,
      annualPension: 0,
      pensionStartAge,
      pensionableSalaryUsed,
      serviceYearsUsed: serviceYears,
      eligible: false,
      assumptions,
    };
  }

  const formula = salaryService / EPS_FORMULA_DIVISOR;
  const monthlyPension = Math.max(EPS_MIN_MONTHLY_PENSION, Math.round(formula));

  return {
    monthlyPension,
    annualPension: monthlyPension * 12,
    pensionStartAge,
    pensionableSalaryUsed,
    serviceYearsUsed,
    eligible: true,
    assumptions,
  };
}

/**
 * Who is in EPS (EPS 2026 para 7(1), clause (iii) added by G.S.R. 847(E), 25 Sep 2026:
 * https://www.staffnews.in/wp-content/uploads/2026/09/276595.pdf, a copy of the gazette).
 *  - "full": pension for the whole career.
 *  - "from2026": joined through the widening, whatever the pay is now.
 *  - "unknown": pay above ₹25,000 and unanswered. Counts neither a pension nor the pension
 *    share as corpus, so the plan is never too early.
 *  - "none": no EPF, or above the ceiling and not a member.
 */
export function epsStatus(member: Member): "full" | "from2026" | "unknown" | "none" {
  const salary = member.salary;
  if (member.role !== "ADULT" || !salary?.annualCTC || salary.hasEpf === false) return "none";
  if (salary.epsMembership === "before2026") return "full";
  if (salary.epsMembership === "from2026") return "from2026";
  const never = salary.epsMembership === "never";
  const basicMonthly = resolveBasicAnnual(salary) / 12;
  if (basicMonthly <= EPS_PREVIOUS_WAGE_CEILING && !never) return "full";
  if (basicMonthly <= EPS_WAGE_CEILING) return "from2026";
  return never ? "none" : "unknown";
}

/**
 * The yearly part of the employer's 12% that buys the EPS pension (gh #244). It is paid out
 * of CTC but never reaches the EPF balance, so it must not be counted as corpus.
 */
export function epsShareAnnualFor(member: Member): number {
  if (epsStatus(member) === "none") return 0;
  return Math.min(resolveBasicAnnual(member.salary), EPS_WAGE_CEILING * 12) * EPS_CONTRIBUTION_RATE;
}

/**
 * Copy of `investments` in which each EPS member's EPF rows add only what the EPF account
 * receives. The stored row keeps the whole
 * payslip deduction, which take-home still needs.
 */
export function withoutEpsShare(
  investments: readonly Investment[],
  members: readonly Member[],
): Investment[] {
  const out = [...investments];
  for (const m of members) {
    let share = Math.round(epsShareAnnualFor(m) / 12);
    // The auto-flowed salary row first; anything it cannot absorb comes off the member's others.
    const rows = out
      .map((row, i) => ({ row, i }))
      .filter(({ row }) => row.type === "EPF_VPF" && row.ownerId === m.id)
      .sort((a, b) => Number(!!b.row.autoFlowSource) - Number(!!a.row.autoFlowSource));
    for (const { row, i } of rows) {
      const cut = Math.min(share, row.monthlyContribution ?? 0);
      if (cut <= 0) continue;
      out[i] = { ...row, monthlyContribution: (row.monthlyContribution ?? 0) - cut };
      share -= cut;
    }
  }
  return out;
}

/**
 * Derive an EPS pension for a household member, estimating contributory service
 * from age and disclosing the career-start assumption. Returns null for members
 * with no known EPS participation (see {@link epsStatus}). Whether the
 * member is salaried (vs self-employed) is the caller's gate.
 */
export function deriveEpsPensionForMember(
  member: Member,
  asOf: Date = new Date(),
  /** Years of work left (the derived FIRE age). Omitted ⇒ works to the target retirement age. */
  yearsToExit?: number,
): EpsPensionResult | null {
  // gh #67: EPS is salaried-employment pension — gate on adult + actual salary (the labour-income
  // signal), not a manual earner flag. A non-adult / salary-less member has no EPS.
  const status = epsStatus(member);
  if (status === "none" || status === "unknown" || !member.salary) return null;

  const born = new Date(member.dateOfBirth);
  const known = Number.isFinite(born.getTime());
  const ageNow = (asOf.getTime() - born.getTime()) / MS_PER_YEAR;
  const exitAge =
    known && yearsToExit !== undefined && Number.isFinite(yearsToExit)
      ? ageNow + Math.max(0, yearsToExit)
      : (member.targetRetirementAge ?? EPS_NORMAL_START_AGE);
  // Whole years only, and none after superannuation.
  const retirementAge = Math.floor(Math.min(exitAge, EPS_NORMAL_START_AGE) + 1e-6);
  let serviceYears = Math.max(0, retirementAge - ASSUMED_CAREER_START_AGE);

  // Unrecorded basic ⇒ the LOWER (40%-of-CTC) fallback, so a low earner is not
  // credited the full ₹25,000 ceiling.
  const basicAnnual = basicForNpsCap(member.salary);
  const monthlyPensionableSalary = basicAnnual > 0 ? basicAnnual / 12 : undefined;

  // Unreadable DOB ⇒ assume the service is already behind them (the older, lower ceilings)
  // rather than all ahead at the highest one.
  const serviceStart = known ? born : new Date(asOf);
  serviceStart.setFullYear(
    serviceStart.getFullYear() + (known ? ASSUMED_CAREER_START_AGE : -serviceYears),
  );

  // Newly covered members earn pension service only from the date the scheme widened.
  const widened = new Date(EPS_WIDENED_FROM);
  if (status === "from2026" && serviceStart < widened) {
    const elapsed = (widened.getTime() - serviceStart.getTime()) / MS_PER_YEAR;
    serviceYears = Math.floor(Math.max(0, serviceYears - elapsed));
    serviceStart.setTime(widened.getTime());
  }

  const result = calculateEpsPension({
    serviceYears,
    serviceStart,
    monthlyPensionableSalary,
    superannuates: retirementAge >= EPS_NORMAL_START_AGE,
  });

  // Disclose the service-derivation assumption (principle 1). The eligibility
  // caveat matters: a member who started their career LATER than 23 may have
  // fewer than the 10 years needed for ANY pension — the derived service can
  // wrongly clear that bar, crediting a pension that would not exist.
  result.assumptions.unshift({
    id: `eps-service-derived:${member.id}`,
    assetId: member.id,
    assumed:
      status === "from2026"
        ? `EPS service counted from 17 Sep 2026 only: ${serviceYears} years to age ${retirementAge}`
        : `EPS service assumed at ${serviceYears} years (career start age ${ASSUMED_CAREER_START_AGE} → work ends at ${retirementAge})`,
    why: "your exact EPS contributory service is not recorded, so it is estimated assuming a full career from age 23",
    impact:
      "a later actual career start means fewer service years — and below 10 years there is no monthly pension at all",
    fixField: "targetRetirementAge",
  });

  // The single most bridge-relevant EPS fact for an early retiree: the pension
  // does not pay until 58, so it cannot cover the years between an early FIRE age
  // and 58. (Phase C correctly credits EPS as bridge income only from 58.)
  if (result.eligible && retirementAge < EPS_NORMAL_START_AGE) {
    result.assumptions.push({
      id: `eps-starts-at-58:${member.id}`,
      assetId: member.id,
      assumed: `EPS pension begins at age ${EPS_NORMAL_START_AGE}, not at your retirement age`,
      why: `you retire before ${EPS_NORMAL_START_AGE}, so EPS income cannot fund the years between your FIRE age and ${EPS_NORMAL_START_AGE}`,
      impact: "those early-retirement years rely on your liquid corpus, not the EPS pension",
    });
  }

  return result;
}
