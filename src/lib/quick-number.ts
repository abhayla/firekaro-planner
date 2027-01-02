/**
 * T-378 (QN-1) — turn the ten `/quick` answers into REAL household data.
 *
 * The 5W principle-2 rule and the storage invariant both say the same thing: the express path may
 * NOT keep a private side-store of answers. Everything the user tells us becomes the same members /
 * investments / liabilities / expense lines the seven-step wizard would have produced, so the
 * dashboard, the Goals screen and `/api/planner/household` all agree by construction (rule 26).
 *
 * PURE: takes a Household, returns a NEW Household. The page calls `store.replaceAll()` and then the
 * store's own auto-flow runners — which regenerate the very rows this module writes (same ids, same
 * shape), so running them twice is a no-op rather than a duplicate.
 *
 * THE ONE NON-OBVIOUS DECISION — why we solve for a salary instead of just storing the answer.
 * `derive()` grows the corpus from the household SAVINGS RESIDUAL (income − tax − expenses), NOT
 * from `investments[].monthlyContribution` (gh #11 fixed a ~10× double-count by making that field
 * display-only). So "I invest ₹1.75 L a month" only reaches the FIRE number if the recorded income
 * leaves exactly that much after tax and spending. We therefore bisect on the salary CTC — through
 * the real `derive()` kernel, never a parallel formula — until the residual equals what the user
 * said they actually invest. The alternative (store their take-home answer verbatim) would make the
 * plan assume every unspent rupee is invested: for the reference household that is ₹2.2 L/month
 * against ₹1.75 L actually invested — a 26% optimism error in the pace, which is precisely the
 * failure mode the honesty mandate exists to prevent.
 */
import { previewEarnerTakeHome } from "@/lib/tax-deductions";
import type { Assumptions } from "@/types/assumptions";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type {
  EducationStage,
  Household,
  Investment,
  Liability,
  Member,
  PlannedFutureLine,
  RecurringExpenseLine,
} from "@/types/household";
import type { QuickAnswers, QuickAnswersDraft } from "@/types/quick-number";
import { emptyQuickAnswers } from "@/types/quick-number";
import { derive } from "@/lib/derive";
import { outstandingPrincipalFromEMI } from "@/lib/amortization";
import { monthlyEpfContributionFor } from "@/lib/salary-cash";

/** Every row the quick path owns carries this id prefix — that is what makes a re-run idempotent. */
export const QUICK_ID_PREFIX = "quick-";
export const QUICK_INVESTMENT_LABEL = "Investments (quick estimate)";
/** The label before PF was taken out of the investing: how such a saved plan is recognised. */
export const QUICK_INVESTMENT_LABEL_BEFORE_PF_FIX = "All investments (quick estimate)";
/**
 * gh #169 — the debt/locked slice the user carved out of card 4's corpus (EPF/PPF/NPS/FD money).
 * Booked as `PPF` — the most CONSERVATIVE of the four instruments the question names: `PPF`
 * classifies as debt-return (7.1%, the lowest of debt/EPF/PPF in the research defaults) AND as
 * locked (`accessibilityClass: "ppf"`) for the accessible-money bridge, unlike `FD` (liquid) or
 * `EPF_VPF`/`NPS` (return closer to 8.25%). Without an `openingYear` the accessibility layer falls
 * back to "locked until 60" — also the conservative direction (never assumed spendable early).
 */
export const QUICK_DEBT_INVESTMENT_LABEL = "PF / PPF / NPS (quick estimate)";
export const QUICK_DEPOSIT_INVESTMENT_LABEL = "FDs and deposits (quick estimate)";
/** The label while FDs were still booked with PF and PPF: how such a saved plan is recognised. */
export const QUICK_DEBT_LABEL_WITH_DEPOSITS = "PF / PPF / NPS / FDs (quick estimate)";
/** Ages the goal timings come from (transcript: education at 18, weddings "at the age of 30"). */
export const EDUCATION_AT_AGE = 18;
export const POSTGRAD_AT_AGE = 22;
export const WEDDING_AT_AGE = 30;
/** Bisection budget for the salary solve — the residual is monotone in CTC. */
const SALARY_SOLVE_ITERATIONS = 44;
const SALARY_SOLVE_TOLERANCE = 500; // rupees of ANNUAL CTC — this brackets `hi - lo`, not a monthly figure

export interface ApplyQuickAnswersOptions {
  /** Needed because the salary solve runs the real kernel. Defaults to the research defaults. */
  assumptions?: Assumptions;
  /** Injectable clock so every date the mapping derives is deterministic in tests. */
  now?: Date;
  /** `ui.quick.createdIds` from a previous run — those rows are replaced, never duplicated. */
  previousCreatedIds?: string[];
  /**
   * Set false for the intake screen's live "so far…" preview, which only needs the FIRE NUMBER
   * (income-independent). The salary bisection is ~60 kernel runs and has no business firing on
   * every keystroke; the real submit always runs it.
   */
  solveSalary?: boolean;
}

export interface ApplyQuickAnswersResult {
  household: Household;
  /** Ids of every row this run owns — persisted into `ui.quick.createdIds`. */
  createdIds: string[];
  /** The CTC the solve landed on (0 when there was nothing to anchor on). */
  salaryAnnualCTC: number;
  /** What `derive()` actually reports as the monthly contribution for the returned household. */
  solvedContributionMonthly: number;
  /**
   * Take-home minus (spend + EMI + investing), Rs/month. Positive = spending the user did not
   * itemise, recorded as a visible expense line. Negative = the three answers cannot all be true.
   * With `spendFixed` it is money neither spent nor invested, and no line is written.
   */
  unaccountedMonthly: number;
}

const n = (v: number | undefined | null): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;

/**
 * Ages are the one input `n()` cannot guard: a cleared field yields 0, and an anchor age of 0 hands
 * the kernel a 50-year runway for a 42-year-old. Clamp to the same bounds `quickAnswersSchema`
 * declares, so an empty or absurd field degrades to a sane default instead of a fantasy plan.
 */
function clampAge(value: number | undefined, lo: number, hi: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(hi, Math.max(lo, Math.round(value)));
}

/** Why the ages typed cannot be used, or "" when they can. A cleared box arrives as "". */
export function quickAgeProblem(age: unknown, targetAge: unknown): string {
  const within = (v: unknown, lo: number, hi: number) => typeof v === "number" && v >= lo && v <= hi;
  if (!within(age, 18, 80)) return "Give your age, from 18 to 80. Every figure depends on it.";
  if (!within(targetAge, 40, 75)) return "Give the age you want to retire at, from 40 to 75.";
  return "";
}

/** Jan-1 birthday keeps the derived age exact for every day of the year. */
function birthDateFor(age: number, now: Date): string {
  const year = now.getFullYear() - Math.max(0, Math.round(age));
  return `${year}-01-01`;
}

export function educationStageForAge(age: number): EducationStage {
  if (age < 5) return "Preschool";
  if (age <= 10) return "Primary";
  if (age <= 17) return "Secondary";
  return "College";
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/**
 * Mirror of `useHouseholdStore().autoFlowEMIToRecurring` for the liabilities this module creates.
 * Same id scheme (`auto-loan-<liabilityId>`) and same `source`, so when the store runs its own
 * auto-flow after `replaceAll` it rebuilds an identical line instead of adding a second one.
 */
function autoLoanRecurringLine(loan: Liability): RecurringExpenseLine {
  return {
    id: `auto-loan-${loan.id}`,
    label: `EMI — ${loan.name}`,
    amount: loan.monthlyEMI,
    frequency: "M",
    source: "auto-loan",
    sourceRefId: loan.id,
    endYear: loan.derivedEndYear ?? undefined,
    // Mirrors the store's `autoFlowOwnerId(l.ownerId)` — writing "Household" here made this line
    // disagree with the one the store rebuilds a moment later (code-review LOW).
    ownerId: loan.ownerId,
  };
}

/**
 * Mirror of the store's salary→EPF auto-flow (12% of `resolveBasicAnnual`, both sides).
 *
 * `hasEpf=false` (#223) is the quick path's own gate — a no-PF employee gets no EPF row, so the
 * fallback take-home solve below has nothing to invent PF against. Defaults true: this mirrors the
 * store's `autoFlowSalaryToEPF`, which has never asked and always assumed EPF for any earner.
 */
function autoEpfInvestment(member: Member, hasEpf = true): Investment | null {
  if (!hasEpf) return null;
  const ctc = n(member.salary?.annualCTC);
  if (!ctc) return null;
  // gh #218 PR B — the SAME basic base the store's `autoFlowSalaryToEPF` uses; after
  // `replaceAll()` the store re-runs the auto-flow over this very row, so a different base here
  // would be silently overwritten by a different number.
  const monthly = monthlyEpfContributionFor(member.salary);
  return {
    id: `${QUICK_ID_PREFIX}epf-${member.id}`,
    type: "EPF_VPF",
    label: "EPF",
    value: 0,
    monthlyContribution: monthly,
    ownerId: member.id,
    // #223 round 2 — marks this as an auto-created row using the SAME convention the store's
    // `autoFlowSalaryToEPF` uses, so a later Profile/Salary-form save (which reads `salary.hasEpf`
    // off this same member) can find and remove it if the answer is later flipped to "no".
    autoFlowSource: true,
  };
}

/**
 * Bisect the salary CTC until `predicate(derive(...))` first turns true. Monotone by construction:
 * more CTC ⇒ more take-home ⇒ more residual. Returns the SMALLEST qualifying CTC rounded DOWN to
 * the nearest ₹1,000, so the recorded pace can only ever be a touch under what the user claimed —
 * never over it.
 */
function solveSalary(
  base: Household,
  memberId: string,
  assumptions: Assumptions,
  target: number,
  read: (k: ReturnType<typeof deriveOnce>) => number,
  hasEpf = true,
): { ctc: number; value: number; reachable: boolean } {
  const withCtc = (ctc: number) => {
    const hh = clone(base);
    const member = hh.members.find((m) => m.id === memberId);
    if (member) {
      member.salary = {
        ...(member.salary ?? { hikePercent: 0 }),
        annualCTC: ctc,
        hikePercent: 0,
        hasEpf,
      };
      const epf = autoEpfInvestment(member, hasEpf);
      hh.investments = hh.investments.filter((i) => i.id !== `${QUICK_ID_PREFIX}epf-${memberId}`);
      if (epf) hh.investments.push(epf);
    }
    return hh;
  };
  const at = (ctc: number) => read(deriveOnce(withCtc(ctc), assumptions));

  let lo = 0;
  let hi = Math.max(target * 12 * 2, 1_000_000);
  for (let expand = 0; expand < 10 && at(hi) < target; expand += 1) hi *= 2;
  // Unreachable: report it instead of persisting a fabricated Rs100 Cr salary as the user's income.
  if (at(hi) < target) return { ctc: 0, value: at(hi), reachable: false };

  for (let i = 0; i < SALARY_SOLVE_ITERATIONS && hi - lo > SALARY_SOLVE_TOLERANCE; i += 1) {
    const mid = (lo + hi) / 2;
    if (at(mid) >= target) hi = mid;
    else lo = mid;
  }
  const ctc = Math.floor(hi / 1000) * 1000;
  return { ctc, value: at(ctc), reachable: true };
}

function deriveOnce(hh: Household, assumptions: Assumptions) {
  return derive(hh, assumptions, {
    isFamilyView: false,
    viewingMemberId: null,
    currentFY: currentFinancialYearLabel(),
  });
}

/** Local FY label — the lens only needs a well-formed year, and this keeps the module store-free. */
function currentFinancialYearLabel(now: Date = new Date()): string {
  const y = now.getFullYear();
  const start = now.getMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

const monthlyOf = (r: RecurringExpenseLine) =>
  n(r.amount) / (r.frequency === "A" ? 12 : r.frequency === "Q" ? 3 : 1);

/** The spending line for take-home that the answers do not account for. */
export const QUICK_UNACCOUNTED_ID = `${QUICK_ID_PREFIX}unaccounted-net`;

/** Take-home pay to PF, by the figures that decide it: one salary solve per pair. */
const pfForTakeHome = new Map<string, number>();

/**
 * The PF cut from pay, worked out from the typed take-home. Zero when there is no PF or no
 * take-home.
 */
export function quickPfFromPay(
  answers: Pick<QuickAnswers, "income" | "sip" | "hasEpf"> | QuickAnswersDraft,
  assumptions: Assumptions,
  household: Household,
): number {
  const income = n(answers.income);
  if (answers.hasEpf === false || !(income > 0)) return 0;
  const others = household.members.filter((m) => m.id !== `${QUICK_ID_PREFIX}self`).map((m) => m.salary?.annualCTC ?? 0);
  const key = `${income}|${currentFinancialYearLabel()}|${others.join(",")}`;
  let pf = pfForTakeHome.get(key);
  if (pf === undefined) {
    // Before the answers are saved there is no one to pay yet: solve on a stand-in.
    const memberId = `${QUICK_ID_PREFIX}self`;
    const base = clone(household);
    // Saving the answers writes this salary afresh, so solve without anything added to it since.
    delete base.members.find((m) => m.id === memberId)?.salary;
    if (!base.members.some((m) => m.id === memberId)) {
      base.members.push({
        id: memberId,
        name: "You",
        dateOfBirth: birthDateFor(35, new Date()),
        role: "ADULT",
        targetRetirementAge: 50,
        city: "Metro",
        health: "Healthy",
        riskAppetite: "Moderate",
        marital: "Single",
      });
    }
    const byPay = solveSalary(base, memberId, assumptions, income, (k) => k.monthlyTakeHome, true);
    pf = byPay.reachable ? monthlyEpfContributionFor({ annualCTC: byPay.ctc }) : 0;
    pfForTakeHome.set(key, pf);
  }
  return pf;
}

export interface PartnerPayCarve {
  selfId: string;
  selfName: string;
  fromCTC: number;
  toCTC: number;
  /** The first person's salary as it would be saved; amounts inside it shrink with the total. */
  toSalary: NonNullable<Member["salary"]>;
  /** The quick investing lines, restated so the two PFs and they still add to what was typed. */
  lines: { id: string; monthlyContribution: number }[];
  /** The take-home not accounted for, restated. No id: there was none, and there is now. */
  leftover: { id: string | null; amount: number } | null;
  /** The same restatement where the money is recorded as not invested instead. */
  notInvestedMonthly: number | null;
}

/**
 * The quick calculator books the household's take-home as the first person's salary, so a
 * partner's salary typed later may already be in it. This is what the first person's salary
 * becomes if it is; whether it is, only the user can say. Null when it cannot be: no such salary,
 * the partner already has pay, or the partner's pay is too large to be inside it.
 */
export function partnerPayCarve(
  household: Household,
  partnerId: string,
  partnerSalary: NonNullable<Member["salary"]>,
): PartnerPayCarve | null {
  const selfId = `${QUICK_ID_PREFIX}self`;
  const self = household.members.find((m) => m.id === selfId);
  const partner = household.members.find((m) => m.id === partnerId);
  const fromCTC = n(self?.salary?.annualCTC);
  if (!self || !partner || partnerId !== `${QUICK_ID_PREFIX}spouse` || !(fromCTC > 0)) return null;
  if (n(partner.salary?.annualCTC) > 0 || !(n(partnerSalary.annualCTC) > 0)) return null;

  const hasEpf = self.salary?.hasEpf ?? true;
  // The payslip figure the salary card shows: cheap enough to work out as the user types.
  // The card reads PF from the saved row, so the row is restated for the pay being tried.
  const takeHome = (member: Member, salary: NonNullable<Member["salary"]>) => {
    const row = autoEpfInvestment({ ...member, salary }, salary.hasEpf ?? true);
    const investments = [
      ...household.investments.filter((i) => !(i.type === "EPF_VPF" && i.ownerId === member.id)),
      ...(row ? [row] : []),
    ];
    return (
      previewEarnerTakeHome({ ...household, investments }, member, currentFinancialYearLabel(), salary)
        ?.takeHome ?? 0
    );
  };
  const own = self.salary!;
  const at = (ctc: number): NonNullable<Member["salary"]> => ({
    ...own,
    annualCTC: ctc,
    ...(own.basicAnnual ? { basicAnnual: Math.round((own.basicAnnual * ctc) / fromCTC) } : {}),
    ...(own.employerNpsAnnual
      ? { employerNpsAnnual: Math.round((own.employerNpsAnnual * ctc) / fromCTC) }
      : {}),
  });
  const target = takeHome(self, own) - takeHome(partner, partnerSalary);
  if (!(target > 0)) return null;
  let lo = 0;
  let hi = fromCTC;
  while (hi - lo > SALARY_SOLVE_TOLERANCE) {
    const mid = (lo + hi) / 2;
    if (takeHome(self, at(mid)) >= target) hi = mid;
    else lo = mid;
  }
  const toCTC = Math.floor(hi / 1000) * 1000;
  if (!(toCTC > 0) || toCTC >= fromCTC) return null;
  const partnerPf =
    partnerSalary.hasEpf === false ? 0 : monthlyEpfContributionFor(partnerSalary);

  const pfBefore = hasEpf ? monthlyEpfContributionFor(self.salary) : 0;
  const pfAfter = (hasEpf ? monthlyEpfContributionFor(at(toCTC)) : 0) + partnerPf;
  const leak = household.expenses.recurring.find((r) => r.id === QUICK_UNACCOUNTED_ID);
  const kept = household.expenses.notInvestedMonthly;
  // The quick calculator splits the typed investing between the two of them.
  const rows = [selfId, partnerId].flatMap(
    (owner) => household.investments.find((i) => i.id === `${QUICK_ID_PREFIX}inv-${owner}`) ?? [],
  );
  // Less PF in all: the difference is now paid from the bank. More: the bank stops paying it,
  // from one line and then the other, unless all that is left over is invested anyway.
  let change = pfBefore - pfAfter;
  if (change < 0 && kept === 0) change = 0;
  let moved = 0;
  const lines = rows.map((row) => {
    const before = n(row.monthlyContribution);
    const after = Math.max(0, Math.round(before + change));
    change -= after - before;
    moved += after - before;
    return { id: row.id, monthlyContribution: after };
  });
  // What the bank stops paying into investing is left over, whether or not a line said so yet.
  const leftover = leak
    ? { id: leak.id, amount: Math.max(0, Math.round(n(leak.amount) - moved)) }
    : moved < 0 && !n(kept)
      ? { id: null, amount: -moved }
      : null;
  return {
    selfId,
    selfName: self.name,
    fromCTC,
    toCTC,
    toSalary: at(toCTC),
    lines,
    leftover,
    notInvestedMonthly: n(kept) > 0 ? Math.max(0, Math.round(n(kept) - moved)) : null,
  };
}

/** Whether someone besides the first person now has pay of their own: one take-home cannot hold it. */
export function quickPlanHasPartnerPay(household: Household): boolean {
  const self = `${QUICK_ID_PREFIX}self`;
  return (
    household.members.some((m) => m.id === self) &&
    household.members.some((m) => m.id !== self && n(m.salary?.annualCTC) > 0)
  );
}

/** The part of "monthly investing, PF included" that is PF cut from pay. */
export function quickPfInSip(
  answers: Pick<QuickAnswers, "income" | "sip" | "hasEpf"> | QuickAnswersDraft,
  assumptions: Assumptions,
  household: Household,
): number {
  const sip = n(answers.sip);
  return sip > 0 ? Math.min(sip, quickPfFromPay(answers, assumptions, household)) : 0;
}

/** The two shares as they are booked: FDs first, then PF, PPF and NPS from what is left. */
export function quickShares(answers: Pick<QuickAnswers, "debtSharePercent" | "depositSharePercent">): {
  debt: number;
  deposits: number;
} {
  const deposits = Math.min(100, Math.max(0, n(answers.depositSharePercent)));
  return { deposits, debt: Math.min(100 - deposits, Math.max(0, n(answers.debtSharePercent))) };
}

export function applyQuickAnswers(
  household: Household,
  answers: QuickAnswers,
  options: ApplyQuickAnswersOptions = {},
): ApplyQuickAnswersResult {
  const assumptions = options.assumptions ?? DEFAULT_ASSUMPTIONS;
  const now = options.now ?? new Date();
  const year = now.getFullYear();
  const previous = new Set(options.previousCreatedIds ?? []);

  const hh = clone(household);
  const age = clampAge(answers.age, 18, 80, 35);
  const targetAge = Math.max(age + 1, clampAge(answers.targetAge, 40, 75, 50));

  // ---- 1. clear out whatever a previous quick run owned (never duplicate) ----
  const isOurs = (id: string) => id.startsWith(QUICK_ID_PREFIX) || previous.has(id);
  const removedMemberIds = new Set(hh.members.filter((m) => isOurs(m.id)).map((m) => m.id));
  hh.members = hh.members.filter((m) => !isOurs(m.id));
  // Only the rows THIS module created are reclaimed. An earlier version also dropped anything
  // owned by a removed member — but `quick-self` is re-created with the same id below, so that
  // clause silently deleted every investment the user had since added by hand in the full planner
  // (code-review H3). The id-prefix + `quickSource` clauses already cover everything we own.
  hh.investments = hh.investments.filter((i) => !isOurs(i.id) && i.quickSource !== true);
  const removedLoanIds = new Set(hh.liabilities.filter((l) => isOurs(l.id)).map((l) => l.id));
  hh.liabilities = hh.liabilities.filter((l) => !isOurs(l.id));
  hh.expenses.plannedFuture = hh.expenses.plannedFuture.filter((p) => !isOurs(p.id));
  hh.expenses.recurring = hh.expenses.recurring.filter(
    (r) => !isOurs(r.id) && !(r.sourceRefId != null && removedLoanIds.has(r.sourceRefId)),
  );

  // Zero is the user's "I invest it" on the Expenses page: re-saving keeps that choice.
  const investsRest = answers.spendFixed === true && hh.expenses.notInvestedMonthly === 0;
  delete hh.expenses.notInvestedMonthly;
  if (investsRest) hh.expenses.notInvestedMonthly = 0;

  const createdIds: string[] = [];
  const track = <T extends { id: string }>(row: T): T => {
    createdIds.push(row.id);
    return row;
  };

  // ---- 2. people ----
  const selfId = `${QUICK_ID_PREFIX}self`;
  const self: Member = {
    id: selfId,
    name: "You",
    dateOfBirth: birthDateFor(age, now),
    role: "ADULT",
    targetRetirementAge: targetAge,
    city: "Metro",
    health: "Healthy",
    riskAppetite: "Moderate",
    marital: answers.includeSpouse ? "Married" : "Single",
  };
  hh.members.push(track(self));

  let spouse: Member | null = null;
  if (answers.includeSpouse) {
    // The express path never asks the spouse's age — assuming the user's own keeps it to ten
    // cards, and the spouse card says so out loud ("we'll assume they're your age").
    spouse = {
      id: `${QUICK_ID_PREFIX}spouse`,
      name: "Spouse",
      dateOfBirth: birthDateFor(age, now),
      role: "ADULT",
      targetRetirementAge: targetAge,
      city: "Metro",
      health: "Healthy",
      riskAppetite: "Moderate",
      marital: "Married",
    };
    hh.members.push(track(spouse));
  }

  const kidCount = Math.max(0, Math.round(n(answers.kids)));
  const kidAge = Math.max(0, Math.round(n(answers.kidsAge)));
  for (let k = 0; k < kidCount; k += 1) {
    const kid: Member = {
        id: `${QUICK_ID_PREFIX}kid-${k + 1}`,
        name: `Child ${k + 1}`,
        dateOfBirth: birthDateFor(kidAge, now),
        role: "DEPENDENT",
        city: "Metro",
        health: "Healthy",
        riskAppetite: "Moderate",
        marital: "Single",
        educationStage: educationStageForAge(kidAge),
    };
    hh.members.push(track(kid));
  }
  hh.setupMode = answers.includeSpouse
    ? kidCount > 0
      ? "Couple+Children"
      : "Couple"
    : "Solo";

  // ---- 3. investments — ONE equity line (+ one debt/locked line, gh #169) per adult ----
  const quickInvestment = (owner: Member, value: number, monthly: number): Investment => ({
    id: `${QUICK_ID_PREFIX}inv-${owner.id}`,
    // MutualFunds is the equity-classified catch-all (investment-traits.ts); the full planner is
    // where a real portfolio gets split into its actual instruments.
    type: "MutualFunds",
    label: QUICK_INVESTMENT_LABEL,
    value,
    monthlyContribution: monthly,
    ownerId: owner.id,
    quickSource: true,
  });
  // gh #169 — the stated PF/PPF/NPS/FD share of the SAME corpus, booked as its own PPF-classed
  // line so `blendPortfolioReturn` and the accessible-money bridge see the real mix instead of
  // 100% equity at 12%. The SIP goes entirely to the equity line (monthlyContribution: 0 here) —
  // card 5 never asked which slice the monthly investing lands in, so splitting it would invent a
  // number we were not told; the copy says so (`quickPortfolioCaveat()`).
  // A plan from before FDs were asked keeps its label until that question is answered.
  const depositsUnasked =
    answers.depositSharePercent === undefined && n(answers.debtSharePercent) > 0;
  const quickDebtInvestment = (owner: Member, value: number): Investment => ({
    id: `${QUICK_ID_PREFIX}debt-${owner.id}`,
    type: "PPF",
    label: depositsUnasked ? QUICK_DEBT_LABEL_WITH_DEPOSITS : QUICK_DEBT_INVESTMENT_LABEL,
    value,
    monthlyContribution: 0,
    ownerId: owner.id,
    quickSource: true,
  });
  // A deposit is money in the bank: taxed every year and open before 60, so never booked as PPF.
  const quickDepositInvestment = (owner: Member, value: number): Investment => ({
    id: `${QUICK_ID_PREFIX}fd-${owner.id}`,
    type: "FD",
    label: QUICK_DEPOSIT_INVESTMENT_LABEL,
    value,
    monthlyContribution: 0,
    ownerId: owner.id,
    quickSource: true,
  });
  // Display-only split of the stated monthly investing across the adults who hold money.
  const shares = quickShares(answers);
  const debtShare = shares.debt / 100;
  const selfCorpusTotal = n(answers.corpus);
  const spouseCorpusTotal = answers.includeSpouse ? n(answers.spouseCorpus) : 0;
  const selfDebtCorpus = Math.round(selfCorpusTotal * debtShare);
  const depositShare = shares.deposits / 100;
  const selfDeposits = Math.round(selfCorpusTotal * depositShare);
  const spouseDeposits = Math.round(spouseCorpusTotal * depositShare);
  const selfEquityCorpus = Math.max(0, selfCorpusTotal - selfDebtCorpus - selfDeposits);
  const spouseDebtCorpus = Math.round(spouseCorpusTotal * debtShare);
  const spouseEquityCorpus = Math.max(0, spouseCorpusTotal - spouseDebtCorpus - spouseDeposits);
  const sip = n(answers.sip);
  const totalCorpus = selfCorpusTotal + spouseCorpusTotal;
  const selfShare = totalCorpus > 0 ? selfCorpusTotal / totalCorpus : 1;
  hh.investments.push(track(quickInvestment(self, selfEquityCorpus, Math.round(sip * selfShare))));
  if (selfDebtCorpus > 0) {
    hh.investments.push(track(quickDebtInvestment(self, selfDebtCorpus)));
  }
  if (selfDeposits > 0) hh.investments.push(track(quickDepositInvestment(self, selfDeposits)));
  if (spouse) {
    hh.investments.push(
      track(quickInvestment(spouse, spouseEquityCorpus, Math.round(sip * (1 - selfShare)))),
    );
    if (spouseDebtCorpus > 0) {
      hh.investments.push(track(quickDebtInvestment(spouse, spouseDebtCorpus)));
    }
    if (spouseDeposits > 0) hh.investments.push(track(quickDepositInvestment(spouse, spouseDeposits)));
  }

  // ---- 4. spending + the loan (the ONLY place the EMI enters spending) ----
  hh.expenses.avgMonthly = n(answers.spend);
  if (answers.hasLoan && n(answers.emi) > 0) {
    const yearsLeft = Math.max(0, Math.round(n(answers.loanYearsLeft)));
    const emi = n(answers.emi);
    const loan: Liability = track({
      id: `${QUICK_ID_PREFIX}home-loan`,
      name: "Home loan",
      type: "HomeLoan",
      // Balance is not asked (it is not needed for the FIRE number — the EMI is). Derive the
      // actual PV-annuity principal from EMI/rate/years-left rather than summing undiscounted
      // future payments, which overstated the debt by ~28% (T-378C finding F2) — e.g. ₹84L
      // instead of the true ₹65.8L for a ₹1L/7.2%/7yr loan.
      outstandingBalance: outstandingPrincipalFromEMI(
        emi,
        Math.round(n(answers.loanRate) * 1000) / 10,
        yearsLeft * 12,
      ),
      monthlyEMI: emi,
      // `answers.loanRate` is a FRACTION (0.072); the Liability schema stores a PERCENT (7.2).
      interestRate: Math.round(n(answers.loanRate) * 1000) / 10,
      ownerId: self.id,
      isSharedWithSpouse: Boolean(spouse),
      derivedEndYear: year + yearsLeft,
    });
    hh.liabilities.push(loan);
    hh.expenses.recurring.push(autoLoanRecurringLine(loan));
  }

  // ---- 5. planned goals (T-376/#165: EVERY kind now moves the FIRE number) ----
  const goal = (
    suffix: string,
    label: string,
    todayAmount: number,
    targetYear: number,
    kind: PlannedFutureLine["kind"],
    bucket: PlannedFutureLine["inflationBucket"],
  ): PlannedFutureLine =>
    track({
      id: `${QUICK_ID_PREFIX}goal-${suffix}`,
      label,
      todayAmount,
      targetYear,
      isMultiYear: false,
      kind,
      inflationBucket: bucket,
      ownerId: kind === "general" ? "Household" : "Dependents",
    });

  const yearsUntilKidAge = (age: number) => Math.max(0, age - kidAge);
  if (kidCount > 0 && n(answers.education) > 0) {
    hh.expenses.plannedFuture.push(
      goal(
        "education",
        "Education — all kids",
        n(answers.education),
        year + yearsUntilKidAge(EDUCATION_AT_AGE),
        "education",
        "education",
      ),
    );
  }
  if (kidCount > 0 && n(answers.postgrad) > 0) {
    hh.expenses.plannedFuture.push(
      goal(
        "postgrad",
        "Post-grad — all kids",
        n(answers.postgrad),
        year + yearsUntilKidAge(POSTGRAD_AT_AGE),
        "education",
        "education",
      ),
    );
  }
  if (kidCount > 0 && n(answers.wedding) > 0) {
    hh.expenses.plannedFuture.push(
      goal(
        "wedding",
        "Weddings — all kids",
        n(answers.wedding),
        year + yearsUntilKidAge(WEDDING_AT_AGE),
        "marriage",
        "general",
      ),
    );
  }
  if (answers.includeHouse && n(answers.house) > 0) {
    hh.expenses.plannedFuture.push(
      goal(
        "purchase",
        "Big purchase (home upgrade / car)",
        n(answers.house),
        year + Math.max(0, Math.round(answers.houseInYears ?? 6)),
        "general",
        "housing",
      ),
    );
  }

  // ---- 6. reconcile the answers: the unaccounted rupee was SPENT, not vanished ----
  // Three of the four cashflow figures are stated (take-home, spend, EMI, investing) and they
  // over-determine each other. Anchoring the pace on `sip` alone is the conservative half of the
  // reconciliation; without this second half it would ALSO assume the leftover is neither invested
  // NOR spent — deleting real spending from the one figure the FIRE number multiplies by ~30x
  // (1/SWR). For the reference household that is Rs45k/month of invisible spending, about Rs2 Cr
  // understated. So the residual becomes a VISIBLE expense line the user can see and edit.
  // (A negative leak means the three answers cannot all be true; card 3's sanity line flags that
  // at entry time and we keep what they told us rather than quietly shrinking a number.)
  const emiMonthly = answers.hasLoan ? n(answers.emi) : 0;
  const hasEpf = answers.hasEpf !== false;
  // PF is cut from pay before the take-home, so that part of "invested, PF included" never left
  // the take-home. Counting it again understated spending, and the date came out too early.
  const pfFromPay = quickPfFromPay(answers, assumptions, hh);
  const unaccountedWith = (pf: number) =>
    Math.round(n(answers.income) - n(answers.spend) - emiMonthly - (sip - Math.min(sip, pf)));
  let leakMonthly = unaccountedWith(pfFromPay);
  // With the spending fixed, what is left is kept out of savings without being called spending.
  // Bills added in the planner are already spending, so they are not left over.
  const plannerBills = hh.expenses.recurring
    .filter((r) => r.sourceRefId !== `${QUICK_ID_PREFIX}home-loan`)
    .reduce((sum, r) => sum + monthlyOf(r), 0);
  const notInvested = (leak: number) => Math.max(0, Math.round(leak - plannerBills));
  if (answers.spendFixed && !investsRest) {
    if (notInvested(leakMonthly) > 0) hh.expenses.notInvestedMonthly = notInvested(leakMonthly);
  } else if (leakMonthly > 0 && !investsRest) {
    const unaccounted: RecurringExpenseLine = {
      id: QUICK_UNACCOUNTED_ID,
      label: "Unaccounted spending (from your take-home)",
      amount: leakMonthly,
      frequency: "M",
      source: "manual",
      kind: "general",
      inflationBucket: "general",
      ownerId: "Household",
    };
    hh.expenses.recurring.push(track(unaccounted));
  }

  // ---- 7. the salary solve (see the module header for why this exists) ----
  let salaryAnnualCTC = 0;
  let solvedContributionMonthly = 0;
  const wantsSalarySolve = options.solveSalary !== false;
  if (!wantsSalarySolve) {
    hh.profileComplete = true;
    hh.wizardCompleted = true;
    if (!hh.name) hh.name = "My household";
    return {
      household: hh,
      createdIds,
      unaccountedMonthly: leakMonthly,
      salaryAnnualCTC: 0,
      solvedContributionMonthly: 0,
    };
  }
  // PF is invested whatever was typed. An investing figure below the PF cut from this take-home
  // cannot set the salary, so the take-home does.
  // Where the rest is invested, the typed investing is not all that is saved: match the take-home.
  if (sip > 0 && sip >= pfFromPay && !(investsRest && n(answers.income) > 0)) {
    // The stated figure INCLUDES employer PF, so it is matched against savings; the EPS share of it
    // then stays out of the corpus (gh #244).
    const solved = solveSalary(hh, self.id, assumptions, sip, (k) => k.annualSavings / 12, hasEpf);
    salaryAnnualCTC = solved.ctc;
    solvedContributionMonthly = solved.value;
  } else if (n(answers.income) > 0) {
    // Nothing invested to anchor on — fall back to matching the take-home they DID give us. With
    // no EPF row, take-home collapses to gross − tax (salary-cash.ts), so this invents nothing.
    const solved = solveSalary(
      hh,
      self.id,
      assumptions,
      n(answers.income),
      (k) => k.monthlyTakeHome,
      hasEpf,
    );
    salaryAnnualCTC = solved.ctc;
    solvedContributionMonthly = 0;
  }
  // With no take-home, a salary that covers the spending may carry more PF than the investing
  // typed. The PF is then all that is invested, so solve for take-home equal to what goes out.
  if (
    sip > 0 &&
    hasEpf &&
    !(n(answers.income) > 0) &&
    monthlyEpfContributionFor({ annualCTC: salaryAnnualCTC }) > sip * 1.02
  ) {
    const goingOut = n(answers.spend) + emiMonthly;
    const byPay = solveSalary(hh, self.id, assumptions, goingOut, (k) => k.monthlyTakeHome, true);
    if (goingOut > 0 && byPay.reachable) {
      // Then match savings to that PF, so re-opening and saving again lands on the same salary.
      const pf = monthlyEpfContributionFor({ annualCTC: byPay.ctc });
      const settled = solveSalary(hh, self.id, assumptions, pf, (k) => k.annualSavings / 12, true);
      salaryAnnualCTC = settled.ctc;
      solvedContributionMonthly = settled.value;
    }
  }
  if (salaryAnnualCTC > 0) {
    self.salary = {
      annualCTC: salaryAnnualCTC,
      hikePercent: 0,
      hasEpf,
      epsMembership: answers.epsMembership,
    };
    const epf = autoEpfInvestment(self, hasEpf);
    if (epf) {
      hh.investments = hh.investments.filter((i) => i.id !== epf.id);
      hh.investments.push(epf);
      createdIds.push(epf.id);
      // Restate the gap with the PF actually booked, so re-opening gives back the typed take-home.
      // Only where the two agree: other expenses added in the planner raise the salary, and its
      // PF then says nothing about this take-home.
      if (n(answers.income) > 0 && Math.abs(n(epf.monthlyContribution) - pfFromPay) <= pfFromPay * 0.02) {
        const line = hh.expenses.recurring.find((r) => r.id === QUICK_UNACCOUNTED_ID);
        leakMonthly = unaccountedWith(n(epf.monthlyContribution));
        if (line) line.amount = Math.max(0, leakMonthly);
        if (answers.spendFixed && !investsRest) hh.expenses.notInvestedMonthly = notInvested(leakMonthly) || undefined;
      }
      // The stated monthly investing ALREADY includes PF (card 5 says so). The EPF line the
      // salary auto-flow adds is therefore part of that same total, not extra — so the quick
      // line carries the remainder. Display-only, but a visible double-count would still read
      // as "we think you invest more than you do".
      const quickSelf = hh.investments.find((i) => i.id === `${QUICK_ID_PREFIX}inv-${self.id}`);
      if (quickSelf) {
        const left = Math.round(n(quickSelf.monthlyContribution) - n(epf.monthlyContribution));
        quickSelf.monthlyContribution = Math.max(0, left);
        // PF above this person's share of the investing comes off the spouse's line, so the total stays.
        const other = hh.investments.find((i) => i.id === `${QUICK_ID_PREFIX}inv-${QUICK_ID_PREFIX}spouse`);
        if (left < 0 && other) other.monthlyContribution = Math.max(0, Math.round(n(other.monthlyContribution) + left));
      }
    }
  }

  hh.profileComplete = true;
  hh.wizardCompleted = true;
  if (!hh.name) hh.name = "My household";

  return {
    household: hh,
    createdIds,
    unaccountedMonthly: leakMonthly,
    salaryAnnualCTC,
    solvedContributionMonthly:
      solvedContributionMonthly || deriveOnce(hh, assumptions).monthlyContribution,
  };
}

type QuickMoney = Pick<QuickAnswersDraft, "income" | "spend" | "sip" | "emi" | "hasLoan">;

/**
 * Whether "I invest it" still holds. It was said about the money left over then, so a changed
 * money answer, or someone else's shared answers, asks again.
 */
export function keepsInvestChoice(opened: QuickMoney, now: QuickMoney, fromShare: boolean): boolean {
  const emi = (a: QuickMoney) => (a.hasLoan ? a.emi ?? 0 : 0);
  return (
    !fromShare &&
    (opened.income ?? 0) === (now.income ?? 0) &&
    (opened.spend ?? 0) === (now.spend ?? 0) &&
    (opened.sip ?? 0) === (now.sip ?? 0) &&
    emi(opened) === emi(now)
  );
}

/**
 * The spending behind the number, as the result shows it: what the calculator asked about, what
 * was added in the planner since, and what is left of the take-home. EMIs are in neither.
 */
export function quickSpending(
  household: Household,
  answers: QuickAnswers,
  assumptions: Assumptions = DEFAULT_ASSUMPTIONS,
): { monthly: number; extra: number; added: number; addedEmi: number; leftover: number } {
  const lines = household.expenses.recurring;
  const extra = n(lines.find((r) => r.id === QUICK_UNACCOUNTED_ID)?.amount);
  const added = Math.round(
    lines
      .filter((r) => r.id !== QUICK_UNACCOUNTED_ID && r.source !== "auto-loan")
      .reduce((sum, r) => sum + monthlyOf(r), 0),
  );
  const monthly = n(household.expenses.avgMonthly) + extra + added;
  // The same PF rule as the saving: the booked figure where it agrees with the take-home's.
  const implied = quickPfFromPay(answers, assumptions, household);
  const booked = n(
    household.investments.find((i) => i.id === `${QUICK_ID_PREFIX}epf-${QUICK_ID_PREFIX}self`)?.monthlyContribution,
  );
  const pf = Math.abs(booked - implied) <= implied * 0.02 ? booked : implied;
  const sip = n(answers.sip);
  // Every loan's EMI, the calculator's and any added in the planner.
  const loans = lines.filter((r) => r.source === "auto-loan");
  const emi = loans.reduce((sum, r) => sum + monthlyOf(r), 0);
  const addedEmi = loans
    .filter((r) => r.sourceRefId !== `${QUICK_ID_PREFIX}home-loan`)
    .reduce((sum, r) => sum + monthlyOf(r), 0);
  const left = n(answers.income) > 0 ? Math.round(n(answers.income) - monthly - emi - (sip - Math.min(sip, pf))) : 0;
  // Under ₹1,000 is rounding, not money to point at.
  const invested = household.expenses.notInvestedMonthly === 0;
  return { monthly, extra, added, addedEmi, leftover: left >= 1000 && !invested ? left : 0 };
}

/**
 * Rebuild the ten answers from the rows a previous `/quick` run wrote.
 *
 * Without this, re-opening `/quick` (a bookmark, a reload of the result screen, "edit answers"
 * after a refresh) starts from blanks — and ten clicks of Next would then overwrite a real plan
 * with zeros (code-review H2). Everything the express path creates carries a stable `quick-` id,
 * so the answers are recoverable from the household itself; nothing has to be stored twice.
 *
 * Returns null when this household was not set up through the express path — the caller then
 * starts from `emptyQuickAnswers()` and touches nothing.
 */
export function quickAnswersFromHousehold(
  household: Household,
  quickGuess?: number,
  now: Date = new Date(),
  assumptions: Assumptions = DEFAULT_ASSUMPTIONS,
  saved?: { spendFixed?: boolean; takeHome?: number } | null,
): QuickAnswersDraft | null {
  const self = household.members.find((m) => m.id === `${QUICK_ID_PREFIX}self`);
  if (!self) return null;
  const year = now.getFullYear();
  const ageOf = (m: { dateOfBirth: string }) => year - Number(m.dateOfBirth.slice(0, 4));
  const spouse = household.members.find((m) => m.id === `${QUICK_ID_PREFIX}spouse`);
  const kids = household.members.filter((m) => m.id.startsWith(`${QUICK_ID_PREFIX}kid-`));
  const quickInv = (ownerId: string) =>
    household.investments.find((i) => i.id === `${QUICK_ID_PREFIX}inv-${ownerId}`);
  const quickDebtInv = (ownerId: string) =>
    household.investments.find((i) => i.id === `${QUICK_ID_PREFIX}debt-${ownerId}`);
  const quickDeposits = (ownerId: string) =>
    n(household.investments.find((i) => i.id === `${QUICK_ID_PREFIX}fd-${ownerId}`)?.value);
  const goal = (suffix: string) =>
    household.expenses.plannedFuture.find((p) => p.id === `${QUICK_ID_PREFIX}goal-${suffix}`);
  const loan = household.liabilities.find((l) => l.id === `${QUICK_ID_PREFIX}home-loan`);
  const unaccounted = household.expenses.recurring.find((r) => r.id === QUICK_UNACCOUNTED_ID);
  // A plan saved before then: PF was counted twice, so the figure typed is the old sum.
  const before = household.expenses.recurring.find((r) => r.id === `${QUICK_ID_PREFIX}unaccounted`);
  const selfInv = quickInv(self.id);
  const spouseInv = spouse ? quickInv(spouse.id) : undefined;
  const selfDebtInv = quickDebtInv(self.id);
  const spouseDebtInv = spouse ? quickDebtInv(spouse.id) : undefined;
  const epf = household.investments.find((i) => i.id === `${QUICK_ID_PREFIX}epf-${self.id}`);
  const outsidePf = n(selfInv?.monthlyContribution) + n(spouseInv?.monthlyContribution);
  const pf = n(epf?.monthlyContribution);
  const beforePfFix = selfInv?.label === QUICK_INVESTMENT_LABEL_BEFORE_PF_FIX;
  const kept = household.expenses.notInvestedMonthly;
  const leakLine = beforePfFix ? before : (unaccounted ?? (kept ? { amount: kept } : undefined));
  // Nothing outside PF beside a known take-home reads back as nothing typed: PF is added again.
  // Money recorded as not invested is only ever written with the spending fixed, so it says so
  // even where the saved preferences were lost.
  const spendFixed = saved?.spendFixed === true || household.expenses.notInvestedMonthly !== undefined;
  const takeHomeKnown = Boolean(leakLine) || (spendFixed && n(saved?.takeHome) > 0);
  const sip = outsidePf > 0 || !epf || !takeHomeKnown ? outsidePf + pf : 0;
  const spend = n(household.expenses.avgMonthly);
  const emi = n(loan?.monthlyEMI);
  const purchase = goal("purchase");
  const selfTotal = n(selfInv?.value) + n(selfDebtInv?.value) + quickDeposits(self.id);
  const spouseTotal = spouse
    ? n(spouseInv?.value) + n(spouseDebtInv?.value) + quickDeposits(spouse.id)
    : 0;
  // One share is asked for both adults, so it is read from both: either may hold all the money.
  const shareOf = (value: number) =>
    selfTotal + spouseTotal > 0 ? Math.round((value / (selfTotal + spouseTotal)) * 1000) / 10 : 0;

  // Take-home = spending + EMI + investing outside PF + the unaccounted line. With no such line
  // no take-home can be told, so it stays blank rather than being made up.
  // With the spending fixed, the take-home typed is kept as typed: rebuilt from a plan edited since,
  // it would change the salary on re-saving.
  let income = spendFixed ? n(saved?.takeHome) : 0;
  if (leakLine && !(spendFixed && income > 0)) {
    const beforePf = spend + emi + n(leakLine.amount);
    income = beforePf + (beforePfFix ? sip : outsidePf);
    // Saving took off the PF that take-home implies. Where the booked PF differs (other expenses
    // raised the salary), solve for the take-home again, so re-saving changes nothing.
    if (!beforePfFix && epf && sip > 0) {
      const pfAt = (take: number) => quickPfFromPay({ income: take, hasEpf: true }, assumptions, household);
      if (Math.abs(pfAt(income) - pf) > pf * 0.02) {
        for (let i = 0; i < 6; i += 1) income = beforePf + sip - Math.min(sip, pfAt(income));
      }
    }
  }

  return {
    ...emptyQuickAnswers(ageOf(self)),
    guess: n(quickGuess),
    age: ageOf(self),
    targetAge: self.targetRetirementAge ?? 50,
    spend,
    ...(spendFixed ? { spendFixed } : {}),
    income: Math.round(income),
    // #223 round 2 — `salary.hasEpf` is now household state (round-1 fix only lived in `/quick`
    // answers, so a Profile/Salary save could silently rebuild the row and this read would then
    // wrongly say "yes"). Prefer the persisted flag; fall back to row presence for a household
    // saved before this field existed.
    hasEpf: self.salary?.hasEpf ?? Boolean(epf),
    epsMembership: self.salary?.epsMembership,
    // gh #169 — the total the user typed on card 4 is the equity line plus its own debt line back
    // out; the share is read from self's split (both adults are asked the SAME question, so the
    // ratio the store already applied to self is definitional for the card, not re-derived per
    // owner — the spouse's own ratio can differ only if a hand-edit changed one line since).
    corpus: selfTotal,
    debtSharePercent: shareOf(n(selfDebtInv?.value) + n(spouseDebtInv?.value)),
    depositSharePercent:
      n(selfDebtInv?.value) + n(spouseDebtInv?.value) > 0 && quickPlanMayHoldDepositsAsPpf(household)
        ? undefined
        : shareOf(quickDeposits(self.id) + (spouse ? quickDeposits(spouse.id) : 0)),
    sip,
    includeSpouse: Boolean(spouse),
    spouseCorpus: spouseTotal,
    kids: kids.length,
    kidsAge: kids.length > 0 ? ageOf(kids[0]) : 0,
    education: n(goal("education")?.todayAmount),
    postgrad: n(goal("postgrad")?.todayAmount),
    wedding: n(goal("wedding")?.todayAmount),
    includeHouse: Boolean(purchase),
    house: n(purchase?.todayAmount),
    houseInYears: purchase ? Math.max(0, purchase.targetYear - year) : 6,
    hasLoan: Boolean(loan),
    emi,
    loanRate: loan ? loan.interestRate / 100 : 0.085,
    loanYearsLeft: loan?.derivedEndYear ? Math.max(0, loan.derivedEndYear - year) : 10,
  };
}

/**
 * A quick plan with PF saved before the take-home stopped including it: its spending may be
 * understated by the PF, which shows the date too early. Re-entering the answers clears it.
 */
export function quickPlanMayCountPfTwice(household: Household): boolean {
  const self = `${QUICK_ID_PREFIX}self`;
  return (
    household.investments.some((i) => i.id === `${QUICK_ID_PREFIX}epf-${self}`) &&
    household.investments.some(
      (i) => i.id === `${QUICK_ID_PREFIX}inv-${self}` && i.label === QUICK_INVESTMENT_LABEL_BEFORE_PF_FIX,
    )
  );
}

/** A quick plan saved while FDs were booked as PPF, which leaves their tax out and locks them to 60. */
export function quickPlanMayHoldDepositsAsPpf(household: Household): boolean {
  return household.investments.some(
    (i) => i.id.startsWith(`${QUICK_ID_PREFIX}debt-`) && i.label === QUICK_DEBT_LABEL_WITH_DEPOSITS,
  );
}
