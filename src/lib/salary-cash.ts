/**
 * salary-cash — the ONE source of truth for "what actually reaches the bank account".
 *
 * WHY THIS MODULE EXISTS (gh #218). Six surfaces computed take-home as
 * `annualCTC − incomeTax` and called it take-home: `derive.ts`'s `monthlyTakeHome`
 * (the dashboard stat block + the required-contribution solver ceiling),
 * `tax-deductions.ts`'s per-earner tax card, `useFireDerive.ts`'s member-lens
 * Financial-Health figure, the salary-form preview, and the tax-planning screen. For the
 * persona this product serves — a salaried accumulator with a statutory EPF deduction —
 * that number is roughly 6–12% too HIGH, because CTC includes both PF legs and
 * professional tax, none of which ever lands in the bank. An optimistic cash figure is a
 * Tier-0 honesty defect, and six copies of the formula meant fixing it once fixed nothing.
 *
 * WHAT TAKE-HOME IS HERE (and what it is NOT):
 *
 *   takeHome = CTC − PF (every leg) − incomeTax − professionalTax
 *
 * It is a REPORTING figure — the cash a user can recognise on a payslip. It is NOT the
 * savings base. `derive.ts`'s `annualSavings` stays `income − tax − expenses` (gh #11
 * LOCK): PF is funded OUT of that residual and is already counted as corpus inflow via
 * the EPF investment row, so subtracting it from savings too would double-count it and
 * push every EPF household's FIRE date years out. See the identity locks in `derive.spec.ts`.
 *
 * WHERE THE PF NUMBER COMES FROM — THE ONE DESIGN DECISION IN THIS FILE.
 *
 * PF is read from the household's EXISTING `EPF_VPF` investment rows, not recomputed from
 * a percentage of basic. That is deliberate and it is what makes this change provably
 * zero-movement:
 *
 *   - Those rows are the EXACT rupees the corpus already receives (the store's
 *     `autoFlowSalaryToEPF` writes them, and `derive()` grows the corpus from them). So
 *     the identity `monthlyTakeHome × 12 === income − tax − PF − professionalTax` holds
 *     BY CONSTRUCTION — the money leaving the payslip and the money entering the corpus
 *     are the same number read from the same place.
 *   - Those rows are themselves written off the ONE basic base (`resolveBasicAnnual`, gh #218
 *     PR B): the store's `autoFlowSalaryToEPF`, the quick path's `autoEpfInvestment` and the
 *     investment form's EPF hint all call `statutoryPfFor`, so there is no second basic base for
 *     the payslip and the corpus to disagree about.
 *   - No EPF row ⇒ PF is zero for that earner. Nothing is being auto-flowed, so nothing is
 *     leaving their payslip, and the figure honestly collapses to `gross − tax`.
 *
 * KNOWN LIMIT — MULTIPLE EPF ROWS PER EARNER (recorded as a finding, not fixed here). An earner
 * can own more than one `EPF_VPF` row: `InvestmentForm.vue` lets a user add one by hand, and the
 * store's `autoFlowSalaryToEPF` dedupes only against the row IT created. Every such row is summed
 * here. That is right for a genuine live second contribution, but a DORMANT row — a previous
 * employer's EPF balance carried over with a stale non-zero `monthlyContribution` — would
 * over-deduct take-home. The error is CONSERVATIVE (cash reads lower than reality, never higher),
 * and the same rows are what the corpus grows from, so the payslip and the corpus stay consistent
 * with each other. Distinguishing live from dormant needs a per-row "still contributing" flag on
 * the investment model; that is a separate change.
 *
 * PROFESSIONAL TAX: a flat ₹2,500 per earner per year. It is a STATE levy, so the exact
 * slab varies (Maharashtra ₹2,500/yr, Karnataka ₹2,400/yr, and a few states levy none),
 * but Article 276(2) of the Constitution CAPS it at ₹2,500 per person per year in every
 * state — so the constitutional ceiling is used as the one national constant rather than
 * modelling 20-odd state schedules for a ₹208/month line. It errs by at most ₹208/month,
 * in the conservative (lower take-home) direction. This is the ONLY term in this change
 * that is not already inside an existing row, and therefore the only one that can move a
 * downstream figure at all (the solver ceiling, by ≤ ₹208/earner/month).
 */
import type { Household, Investment, Member } from "@/types/household";
import { DEFAULT_BASIC_PERCENT_OF_CTC, basicAnnualFromPercent } from "./salary-percent";

/** Statutory EPF rate on Basic+DA, both the employee and the employer leg (EPF Act, Sch. IV). */
export const EPF_STATUTORY_RATE = 0.12;

/**
 * Professional tax — the Article 276(2) constitutional ceiling, ₹2,500 per person per year.
 * Used as a single national constant in place of 20-odd state schedules (see file header).
 */
export const PROFESSIONAL_TAX_ANNUAL_PER_EARNER = 2_500;

export interface SalaryLike {
  annualCTC?: number;
  basicAnnual?: number;
  vpfTopUpPercent?: number;
}

const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);

/**
 * Unrecorded-basic fallbacks, one per direction of error. Both are "conservative" for their consumer:
 * - EPF/PF reads 50% of CTC (Code on Wages 2019 "wages" floor): more PF = less take-home.
 * - The 80CCD(2) cap reads 40% of CTC: the 50% "wages" floor is a labour-law definition, not the
 *   payslip Basic+DA the tax cap is written on, and many CTCs carry basic near 40%; a lower basic
 *   means a lower deduction cap, so tax is never understated.
 */
export const EPF_FALLBACK_BASIC_PERCENT_OF_CTC = DEFAULT_BASIC_PERCENT_OF_CTC;
export const NPS_CAP_FALLBACK_BASIC_PERCENT_OF_CTC = 40;

/**
 * The ONE answer to "what is this earner's annual Basic+DA?" — the user's stored figure when
 * present, else the law-grounded 50%-of-CTC default (Code on Wages 2019; see
 * `salary-percent.ts`). The EPF auto-flow (`statutoryPfFor`) and the quick path read it here;
 * the 80CCD(2) employer-NPS cap reads `basicForNpsCap` (lower fallback, see the constants above).
 * gh #218 PR B removed the three local `0.4 × CTC` copies that disagreed with the salary form.
 *
 * Gratuity (`gratuity.ts`) deliberately does NOT use this: gratuity is a corpus ADDITION, so its
 * unrecorded-basic estimate stays at a conservative 35% of CTC (a higher basic would inflate the
 * corpus — the optimistic direction).
 */
export function resolveBasicAnnual(salary: SalaryLike | undefined | null): number {
  const stored = num(salary?.basicAnnual);
  if (stored > 0) return stored;
  const ctc = num(salary?.annualCTC);
  if (ctc <= 0) return 0;
  return basicAnnualFromPercent(ctc, EPF_FALLBACK_BASIC_PERCENT_OF_CTC);
}

/**
 * Basic+DA for the 80CCD(2) employer-NPS cap ONLY: the user's stored basic when present, else
 * 40% of CTC (`NPS_CAP_FALLBACK_BASIC_PERCENT_OF_CTC`) — the lower basic, so the lower cap.
 */
export function basicForNpsCap(salary: SalaryLike | undefined | null): number {
  const stored = num(salary?.basicAnnual);
  if (stored > 0) return stored;
  const ctc = num(salary?.annualCTC);
  if (ctc <= 0) return 0;
  return basicAnnualFromPercent(ctc, NPS_CAP_FALLBACK_BASIC_PERCENT_OF_CTC);
}

export interface StatutoryPf {
  /** 12% of basic — the employee's own mandatory leg. */
  employeePF: number;
  /** The voluntary top-up, as a % of the employee leg (`vpfTopUpPercent`). */
  vpf: number;
  /** 12% of basic — the employer's matching leg, funded from inside CTC. */
  employerPF: number;
}

/** The three annual PF legs for one earner, all off the ONE resolved basic. */
export function statutoryPfFor(salary: SalaryLike | undefined | null): StatutoryPf {
  const basic = resolveBasicAnnual(salary);
  if (basic <= 0) return { employeePF: 0, vpf: 0, employerPF: 0 };
  const employeePF = basic * EPF_STATUTORY_RATE;
  const topUp = num(salary?.vpfTopUpPercent) / 100;
  return { employeePF, vpf: employeePF * topUp, employerPF: basic * EPF_STATUTORY_RATE };
}

/**
 * The part of each EPF row that the employee pays (PF plus VPF). The row carries the employer's
 * share too, which is not the employee's 80C. A row with no salary behind it is taken as half
 * each, the statutory split; a row labelled as VPF alone is all the employee's.
 */
export function ownPfAnnual(investments: Investment[], members: Member[]): number {
  const total = investments
    .filter((i) => i.type === "EPF_VPF")
    .reduce((sum, i) => {
      const label = i.label ?? "";
      if (/vpf/i.test(label) && !/epf/i.test(label)) return sum + (i.monthlyContribution ?? 0) * 12;
      const salary = members.find((m) => m.id === i.ownerId)?.salary;
      // "No PF" switched on in a draft salary, before the saved row is removed.
      if (salary?.hasEpf === false && i.autoFlowSource) return sum;
      const pf = statutoryPfFor(salary);
      const own = pf.employeePF + pf.vpf;
      const share = own > 0 ? own / (own + pf.employerPF) : 0.5;
      return sum + (i.monthlyContribution ?? 0) * 12 * share;
    }, 0);
  return Math.round(total);
}

/** The employer's PF share a year, which sits inside CTC; 0 for an earner with no PF. */
export function employerPfOf(salary: (SalaryLike & { hasEpf?: boolean }) | undefined | null): number {
  return salary?.hasEpf === false ? 0 : statutoryPfFor(salary).employerPF;
}

/**
 * The employer's PF that is both tax-free and really taken out of pay: never more than the
 * employer's part of the earner's own PF rows, so money counted as spendable stays taxed.
 */
export function employerPfInPay(
  salary: (SalaryLike & { hasEpf?: boolean }) | undefined | null,
  annualPfFromRows: number,
): number {
  const pf = statutoryPfFor(salary);
  const total = pf.employeePF + pf.vpf + pf.employerPF;
  if (total <= 0) return 0;
  return Math.min(employerPfOf(salary), Math.round((annualPfFromRows * pf.employerPF) / total));
}

/** The whole monthly EPF·VPF contribution an EPF row carries for this earner (₹, rounded). */
export function monthlyEpfContributionFor(salary: SalaryLike | undefined | null): number {
  const { employeePF, vpf, employerPF } = statutoryPfFor(salary);
  return Math.round((employeePF + vpf + employerPF) / 12);
}

/**
 * The auto-flow's monthly EPF figure under the RETIRED pre-#218 rule (basic = 40% of CTC, the
 * user's own basic ignored). Used only to RECOGNISE rows that rule wrote; never to write one.
 */
function retiredMonthlyEpfContribution(salary: SalaryLike | undefined | null): number {
  const ctc = num(salary?.annualCTC);
  if (ctc <= 0) return 0;
  const basic = ctc * 0.4;
  const topUp = num(salary?.vpfTopUpPercent) / 100;
  return Math.round((basic * EPF_STATUTORY_RATE * (1 + topUp) + basic * EPF_STATUTORY_RATE) / 12);
}

/**
 * Migration-on-hydrate (gh #218 PR B): re-derive each earner's auto-flowed EPF row with the
 * current rule (`monthlyEpfContributionFor`). The row is the one the auto-flow owns (the FIRST
 * EPF_VPF row for that member, same as `autoFlowSalaryToEPF`'s dedupe). A user edit is detected by
 * VALUE: the row is rewritten only when its contribution equals, to the rupee, what the retired
 * 40% rule would have written for that member's current salary; any other amount is the user's
 * and is left alone. Idempotent: a rewritten row no longer matches the retired figure. Mutates
 * `investments` in place; returns how many rows it rewrote.
 */
export function reDeriveRetiredAutoEpfRows(
  members: Household["members"],
  investments: Investment[],
): number {
  let rewritten = 0;
  for (const m of members) {
    if (m.role !== "ADULT" || !m.salary?.annualCTC || m.salary.hasEpf === false) continue;
    const row = investments.find((i) => i.type === "EPF_VPF" && i.ownerId === m.id);
    if (!row) continue;
    const current = monthlyEpfContributionFor(m.salary);
    if (row.monthlyContribution === retiredMonthlyEpfContribution(m.salary) && row.monthlyContribution !== current) {
      row.monthlyContribution = current;
      rewritten++;
    }
  }
  return rewritten;
}

/**
 * The annual PF outflow for one earner, read from the EPF_VPF investment rows they own.
 *
 * This is the SAME money the corpus receives — `derive()` grows the portfolio from these
 * very rows — so deducting it from take-home cannot disagree with what is credited. The
 * row's `monthlyContribution` is the whole contribution (the store's auto-flow writes
 * employee + VPF + employer as one figure; the row carries no leg breakdown), and the
 * whole of it is money the employee never sees in their bank account.
 *
 * EPF is always member-owned — there is no "Joint" EPF — so a member lens scopes cleanly
 * by `ownerId`. Pass `memberId: null` for the whole household.
 */
export function pfFromInvestmentRows(
  household: Pick<Household, "investments"> | undefined | null,
  memberId: string | null,
): number {
  return pfFromRows(household?.investments, memberId);
}

/**
 * The same read, over a row array the caller has ALREADY scoped (`derive.ts` works from
 * `scopeInvestments`, which the member lens has filtered). One body serves both entry points so
 * the EPF filter is never re-implemented at a call site.
 */
export function pfFromRows(
  rows: readonly Investment[] | undefined | null,
  memberId: string | null = null,
): number {
  if (!rows) return 0;
  return rows
    .filter((i) => i.type === "EPF_VPF" && (memberId == null || i.ownerId === memberId))
    .reduce((sum, i) => sum + num(i.monthlyContribution) * 12, 0);
}

/** Employer NPS payments a year of the salaried members given. */
export function employerNpsOf(
  members: ReadonlyArray<{ salary?: { annualCTC?: number; employerNpsAnnual?: number } }>,
): number {
  return members
    .filter((m) => (m.salary?.annualCTC ?? 0) > 0)
    .reduce((sum, m) => sum + num(m.salary?.employerNpsAnnual), 0);
}

export interface NetCashSalaryInput {
  /** Total gross for the scope being reported (one earner, or the household). */
  annualCTC: number;
  /** Annual PF outflow for that same scope — from `pfFromInvestmentRows`. */
  annualPf: number;
  /** Income tax for that scope (already computed by `tax.ts`). */
  annualTax: number;
  /**
   * The employer's NPS payment for that scope, from `employerNpsOf`. It is inside the CTC but is
   * paid into the pension account, so it never reaches the bank. It stays counted as saving.
   */
  annualEmployerNps?: number;
  /** Professional tax for that scope — `PROFESSIONAL_TAX_ANNUAL_PER_EARNER × earners`. */
  professionalTax: number;
}

/**
 * Gross − PF − income tax − professional tax, floored at zero.
 *
 * `annualCTC` here is whatever gross the caller is reporting on: for `derive.ts` that is
 * `annualIncome.total` (salary + business + other income), because the tax figure covers
 * all of it; PF only ever arises from salary, so a household with no EPF row simply has
 * zero PF and the figure collapses to the old `gross − tax`.
 */
export function netCashSalary(input: NetCashSalaryInput): { annual: number; monthly: number } {
  const annual = Math.max(
    0,
    num(input.annualCTC) -
      num(input.annualPf) -
      num(input.annualEmployerNps) -
      num(input.annualTax) -
      num(input.professionalTax),
  );
  return { annual, monthly: Math.round(annual / 12) };
}
