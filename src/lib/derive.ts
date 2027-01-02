/**
 * derive() — the pure FIRE-math kernel (Stage-T0 B-1, DEFERRED-v5 Concern #2).
 *
 * ALL the FIRE-dashboard math lives here as a single pure function of plain
 * inputs (household snapshot + resolved assumptions + UI lens). `useFireDerive`
 * is now a thin Pinia-aware wrapper that reads the stores and calls derive(),
 * re-exposing every field as a `computed`. No output changes vs the prior
 * composable — the Sharmas seed spec (`useFireDerive.seed.spec.ts`) is the
 * behaviour lock.
 *
 * Lens semantics (D6): solo OR family-view ON OR no specific member → aggregate
 * whole household; specific member + family-view OFF → that member's slice +
 * the always-visible joint pool.
 */
import { SHARE_TYPES } from "./money-lasts";
import { progressTowards } from "@/lib/progress-percent";
import {
  isAdultRole,
  type Household,
  type OtherIncomeLine,
  type Investment,
} from "@/types/household";
import { isEarningMember } from "@/lib/member-earning";
import { expenseOwnerMatches, EXPENSE_OWNER_HOUSEHOLD } from "@/lib/expense-attribution";
import { computeIndividualFire } from "@/lib/individual-fire";
import type { Assumptions } from "@/types/assumptions";
import {
  calculateSavingsRate,
  calculateYearsToTarget,
  resolveContribution,
  projectCorpus,
  findCrossovers,
  calculateFireTarget,
  sustainableWithdrawalRate,
  type TargetSchedule,
  spendingRate,
} from "@/lib/fire-math";
import { derivedFamilyLayer, plannedGoalRise } from "@/lib/derived-records";
import { marginalSlabRate, getTaxConfigForFY } from "@/lib/tax";
import { JOINT_DEDUCTION_OWNER, jointShareFor } from "@/lib/tax-deductions";
import {
  corpusFor, baseCorpusFor, withoutRent,
  drawFor,
  taxOnIncomeAlone,
  profileMoney,
  saleTaxGrossUp,
  withdrawalBucket,
  type RetirementHolding,
  type WithdrawalTaxProfile,
} from "@/lib/withdrawal-tax";
import { epfBucketAfterTaxReturn, epfExcessOverLimit } from "@/lib/epf-vpf";
import { employerNpsOf, netCashSalary, pfFromRows, PROFESSIONAL_TAX_ANNUAL_PER_EARNER } from "@/lib/salary-cash";
import { ageFromDOB } from "@/lib/age";
import { todayIsoLocal } from "@/lib/as-of-date";
import { toMonthly, toAnnual } from "@/lib/cashflow";
import { accessibilityClass, expectedReturn } from "@/lib/investment-traits";
import {
  deriveDeductions,
  computeHousePropertyTax,
  SEC_24A_DEDUCTION_RATE,
  SEC_71_HP_LOSS_SETOFF_CAP,
  perAssesseeHouseholdTax,
} from "@/lib/tax-deductions";
import { DEFAULT_FLOOR_CEILING } from "@/lib/withdrawal-strategy";
import {
  calculateHouseholdNps,
  npsExitType,
  npsLumpSumTax,
  postTaxAnnuityIncome,
  levelPensionRealFactor,
} from "@/lib/nps-withdrawal";
import { equityPercentAtYear } from "@/lib/glide-path";
import { computeBridgeCoverage, type BridgeHolding } from "@/lib/bridge";
import { withPricedForeignGoals } from "@/lib/study-abroad";
import {
  DEFAULT_PREMIUM_RISE,
  estimatedFamilyPremium,
  extraPremiumAt,
  insuredPeople,
  impliedRealRate,
  ownHealthPremiums,
  premiumReserve,
  type PremiumInput,
} from "@/lib/health-after-job";
import {
  deriveEpsPensionForMember,
  epsShareAnnualFor,
  withoutEpsShare,
  EPS_NORMAL_START_AGE,
} from "@/lib/eps-pension";
import { deriveGratuityForMember } from "@/lib/gratuity";
import { afterInterestTax, fundedShare, moneyPots, typedMonthly } from "@/lib/money-pots";
import type { ReturnSchedule, ContributionSchedule } from "@/lib/fire-math";
import { buildContributionResolver, scalarToSegments } from "@/lib/contribution-schedule";
import { stopAgeVariantPricer } from "@/lib/stop-age-variants";
import {
  expectedRealGrowthPercent,
  generalInflationWithCreep,
  realAnnualSurplusAt,
  realIncomeScaleAt,
  type EarnerIncomePath,
  anySalaryStopped,
  salaryStopAges,
} from "@/lib/income-path";

/**
 * ADR-0006: the age at which the household savings step-up stops compounding. The contribution
 * HOLDS at the level it reached (in real terms) — it never drops. Chosen as a conservative proxy
 * for where salaried real wage growth flattens; a plan must not compound a promotion curve into
 * a household's sixties.
 */
export const STEP_UP_TAPER_AGE = 50;
import {
  resolveHouseholdBasket,
  resolveHouseholdInflation,
  resolveEffectiveSWRByHorizon,
  blendPortfolioReturn,
  blendPortfolioVolatility,
} from "@/lib/assumption-math";

// §24a / §71 house-property tax constants now live in tax-deductions.ts (the single
// source of truth shared with /tax-planning, gh-issue #65). Re-exported here so existing
// importers (derive.spec) keep working unchanged.
export { SEC_24A_DEDUCTION_RATE, SEC_71_HP_LOSS_SETOFF_CAP };

/** Share of rent lost to upkeep and empty months: a cautious assumption, not a researched figure. */
export const RENT_UPKEEP_ALLOWANCE = 0.1;

/**
 * Post-tax annual rental CASH for the accessible-money bridge, computed PER-LINE. A let-out
 * (taxable) rental nets gross − marginalRate·(0.7·gross) = gross·(1 − mr·0.7) (Sec 24a: only 70% of
 * NAV is taxable); a rental the user flagged tax-exempt nets FULL gross (no tax). Extracted so the
 * #29 formula is unit-testable independently of the full bridge scenario. gh-issue #29 / #32.
 *
 * §24b/municipal-tax NOT applied to the BRIDGE (retirement-phase) rental, deliberately: this branch
 * only activates for a corpus-adequate retiree, by which point the home loan is assumed paid off, so
 * §24(b) interest no longer applies; municipal taxes are a minor second-order effect on the bridge
 * runway. The FY (accumulation-phase) tax path DOES model both (rentalTaxDeduction below). gh-issue #32.
 */
export function bridgeRentalPostTaxAnnual(
  otherIncome: OtherIncomeLine[],
  marginalRate: number,
): number {
  return otherIncome
    .filter((o) => o.type === "Rental")
    .reduce((s, o) => {
      const gross = toAnnual({ amount: o.amount, period: o.frequency });
      return s + (o.isTaxExempt ? gross : gross * (1 - marginalRate * (1 - SEC_24A_DEDUCTION_RATE)));
    }, 0);
}

import { survivesBadStart, LATEST_QUOTED_AGE } from "@/lib/enough";
import { hasOpenPropertyQuestion, isSpendable, rentContinues, type SellOrKeep } from "@/lib/let-property";
import { isAnswerAge } from "@/lib/latest-stop-age";
import { usableOverride, financialYearStartYear, type DeriveOverrides } from "@/lib/derive-overrides";
export type { DeriveOverrides } from "@/lib/derive-overrides";

export interface DeriveLens {
  isFamilyView: boolean;
  viewingMemberId: string | null;
  currentFY: string;
  /**
   * #176 follow-up (age-reference honesty): the reference date every member's age is computed
   * against (ISO `YYYY-MM-DD`). Optional so every existing caller (dozens of specs) is
   * unaffected — omitting it falls back to 1 April of `currentFY`, the pre-existing convention.
   * The app MUST set this to the real wall-clock date at the composable boundary
   * (`useFireDerive.ts`, mirroring how `DeriveOverrides.currentYear` already enters there) so a
   * member's age matches what their own profile page shows TODAY, not a stale FY-start snapshot
   * that can leave every member up to 12 months younger than they really are — an optimistic
   * error (`goal-anchored-decisions.md`: makes the salaried accumulator under-save). Tests MUST
   * set it explicitly (never rely on the fallback) so a snapshot/invariant never drifts with the
   * real wall clock the way `inflation-frame-invariant.spec.ts`'s iyers case did.
   */
  asOfDate?: string;
}

function partInShares(holdings: ReadonlyArray<{ type: string; value: number }>): number {
  const total = holdings.reduce((sum, h) => sum + Math.max(0, h.value), 0);
  const shares = holdings.reduce((sum, h) => sum + (SHARE_TYPES.has(h.type) ? Math.max(0, h.value) : 0), 0);
  return total > 0 ? shares / total : 0;
}

/**
 * Premium reserves already worked out, shared between runs: the monthly-amount solver runs the
 * kernel many times with the same premium and only the saving changed. Keyed by every input.
 */
const reserveTables = new Map<string, Map<number, number>>();
function sharedReserves(inputs: unknown[]): Map<number, number> {
  const key = JSON.stringify(inputs);
  let table = reserveTables.get(key);
  if (!table) {
    if (reserveTables.size >= 32) reserveTables.clear();
    reserveTables.set(key, (table = new Map()));
  }
  return table;
}

/**
 * ADR-0006 Phase 1b/1d — the within-year CPI re-index factor.
 *
 * The nominal kernel steps the contribution ONCE a year, so the amount paid in month `j` of year
 * `y` is worth `C_real(y)·(1+CPI)^−(j+1)/12` in today's rupees — strictly less than `C_real(y)` in
 * every month of the year. A CPI-real engine (the Monte Carlo band, `lever-bands`) handed the
 * un-discounted figure is credited with purchasing power the nominal kernel never gives, which put
 * the band's p50 ~0.4 years AHEAD of the headline it exists to bracket.
 *
 * This is the mean of those twelve monthly discounts: exact for the year's contribution TOTAL, and
 * independent of `y`, so it is one scalar. At 6% CPI it is 0.969067.
 */
export function cpiWithinYearReindexFactor(inflation: number): number {
  const cpi = Number.isFinite(inflation) ? inflation : 0;
  let sum = 0;
  for (let k = 1; k <= 12; k++) sum += Math.pow(1 + cpi, -k / 12);
  return sum / 12;
}

export function derive(
  entered: Household,
  assumptions: Assumptions,
  lens: DeriveLens,
  overrides?: DeriveOverrides,
): PlannedDerive {
  // Something about a property is unanswered: every figure rests on the one assumption.
  if (!overrides?.propertyAssumption && hasOpenPropertyQuestion(entered)) {
    const assumed = assumedForProperty(entered, assumptions, lens);
    return withChanges(derive(entered, assumptions, lens, { ...overrides, propertyAssumption: assumed }), {
      propertyAssumed: assumed,
    });
  }
  const planned = deriveAtPlannedAge(entered, assumptions, lens, overrides);
  // "What do I need to stop at age X" is already worked out for X.
  if (usableOverride(overrides?.npsExitYears, 0) != null || overrides?.plannedOnly) return planned;
  return heldToStopAge(planned, entered, assumptions, lens, overrides);
}

const assumedAnswers = new Map<string, SellOrKeep>();

/**
 * Sold or kept, for what the user has not said: whichever gives the later date, so that neither
 * answer can make the date shown too early. A tie goes to the later age from which the money
 * lasts, then to selling. Decided once from the plan as entered: a slider or a tried saving must
 * not switch it.
 */
function assumedForProperty(entered: Household, assumptions: Assumptions, lens: DeriveLens): SellOrKeep {
  const own = { ...lens, viewingMemberId: null, isFamilyView: false };
  const key = JSON.stringify([entered, assumptions, own]);
  const known = assumedAnswers.get(key);
  if (known) return known;
  const plan = (propertyAssumption: SellOrKeep) => derive(entered, assumptions, own, { propertyAssumption });
  const sell = plan("Sell");
  const keep = plan("Keep");
  // Ages are shown in whole years, so a difference within one is a tie.
  const [sellYears, keepYears] = [Math.ceil(sell.yearsToRegular), Math.ceil(keep.yearsToRegular)];
  let assumed: SellOrKeep = keepYears > sellYears ? "Keep" : "Sell";
  if (keepYears === sellYears) {
    // Walked down from the date both give: the money already lasts from there.
    const lastsFrom = (propertyAssumption: SellOrKeep) => {
      let stopAge = sell.anchorAge + sellYears;
      while (
        stopAge > sell.anchorAge &&
        survivesBadStart({
          snapshot: entered, assumptions, lens: own, stopAge: stopAge - 1,
          currentYear: sell.planYear, overrides: { propertyAssumption },
        })
      )
        stopAge--;
      return stopAge;
    };
    if (Number.isFinite(sellYears) && sellYears <= LATEST_QUOTED_AGE - sell.anchorAge && lastsFrom("Keep") > lastsFrom("Sell"))
      assumed = "Keep";
  }
  if (assumedAnswers.size >= 50) assumedAnswers.delete(assumedAnswers.keys().next().value!);
  assumedAnswers.set(key, assumed);
  return assumed;
}

type PlannedDerive = ReturnType<typeof deriveAtPlannedAge>;

/** What a range, stress test or lever needs from the plan that produced the date. */
export interface DatePlanFields {
  fireNumber: number;
  effectiveSWR: number;
  tableSWR: number;
  sharesShare: number;
  blendedReturn: number;
  effectiveTargetGrowthNominal: number;
  effectiveTargetDriftRate: number;
  effectiveInflowRealGrowthPercent: number;
  /** The target in each year, and (below) the saving: what the date is solved with. */
  regularTargetSchedule: TargetSchedule;
  /** True when some year before the date spends more than comes in, so the corpus is drawn on. */
  drawsDownBeforeDate: boolean;
  nominalContributionSchedule: ContributionSchedule;
  bandContributionSchedule: ContributionSchedule;
  expectedReturnSchedule: ReturnSchedule;
  realReturnSchedule: ReturnSchedule;
  /** The same for years in which money is drawn: before the tax on deposit interest. */
  realDrawdownSchedule: ReturnSchedule;
  /** The year goal dates are counted from (see `planYearOf`). */
  planYear: number;
  realBlendedReturn: number;
  /** Today's mix after stopping: nominal, and above the household's own price rise. */
  retirementReturn: number;
  realLivingReturn: number;
  householdInflation: number;
  portfolioVolatility: number;
  fireWithdrawableCorpus: number;
  monthlyContribution: number;
  /** What spending exceeds pay by each month today, in rupees; 0 when there is money left over. */
  monthlyShortfall: number;
  targetRetirementAge: number;
  taxProfile: PlannedDerive["taxProfile"];
  regularTargetComponentsRealAt: PlannedDerive["regularTargetComponentsRealAt"];
}
type DateField =
  | "yearsToRegular"
  | "corpusOnlyYearsToRegular"
  | "expectedYearsToRegular"
  | "yearsToLean"
  | "yearsToFat";

/**
 * A date must hold for the age it names. Stopping before the planned age means more years to live
 * on the money, so a lower withdrawal rate and a bigger need: without this the app says "FIRE at
 * 30" (or "you're already there") to someone who holds only what stopping at 50 would take.
 *
 * Returns the years to the first stop age at which `solveAt` that age still gets there by then.
 * Only ever later than `years`, never earlier.
 */
function yearsHeldToStopAge(
  years: number,
  anchorAge: number,
  plannedAge: number,
  sameNeed: (stopAge: number) => boolean,
  solveAt: (stopAge: number) => number,
): number {
  if (!Number.isFinite(years)) return years;
  const first = anchorAge + Math.ceil(years);
  if (first >= plannedAge || sameNeed(first)) return years;
  for (let stopAge = first; stopAge < plannedAge; stopAge++) {
    const held = solveAt(stopAge);
    if (anchorAge + Math.ceil(held) <= stopAge) {
      return Math.max(years, held, stopAge === first ? 0 : stopAge - 1 - anchorAge + 1 / 12);
    }
  }
  return Math.max(years, plannedAge - 1 - anchorAge + 1 / 12);
}

/** How far past a date the search for an age that works goes. */
const LATE_AGES_TRIED = 8;

/**
 * The other side of the same rule. A date after the planned age was solved with the planned age's
 * bigger need, though stopping that late takes less: the date shows up to a year late and moves
 * with the age being asked about. Returns the first stop age after the planned one that works on
 * its own need.
 */
function yearsBroughtToStopAge(
  years: number,
  anchorAge: number,
  plannedAge: number,
  sameNeed: (stopAge: number) => boolean,
  solveAt: (stopAge: number) => number,
): number {
  if (!Number.isFinite(years)) return years;
  const late = anchorAge + Math.ceil(years);
  if (late <= plannedAge || sameNeed(late)) return years;
  const onLate = solveAt(late);
  // The planned age's plan can also be the kinder one: then the date is the first later age that
  // works on its own.
  if (anchorAge + Math.ceil(onLate) > late) {
    for (let stopAge = late + 1; stopAge <= late + LATE_AGES_TRIED; stopAge++) {
      const tried = solveAt(stopAge);
      if (anchorAge + Math.ceil(tried) <= stopAge) {
        return Math.max(years, tried, stopAge - 1 - anchorAge + 1 / 12);
      }
    }
    return Math.max(years, onLate);
  }
  // `works` is the earliest stop age known to work, `short` the latest known not to.
  let short = Math.max(plannedAge, anchorAge);
  let works = late;
  let held = onLate;
  while (works - short > 1) {
    // The date a working age gives is usually the answer, which saves most of the search.
    const named = anchorAge + Math.ceil(held);
    const next = named > short && named < works ? named : works - 1;
    const tried = solveAt(next);
    if (anchorAge + Math.ceil(tried) <= next) {
      works = next;
      held = tried;
    } else {
      short = next;
    }
  }
  // Money enough before the year before this age began counts from that year's first month:
  // the year before needs more.
  return Math.min(years, Math.max(held, works - 1 - anchorAge + 1 / 12));
}

/** Works out a value on first use only: most callers never read most dates. */
function once<T>(work: () => T): () => T {
  let done: { value: T } | null = null;
  return () => (done ??= { value: work() }).value;
}

/**
 * Reads every value derive() works out on first use. A caller that keeps the result inside a Vue
 * computed must do this, or a later edit to an input only those values read would not rebuild it.
 */
export function readNow<R extends ReturnType<typeof derive>>(result: R): R {
  void result.crossovers;
  void result.expectedYearsToRegular;
  void result.yearsToLean;
  void result.yearsToFat;
  void result.individualFireByMember;
  return result;
}

/** `{ ...base, ...changes }` without reading either side's lazy values. */
function withChanges<B extends object, C extends Partial<Record<keyof B, unknown>>>(base: B, changes: C) {
  return Object.defineProperties(
    {},
    { ...Object.getOwnPropertyDescriptors(base), ...Object.getOwnPropertyDescriptors(changes) },
  ) as Omit<B, keyof C> & C;
}

/**
 * The plan for stopping at a given age depends on the inputs and that age only, not on the age the
 * caller asked about, so moving the age slider re-uses the ones already solved.
 */
const stopAgeSolves = new Map<string, Map<string, PlannedDerive>>();
const STOP_AGE_INPUTS_KEPT = 6;

function stopAgeSolver(
  entered: Household,
  assumptions: Assumptions,
  lens: DeriveLens,
  overrides: DeriveOverrides | undefined,
) {
  let found: ((stopAge: number, anchorAge: number) => PlannedDerive) | null = null;
  const open = () => {
    const rest = { ...overrides, targetRetirementAge: undefined };
    const key = JSON.stringify([entered, assumptions, lens, rest]);
    let solved = stopAgeSolves.get(key);
    stopAgeSolves.delete(key);
    stopAgeSolves.set(key, (solved ??= new Map()));
    if (stopAgeSolves.size > STOP_AGE_INPUTS_KEPT) {
      stopAgeSolves.delete(stopAgeSolves.keys().next().value!);
    }
    // Copies, so that a value worked out later never reads an input edited since.
    const [household, rates] = JSON.parse(key) as [Household, Assumptions];
    const kept = solved;
    return (stopAge: number, anchorAge: number, householdTargetAge?: number) => {
      // The same run the age slider makes: NPS taken, and the locks before 60 applied, at this age.
      const npsExitYears = Math.max(0, stopAge - anchorAge);
      const id = `${stopAge}:${npsExitYears}:${householdTargetAge ?? ""}`;
      let result = kept.get(id);
      if (!result) {
        result = deriveAtPlannedAge(household, rates, lens, {
          ...rest,
          targetRetirementAge: stopAge,
          householdTargetAge,
          npsExitYears,
        });
        kept.set(id, result);
      }
      return result;
    };
  };
  return (stopAge: number, anchorAge: number, householdTargetAge?: number) =>
    (found ??= open())(stopAge, anchorAge, householdTargetAge);
}

/** An adult of the couple. The relation is free text, so only a known non-partner is left out. */
function isPartnerAdult(m: Household["members"][number]): boolean {
  return (
    isAdultRole(m.role) &&
    !/\b(child|son|daughter|brother|sister|sibling|parent|father|mother)\b/i.test(m.relation ?? "")
  );
}

/** The earning partners, or every earner where none is a partner. */
function coupleEarnersOf(household: Household): Household["members"] {
  const earning = household.members.filter((m) => isEarningMember(m, household.businesses));
  const partners = earning.filter(isPartnerAdult);
  return partners.length ? partners : earning;
}

/**
 * How many years younger and older than the first earner the couple's youngest and oldest are. The
 * limits on quoted ages read these, so that they do not move with the typing order.
 */
export function partnerAgeGaps(household: Household, asOf: Date): { younger: number; older: number } {
  const first = household.members.find((m) => isEarningMember(m, household.businesses));
  const ownerAge = first ? ageFromDOB(first.dateOfBirth, asOf) : 0;
  const ages = coupleEarnersOf(household).map((m) => ageFromDOB(m.dateOfBirth, asOf)).filter((a) => a > 0);
  return ownerAge > 0 && ages.length
    ? { younger: Math.min(...ages) - ownerAge, older: Math.max(...ages) - ownerAge }
    : { younger: 0, older: 0 };
}

/**
 * The year that years-to-a-goal are counted from. It moves on the main earner's birthday, together
 * with their age, so nothing jumps on 1 January: a goal stays at the same age of theirs all year.
 * Without a date, or a date of birth, it is the year asked for.
 */
export function planYearOf(household: Household, asOfDate: string | undefined, fallback: number): number {
  if (!asOfDate) return fallback;
  const earning = household.members.filter((m) => isEarningMember(m, household.businesses));
  const couple = earning.filter(isPartnerAdult);
  const candidates = couple.length
    ? couple
    : earning.length
      ? earning
      : household.members
          .filter((m) => isAdultRole(m.role))
          .sort((a, b) => (a.dateOfBirth < b.dateOfBirth ? 1 : -1))
          .slice(0, 1);
  // The latest of the couple's years, so the typing order cannot move it.
  const years = candidates.flatMap((m) => {
    const born = Number(m.dateOfBirth.slice(0, 4));
    const age = ageFromDOB(m.dateOfBirth, new Date(asOfDate));
    return born > 1900 && age > 0 ? [born + age] : [];
  });
  return years.length ? Math.max(...years) : fallback;
}

function heldToStopAge(
  planned: PlannedDerive,
  entered: Household,
  assumptions: Assumptions,
  lens: DeriveLens,
  overrides: DeriveOverrides | undefined,
): PlannedDerive {
  const at = stopAgeSolver(entered, assumptions, lens, overrides);
  const rate = (age: number) => {
    const table = resolveEffectiveSWRByHorizon(assumptions, age, planned.planToAge);
    return overrides?.tableRateOnly || age + planned.quotedAgeShift > LATEST_QUOTED_AGE ? table : spendingRate(table, planned.planToAge - age);
  };
  // Stopping earlier also keeps paying any bill that ends between then and the planned age.
  const currentYear = planYearOf(entered, lens.asOfDate, overrides?.currentYear ?? Number(lens.currentFY.slice(0, 4)));
  const sameNeed = (age: number, plannedAge: number, anchorAge: number) =>
    rate(age) >= rate(plannedAge) &&
    !entered.expenses.recurring.some(
      (r) =>
        typeof r.endYear === "number" &&
        r.endYear >= currentYear + Math.max(0, age - anchorAge) &&
        r.endYear < currentYear + Math.max(0, plannedAge - anchorAge),
    );
  // The date for a level or a member, whichever side of the planned age it falls.
  const dateFor = (
    years: number,
    anchorAge: number,
    plannedAge: number,
    solveAt: (stopAge: number) => number,
  ) => {
    // The glide, the locks before 60, NPS and the tax on withdrawals all turn on the stop age, so
    // only the plan's own age can be taken without solving it.
    const same = (age: number) => age === plannedAge;
    const notEarlier = yearsHeldToStopAge(years, anchorAge, plannedAge, same, solveAt);
    return notEarlier > years
      ? notEarlier
      : yearsBroughtToStopAge(years, anchorAge, plannedAge, same, solveAt);
  };
  const held = (field: DateField) =>
    dateFor(planned[field], planned.anchorAge, planned.targetRetirementAge, (age) => at(age, planned.anchorAge)[field]);
  // The amount test gives the age; the money must also last after a bad start from it. Where it
  // does not, the first later age that passes is the date, looked for as far as any age is quoted.
  const lasting = (
    years: number,
    spendScale = 1,
    latest = LATEST_QUOTED_AGE - planned.quotedAgeShift,
    run = overrides,
  ): number => {
    if (overrides?.amountOnly || !Number.isFinite(years)) return years;
    const first = planned.anchorAge + Math.ceil(years);
    if (first > latest) return years;
    // Every age in turn: a later one can fail after an earlier one passed (a large goal falling
    // due), so no range can be skipped.
    for (let stopAge = first; stopAge <= latest; stopAge++) {
      const passes = survivesBadStart({
        snapshot: entered, assumptions, lens, stopAge, currentYear, overrides: run, anchorAge: planned.anchorAge, spendScale,
      });
      if (passes) return stopAge === first ? years : stopAge - planned.anchorAge;
    }
    return Number.POSITIVE_INFINITY;
  };

  // In a partner's view a tried saving is that partner's; the run takes the household's.
  const memberRun = once((): typeof overrides => {
    const tried = overrides?.monthlyContributionReal;
    if (tried == null || !planned.applyMemberLens) return overrides;
    const saved = derive(entered, assumptions, { ...lens, viewingMemberId: null }, {
      ...overrides,
      monthlyContributionReal: undefined,
      plannedOnly: true,
    });
    const own = saved.individualFireByMember.find((m) => m.memberId === lens.viewingMemberId);
    const moved = saved.monthlyContribution + tried - (own?.attributableAnnualCorpusSavings ?? 0) / 12;
    return { ...overrides, monthlyContributionReal: Math.max(0, moved) };
  });

  const members = once(() =>
    planned.individualFireByMember.map((member) => {
      const own = entered.members.find((m) => m.id === member.memberId)?.targetRetirementAge;
      const ownPlannedAge = usableOverride(overrides?.targetRetirementAge, 1) ?? (own || 50);
      // The member's age at the stop, said in the first earner's age for the household.
      const runAt = (age: number) =>
        at(
          age,
          member.anchorAge,
          // Only where the two ages differ, so the other runs are shared with the household's.
          member.anchorAge === planned.anchorAge ? undefined : planned.anchorAge + (age - member.anchorAge),
        );
      const inRun = (run: PlannedDerive) =>
        run.individualFireByMember.find((m) => m.memberId === member.memberId) ?? member;
      const amountYears = dateFor(
        member.yearsToIndividualFire,
        member.anchorAge,
        ownPlannedAge,
        (age) => inRun(runAt(age)).yearsToIndividualFire,
      );
      // One person's share cannot be run alone, so the shared money is run at their date: a partner
      // is never shown an age it does not last from. The run counts the first earner's age.
      // A sole adult is the household, so theirs is never before the household's date.
      const amountDate =
        planned.individualFireByMember.length === 1 && waitsForBadStart()
          ? Math.max(amountYears, yearsToRegular)
          : amountYears;
      // A couple's date is quoted only while the older one is within the ages quoted.
      const couple = planned.individualFireByMember.length > 1;
      const latest = LATEST_QUOTED_AGE - (couple ? planned.olderAgeShift : planned.quotedAgeShift);
      // No run is made past the quoted ages, so a couple's partner is given no date there: naming
      // one would let saving more turn a date into none.
      const untried =
        !overrides?.amountOnly &&
        couple &&
        planned.anchorAge + Math.ceil(amountDate) > latest;
      const years = untried ? Number.POSITIVE_INFINITY : lasting(amountDate, 1, latest, memberRun());
      if (years === member.yearsToIndividualFire) return member;
      const age = member.anchorAge + Math.ceil(years);
      return {
        // A later stop takes their need figures from the run for that age. An earlier date keeps
        // them: "FIRE number" stays the one for the age on the plan.
        ...(!Number.isFinite(years) || years < member.yearsToIndividualFire ? member : inRun(runAt(age))),
        yearsToIndividualFire: years,
        individualFireAge: age,
      };
    }),
  );

  // A date is quoted only while the older earner is no older than the limit. The screens check
  // that limit against the first earner's age, which is enough when the first is the older one.
  const quotable = (years: number): number =>
    planned.olderAgeShift > 0 &&
    years > 0 &&
    planned.anchorAge + planned.olderAgeShift + Math.ceil(years) > LATEST_QUOTED_AGE
      ? Number.POSITIVE_INFINITY
      : years;
  const yearsToRegular = quotable(lasting(held("yearsToRegular")));
  // No screen quotes a couple's date with the older past the limit, whoever was typed first, so no
  // figure may be worked out for that date either.
  const pastLimit = pastCoupleLimit(planned, yearsToRegular);
  // The whole plan (need, chart, range) is then the one for the age work actually stops.
  const stopAge = Number.isFinite(yearsToRegular) ? planned.anchorAge + Math.ceil(yearsToRegular) : null;
  // A date held past both the planned run's own date and the target leaves that run drawing NPS
  // at a date nobody is shown. Take the target's own run, which is what the milestones card uses.
  const heldPastNps =
    stopAge != null &&
    stopAge > planned.targetRetirementAge &&
    yearsToRegular > planned.yearsToRegular &&
    entered.investments.some((i) => i.type === "NPS");
  const plan = pastLimit
    ? planned
    : heldPastNps
    ? at(planned.targetRetirementAge, planned.anchorAge)
    : stopAge == null ||
        stopAge >= planned.targetRetirementAge ||
        sameNeed(stopAge, planned.targetRetirementAge, planned.anchorAge)
      ? planned
      : at(stopAge, planned.anchorAge);
  // A date after the planned age was solved with that age's smaller need. The FIRE number shown
  // stays the planned age's, but whatever tests or draws the date must use the date's own plan.
  const late =
    !pastLimit && stopAge != null && yearsToRegular < planned.yearsToRegular ? at(stopAge, planned.anchorAge) : null;
  // No bad-start run checks these three, so they are worked out at the table rate.
  const unchecked = once(() =>
    overrides?.tableRateOnly
      ? null
      : derive(entered, assumptions, lens, { ...overrides, amountOnly: true, tableRateOnly: true }),
  );
  const plain = (field: "expectedYearsToRegular" | "yearsToLean" | "yearsToFat") =>
    unchecked()?.[field] ?? held(field);
  // Pay rises claim nothing once the bad start, not the amount, is what sets the date.
  const waitsForBadStart = once(() => yearsToRegular > held("yearsToRegular"));
  // A later expected date (pay rising less than assumed) is tested like the headline. An earlier one
  // must not lean on the smaller late-stop amount, which no run has checked with that money.
  const expectedYearsToRegular = once(() => {
    const e = held("expectedYearsToRegular");
    if (e >= yearsToRegular) return lasting(e);
    if (waitsForBadStart()) return yearsToRegular;
    const age = planned.anchorAge + Math.ceil(e);
    const smaller = rate(age) > resolveEffectiveSWRByHorizon(assumptions, age, planned.planToAge);
    return smaller ? Math.min(plain("expectedYearsToRegular"), yearsToRegular) : e;
  });
  // Lean spends less than Regular and Fat more, so neither crosses the Regular date. Each is also
  // run at its own spending: the amount alone can be met where that money runs out.
  const yearsToLean = once(() =>
    Math.min(lasting(Math.min(plain("yearsToLean"), yearsToRegular), assumptions.leanMultiplier), yearsToRegular),
  );
  const yearsToFat = once(() =>
    lasting(Math.max(plain("yearsToFat"), yearsToRegular), assumptions.fatMultiplier),
  );
  const household = Number.isFinite(yearsToRegular) ? planned.anchorAge + Math.ceil(yearsToRegular) : null;
  // The money meets this plan's need today, yet the date is later: stopping sooner takes more, and
  // the chart's early years must show that bigger need instead of a line already crossed.
  const clamped =
    household != null && yearsToRegular > 0 && plan.fireWithdrawableCorpus >= plan.fireNumber;
  const needAt = (ageYears: number) => Math.max(1, plan.effectiveSWR / rate(ageYears));
  const projection = clamped
    ? plan.projection.map((p) => ({
        ...p,
        targetForLean: p.targetForLean * needAt(p.ageYears),
        targetForRegular: p.targetForRegular * needAt(p.ageYears),
        targetForFat: p.targetForFat * needAt(p.ageYears),
      }))
    : (late ?? plan).projection;
  // The chart's markers must not show a level as met before its date.
  const marker = <C extends PlannedDerive["crossovers"]["lean"]>(crossover: C, years: number): C => {
    if (crossover.year == null || crossover.yearsFromNow == null) return crossover;
    const short = Math.floor(years) - crossover.yearsFromNow;
    if (!(short > 0)) return crossover;
    const year = crossover.year + short;
    const point = Number.isFinite(year) ? projection.find((p) => p.year === year) : undefined;
    return point
      ? { ...crossover, year, age: point.ageYears, yearsFromNow: crossover.yearsFromNow + short }
      : { ...crossover, year: null, age: null, yearsFromNow: null };
  };
  // The bridge must not name an earlier age than the date shown, or "now" when the date is later.
  const waitsForAge = planned.waitsForAge || (late != null && late.yearsToRegular < yearsToRegular - 1e-9);
  const dated = late ?? plan;
  const bridge =
    dated.bridgeCoverage &&
    household != null &&
    (waitsForAge ||
      yearsToRegular > planned.yearsToRegular ||
      (yearsToRegular > 0 && dated.bridgeCoverage.effectiveFireAge <= planned.anchorAge))
      ? {
          ...dated.bridgeCoverage,
          effectiveFireAge: Math.max(dated.bridgeCoverage.effectiveFireAge, household),
          corpusOnlyFireAge: Math.max(dated.bridgeCoverage.corpusOnlyFireAge, household),
        }
      : dated.bridgeCoverage;

  const crossovers = once(() => ({
    lean: marker((late ?? plan).crossovers.lean, yearsToLean()),
    regular: marker((late ?? plan).crossovers.regular, yearsToRegular),
    fat: marker((late ?? plan).crossovers.fat, yearsToFat()),
  }));

  return withChanges(plan, {
    latePlan: late,
    projection,
    get crossovers() {
      return crossovers();
    },
    bridgeCoverage: bridge,
    dateHeld: planned.dateHeld || yearsToRegular > planned.yearsToRegular,
    // The money is enough before this date, but only for stopping at this age or later.
    waitsForAge,
    // The plan for stopping a year sooner: what a lever has to pay for to move a date that waits.
    soonerPlan:
      waitsForAge && stopAge != null ? at(stopAge - 1, planned.anchorAge) : null,
    targetRetirementAge: planned.targetRetirementAge,
    // The chart's target lines and markers are priced for stopping at this age.
    chartStopAge: (late ?? plan).targetRetirementAge,
    yearsToRegular,
    earnsPast60: earnsPast60For(planned.salariedPartners, yearsToRegular, planned.planToAge, planned.anchorAge, planned.olderAgeShift),
    corpusOnlyYearsToRegular: Math.min(held("corpusOnlyYearsToRegular"), yearsToRegular),
    get expectedYearsToRegular() {
      return expectedYearsToRegular();
    },
    get expectedFireAgeBasis() {
      return expectedYearsToRegular() < yearsToRegular - 1e-9 ? planned.expectedFireAgeBasis : null;
    },
    get yearsToLean() {
      return yearsToLean();
    },
    get yearsToFat() {
      return yearsToFat();
    },
    householdFireAge: household,
    get expectedFireAge() {
      const years = expectedYearsToRegular();
      return Number.isFinite(years) ? planned.anchorAge + Math.ceil(years) : null;
    },
    salaryStops: salaryStopsThatMatter(plan.salaryStops, yearsToRegular),
    goalShortfalls: (late ?? plan).goalShortfalls,
    get individualFireByMember() {
      return members();
    },
  });
}

function deriveAtPlannedAge(
  entered: Household,
  assumptions: Assumptions,
  lens: DeriveLens,
  overrides?: DeriveOverrides,
) {
  // F9: goals priced abroad are brought up to this year's rupees first.
  const household = withPricedForeignGoals(
    entered,
    overrides?.currentYear ?? Number(lens.currentFY.slice(0, 4)),
  );
  const solve = (npsExitYears: number, taxStopYears?: number) =>
    deriveWithNpsExit(household, assumptions, lens, overrides, npsExitYears, taxStopYears);
  const today = solve(0);
  // "What do I need to stop at age X" takes NPS at X, not at the current pace's date. The tax on
  // withdrawals is already worked out for the age it passes as the target.
  const pinnedYears = usableOverride(overrides?.npsExitYears, 0);
  if (pinnedYears != null) return solve(pinnedYears);
  if (!Number.isFinite(today.yearsToRegular)) return today;
  // ADR-0009: which money can be sold turns on whether work stops before 60. When the date reached
  // falls on the other side of 60 from the hoped-for age, the tax is worked out for that date.
  const stopAge = today.anchorAge + Math.floor(today.yearsToRegular);
  // Money locked to 60 opens at its owner's own 60, whoever was typed first.
  const onDate = lens.asOfDate
    ? new Date(lens.asOfDate)
    : new Date(overrides?.currentYear ?? Number(lens.currentFY.slice(0, 4)), 3, 1);
  const toYounger = partnerAgeGaps(household, onDate).younger;
  const sixty = 60 - toYounger;
  const first = household.members.find((m) => isEarningMember(m, household.businesses));
  const firstAge = first ? ageFromDOB(first.dateOfBirth, onDate) : 0;
  // The first earner's age at which each holder of locked money turns 60.
  const opensAt = household.investments
    .filter((i) => i.type === "PPF" || i.type === "EPF_VPF" || i.type === "NPS")
    .flatMap((i) =>
      household.members.filter((m) =>
        i.ownerId === JOINT_DEDUCTION_OWNER ? isAdultRole(m.role) : m.id === i.ownerId,
      ),
    )
    .map((m) => ageFromDOB(m.dateOfBirth, onDate))
    .filter((age) => age > 0 && firstAge > 0)
    .map((age) => 60 - (age - firstAge));
  const crosses60 = [sixty, ...opensAt].some((at) => stopAge >= at !== today.targetRetirementAge >= at);
  if (!crosses60 && !household.investments.some((i) => i.type === "NPS")) return today;
  // NPS is taken when work stops, so solve again with the balance and exit rule as they will be
  // then. A third pass settles the date; the later of the two is the one kept.
  const at = (years: number) => solve(years, Math.floor(years));
  const second = at(today.yearsToRegular);
  if (!Number.isFinite(second.yearsToRegular)) return second;
  const third = at(second.yearsToRegular);
  const later = third.yearsToRegular >= second.yearsToRegular ? third : second;
  // The NPS exit rule changes after 15 years in it and at 60, so the passes can keep swapping
  // sides and neither date is right for the rule it was worked out with. Take the first year in
  // which stopping, with NPS taken on that year's rule, is enough: one run gives date and figures.
  const asOf = lens.asOfDate
    ? new Date(lens.asOfDate)
    : new Date(overrides?.currentYear ?? Number(lens.currentFY.slice(0, 4)), 3, 1);
  const holders = household.members.filter((m) =>
    household.investments.some((i) => i.type === "NPS" && i.ownerId === m.id),
  );
  const npsRuleAt = (years: number) => {
    const n = Math.floor(years);
    return holders
      .map((m) => npsExitType(m.salary?.employerSector, ageFromDOB(m.dateOfBirth, asOf) + n, n))
      .join();
  };
  // The years the kept pass was solved for, against the years it then answers with.
  const solvedFor = later === third ? second.yearsToRegular : today.yearsToRegular;
  if (
    // Or it was solved with NPS taken in another year than the one it answers with.
    ((holders.length > 0 && Math.floor(solvedFor) !== Math.floor(later.yearsToRegular)) ||
      npsRuleAt(solvedFor) !== npsRuleAt(later.yearsToRegular) ||
      npsRuleAt(second.yearsToRegular) !== npsRuleAt(third.yearsToRegular))
  ) {
    const first = Math.floor(Math.min(second.yearsToRegular, third.yearsToRegular));
    // Stops past any working life are not searched.
    const last = Math.min(Math.floor(later.yearsToRegular), LAST_WORKING_AGE_SEARCHED - later.anchorAge);
    for (let n = first; n <= last; n++) {
      const run = at(n);
      if (!(run.yearsToRegular < n + 1)) continue;
      const years = Math.max(run.yearsToRegular, n);
      if (years > later.yearsToRegular) break;
      // Taken only if stopping then, asked the way the age slider asks, agrees on both the date and
      // the money: otherwise the cautious pass is kept.
      const stop = Math.ceil(years);
      const check = deriveWithNpsExit(
        household,
        assumptions,
        lens,
        { ...overrides, targetRetirementAge: later.anchorAge + stop },
        stop,
      );
      if (!(check.yearsToRegular <= stop && run.fireNumber >= check.fireNumber * 0.99 && run.fireNumber <= check.fireNumber * 1.05)) continue;
      if (years === run.yearsToRegular) return run;
      return withChanges(run, {
        yearsToRegular: years,
        salaryStops: salaryStopsThatMatter(run.salaryStops, years),
        corpusOnlyYearsToRegular: Math.min(run.corpusOnlyYearsToRegular, years),
        householdFireAge: run.anchorAge + Math.floor(years),
        expectedFireAgeBasis: run.expectedYearsToRegular < years ? run.expectedFireAgeBasis : null,
        // Enough before this, but on the earlier rule: nothing may name an earlier date or age.
        dateHeld: true,
        waitsForAge: true,
      });
    }
  }
  // The two passes can flip across 60: unlocked it lands before 60, locked after. Stopping at 60
  // then works, so the headline date is 60 and not the later locked one. Only the headline moves:
  // Lean, Fat and the hike date keep the cautious locked figures.
  const to60 = sixty - later.anchorAge;
  const flips =
    later.taxProfile.mixes.length > 1 &&
    later.anchorAge + later.yearsToRegular > sixty &&
    Math.min(second.yearsToRegular, third.yearsToRegular) <= to60;
  if (!flips) return later;
  // Say 60 only if stopping at 60, taxed and unlocked as of then, really gets there.
  const atSixty = deriveWithNpsExit(
    household,
    assumptions,
    lens,
    { ...overrides, targetRetirementAge: sixty },
    to60,
  );
  if (!(atSixty.yearsToRegular <= to60)) return later;
  return withChanges(later, {
    yearsToRegular: to60,
    salaryStops: salaryStopsThatMatter(later.salaryStops, to60),
    corpusOnlyYearsToRegular: Math.min(later.corpusOnlyYearsToRegular, to60),
    householdFireAge: sixty,
    expectedFireAgeBasis:
      later.expectedYearsToRegular < to60 ? later.expectedFireAgeBasis : null,
  });
}

/** A stop at which the older of two partners is past the oldest age the screens quote. */
function pastCoupleLimit(
  run: { anchorAge: number; olderAgeShift: number; quotedAgeShift: number },
  years: number,
): boolean {
  const apart = run.olderAgeShift > 0 || run.quotedAgeShift < 0;
  return apart && Number.isFinite(years) && run.anchorAge + run.olderAgeShift + Math.ceil(years) > LATEST_QUOTED_AGE;
}

const LAST_WORKING_AGE_SEARCHED = 75;
/** Most salaried jobs end at about this age, so pay counted after it is named on screen. */
const USUAL_RETIREMENT_AGE = 60;

function earnsPast60For(
  partners: { memberId: string; name: string; age: number }[],
  years: number,
  planToAge: number,
  anchorAge: number,
  olderBy: number,
): { memberId: string; name: string; untilAge: number }[] {
  // A date the screen does not quote needs no condition under it.
  if (!(years > 0 && isAnswerAge(anchorAge + Math.ceil(years), planToAge, anchorAge, olderBy))) return [];
  return partners.flatMap((p) => {
    const untilAge = p.age + Math.ceil(years);
    return untilAge > USUAL_RETIREMENT_AGE ? [{ memberId: p.memberId, name: p.name, untilAge }] : [];
  });
}

/** A salary that ends before the date is reached is worth telling the user about. */
function salaryStopsThatMatter<T extends { inYears: number }>(stops: T[], yearsToFire: number): T[] {
  return stops.filter((x) => x.inYears < yearsToFire);
}

function deriveWithNpsExit(
  household: Household,
  assumptions: Assumptions,
  lens: DeriveLens,
  overrides: DeriveOverrides | undefined,
  /** Years from today at which NPS is taken (0 ⇒ today's balance). */
  npsExitYears: number,
  /** Years from today at which work stops, for the tax on withdrawals. Unset ⇒ the target age. */
  taxStopYears?: number,
) {
  const contributionOverride = usableOverride(overrides?.monthlyContributionReal, 0);
  const targetAgeOverride = usableOverride(overrides?.targetRetirementAge, 1);
  const members = household.members;
  // gh #67: earning is DERIVED from labour income (salary / active business), not a role flag.
  const earners = members.filter((m) => isEarningMember(m, household.businesses));
  const isSolo = members.length <= 1;

  // #22 ROOT FIX: the member lens applies ONLY when a member is EXPLICITLY selected
  // (`viewingMemberId` set). With no explicit selection ("All" / the default view),
  // aggregate the WHOLE household. The old `!isFamilyView` default silently scoped a
  // dual-income household to the PRIMARY EARNER (`?? earners[0]`), so the headline
  // divided a household FIRE target (funds both spouses + kids) by ONE earner's
  // savings → an incoherent FIRE age (Sharmas age 81 vs the true household 62). When
  // not lensed, the entire engine — income, tax, AND FIRE adequacy — runs on the
  // household, so every consumer is coherent by construction.
  //
  // #66: "Viewing as <member>" and "Family view" are ORTHOGONAL — selecting a member
  // lenses the member-attributable DISPLAY surfaces regardless of the family-view toggle
  // (the global app-bar control implies whole-app filtering). The gate no longer keys off
  // `!isFamilyView`. Crucially this is still DISPLAY-ONLY: the lensedScope/householdScope
  // split below routes FIRE/adequacy/expenses through the HOUSEHOLD scope, so the headline
  // stays invariant to member selection (the #22/#23 honesty guardrail — locked by
  // headline-plausibility.spec). The member lens re-scopes only what a single person "owns":
  // their income/tax display + their investments/liabilities/insurance/business slices.
  const applyMemberLens = !isSolo && lens.viewingMemberId != null;
  const effectiveLensMemberId: string | null = applyMemberLens ? lens.viewingMemberId : null;
  const lensedMemberIds: Set<string> = applyMemberLens && effectiveLensMemberId
    ? new Set([effectiveLensMemberId])
    : new Set(members.map((m) => m.id));

  // Match a record's ownerId against the lens. "Joint" always visible.
  function ownerMatches(ownerId: string): boolean {
    if (!applyMemberLens) return true;
    if (ownerId === "Joint") return true;
    return lensedMemberIds.has(ownerId);
  }

  const lensedMembers = members.filter((m) => lensedMemberIds.has(m.id));
  const lensedEarners = lensedMembers.filter((m) => isEarningMember(m, household.businesses));
  const lensedInvestments = household.investments.filter((i) => ownerMatches(i.ownerId));
  const lensedLiabilities = household.liabilities.filter(
    (l) => ownerMatches(l.ownerId) || l.isSharedWithSpouse,
  );
  const lensedInsurance = household.insurance.filter((p) =>
    applyMemberLens ? lensedMemberIds.has(p.insuredPersonId) : true,
  );
  // #66: member-attributable DISPLAY collections for the income Business/Other-Sources screens —
  // owned by the lensed member (+ "Joint" always visible). These are DISPLAY-only, exactly like
  // lensedInvestments/Liabilities/Insurance; the FIRE adequacy leg still reads the HOUSEHOLD scope
  // via computeScope below, so adding these does not move the headline (#23 split preserved).
  const lensedBusinesses = household.businesses.filter((b) => ownerMatches(b.ownerId));
  const lensedOtherIncome = household.otherIncome.filter((o) => ownerMatches(o.ownerId));

  // #81 Phase 1: member-attributable itemised-expense DISPLAY collections (mirror of
  // lensedInvestments). A lensed adult sees their OWN itemised lines + the always-shared
  // "Household" lines (lib/expense-attribution → expenseOwnerMatches, keyed on "Household"
  // not "Joint"); the consolidated (no-lens) view sees everything. The `avgMonthly` lump is
  // un-itemisable → always Household → visible in both. CRUCIAL: this is DISPLAY-only — the
  // FIRE/household total still reads the WHOLE household via `annualExpensesToday`
  // (householdScope) below, so the headline stays invariant to member selection (contract §2
  // decision 7 / the #22/#23 honesty guardrail). On the default lens these equal the full
  // lists + `totalMonthlyExpenses` byte-for-byte.
  const expenseLensMatches = (ownerId: string | undefined): boolean =>
    expenseOwnerMatches(ownerId ?? EXPENSE_OWNER_HOUSEHOLD, applyMemberLens, lensedMemberIds);
  const lensedRecurringExpenses = household.expenses.recurring.filter((r) =>
    expenseLensMatches(r.ownerId),
  );
  const lensedPlannedExpenses = household.expenses.plannedFuture.filter((p) =>
    expenseLensMatches(p.ownerId),
  );
  const lensedMonthlyExpenses =
    household.expenses.avgMonthly +
    lensedRecurringExpenses.reduce(
      (s, r) => s + toMonthly({ amount: r.amount, period: r.frequency }),
      0,
    );

  // #23 ROOT FIX: FIRE adequacy is inherently HOUSEHOLD — the family funds one shared corpus and
  // retires together — so an EXPLICIT member drill-down must NOT move the FIRE number/corpus/savings/
  // age. Only the income/tax DISPLAY (annualIncome, fyTax/annualTax, deductions, the tax recommendation)
  // lenses to the selected member. To honour both, the scope-dependent block below is computed via the
  // `computeScope(memberIds)` helper, run TWICE: once over the LENSED set (→ the 4 DISPLAY fields) and
  // once over the WHOLE HOUSEHOLD (→ everything adequacy reads). When `applyMemberLens` is false the two
  // member-sets are identical, so the household scope IS the lensed scope and the default path stays
  // byte-identical. FinTech-validated "option B" (route adequacy through the unlensed path), gh-issue #23.
  const householdMemberIds: Set<string> = new Set(members.map((m) => m.id));

  // Anchor age — effective-lens member's age if lensed, else primary earner. For the HOUSEHOLD
  // adequacy scope the anchor is always the primary earner (passing applyForScope=false collapses
  // to the no-lens branch), so the household ages match the default path exactly.
  function anchorAgeFor(applyForScope: boolean): number {
    if (applyForScope) {
      const m = members.find((x) => x.id === effectiveLensMemberId);
      if (m) return ageFromDOB(m.dateOfBirth, pinnedAsOf);
    }
    if (earners[0]) return ageFromDOB(earners[0].dateOfBirth, pinnedAsOf);
    // A household where nobody earns (already retired) is not 30: the locked-money check counts
    // the years to 60 from this age. The youngest adult is the cautious choice.
    const ages = members
      .filter((m) => isAdultRole(m.role))
      .map((m) => ageFromDOB(m.dateOfBirth, pinnedAsOf))
      .filter((a) => a > 0);
    return ages.length ? Math.min(...ages) : 30;
  }
  /**
   * One target for the household, whichever adult was typed first: the earliest year that either
   * earning partner typed (the cautious end, as an earlier stop needs more money), said in the
   * first earner's age. For a couple, a year already passed means now. A blank is not a choice.
   */
  function householdTargetAge(): number {
    const ownerAge = earners[0] ? ageFromDOB(earners[0].dateOfBirth, pinnedAsOf) : 0;
    const entered = coupleEarners.flatMap((m) =>
      m.targetRetirementAge ? [{ member: m, target: m.targetRetirementAge }] : [],
    );
    // Nothing typed at all: 50 for the youngest.
    const youngest = [...coupleEarners].sort((a, b) => (a.dateOfBirth < b.dateOfBirth ? 1 : -1))[0];
    const choices = entered.length ? entered : youngest ? [{ member: youngest, target: 50 }] : [];
    const inOwnerAge = choices.map(({ member, target }) => {
      const own = ageFromDOB(member.dateOfBirth, pinnedAsOf);
      if (!(own > 0 && ownerAge > 0)) return target;
      const years = coupleEarners.length > 1 ? Math.max(target - own, 0) : target - own;
      return years + ownerAge;
    });
    return inOwnerAge.length ? Math.min(...inOwnerAge) : 50;
  }
  function targetRetirementAgeFor(applyForScope: boolean): number {
    // T-377: the hero slider's "what if I retired at N" — applied to EVERY scope so the
    // horizon-dependent layers (SWR, glide path, bridge window) all move with it.
    if (!applyForScope && overrides?.householdTargetAge != null) return overrides.householdTargetAge;
    if (targetAgeOverride != null) return targetAgeOverride;
    if (applyForScope) {
      const m = members.find((x) => x.id === effectiveLensMemberId);
      if (m?.targetRetirementAge) return m.targetRetirementAge;
    }
    return householdTargetAge();
  }
  function planToAgeFor(applyForScope: boolean): number {
    if (applyForScope) {
      const m = members.find((x) => x.id === effectiveLensMemberId);
      if (m?.planToAge) return m.planToAge;
    }
    // gh #34: the household plan horizon must cover the LONGEST-LIVED adult — including a
    // non-earning (homemaker) spouse, who has no income but whose longevity still has to be
    // funded. Keying off earners[0] alone under-provisioned a surviving non-earning spouse.
    // Issue 260: each adult's end age is restated as the main earner's age in that same year, so a
    // younger spouse lengthens the horizon by the age gap as well. Only a spouse or partner (or an
    // adult with no relation entered) is restated: a grown child or sibling is not someone the
    // money is planned to outlive by decades.
    const anchorNow = anchorAgeFor(false);
    const adults = members.filter((m) => isAdultRole(m.role));
    const typed = (m: (typeof members)[number]) =>
      typeof m.planToAge === "number" && m.planToAge > 0 ? m.planToAge : 0;
    // A blank is 90, or the other partner's age if that is later, whoever was typed first. It is
    // filled only for the earning couple and for someone entered as a spouse or partner.
    const blankPlanTo = Math.max(90, ...adults.filter(isPartnerAdult).map(typed));
    const inCouple = (m: (typeof members)[number]) =>
      coupleEarners.includes(m) || /\b(spouse|partner|wife|husband)\b/i.test(m.relation ?? "");
    const adultPlanTos = adults.flatMap((m) => {
      const planTo = typed(m) || (isPartnerAdult(m) && inCouple(m) ? blankPlanTo : 0);
      if (!planTo) return [];
      const age = isPartnerAdult(m) ? ageFromDOB(m.dateOfBirth, pinnedAsOf) : 0;
      return [age > 0 && anchorNow > 0 ? planTo - age + anchorNow : planTo];
    });
    return adultPlanTos.length ? Math.max(...adultPlanTos) : 90;
  }

  // ADR-0006 Phase 1d: injected, never read from the wall clock here — `derive()` is a pure
  // kernel and a golden master that shifts on 1 January (goals one year nearer ⇒ one year less
  // inflation ⇒ FIRE optimistically earlier) is not a golden master. See `DeriveOverrides.currentYear`.
  // Declared HERE (ahead of the expense legs) because #176's horizon split reads it too.
  const currentCalendarYear =
    // Last resort (an unparseable FY): year 0, which puts every dated goal beyond the horizon so
    // it inflates throughout — the conservative reading, never a goal treated as already paid.
    planYearOf(
      household,
      lens.asOfDate,
      usableOverride(overrides?.currentYear, 1900) ?? financialYearStartYear(lens.currentFY) ?? 0,
    );

  // #176 round 3: `anchorAgeFor` used to call `ageFromDOB(dob)` with NO reference date, so it
  // defaulted to the real wall clock — a member's derived age (hence the whole headline) could
  // shift mid-FY as the CALENDAR DATE ticked over, completely independent of `currentCalendarYear`
  // above. Round 3 pinned this to 1 April of the FY start year, which made age deterministic
  // WITHIN an FY — but 1 April is up to 12 months in the PAST for most of the year (today,
  // 2026-09-29, is FY 2026-27, whose 1 April was 6 months ago), so every member came out up to a
  // year YOUNGER than they actually are — an OPTIMISTIC error (younger ⇒ more working years ⇒
  // lower required contribution; caught by `inflation-frame-invariant.spec.ts`'s iyers case
  // moving 183414 -> 163599, -11%, outside the ±8% honesty allowance).
  //
  // #176 follow-up: honour an explicit `lens.asOfDate` (the app sets this to the REAL wall-clock
  // date at the composable boundary, `useFireDerive.ts`) so a member's age matches what their own
  // profile shows today. The 1-April fallback is kept ONLY for the dozens of existing callers
  // that never set `asOfDate` — `derive()` must never throw on a lens that omits it.
  const pinnedAsOf = lens.asOfDate ? new Date(lens.asOfDate) : new Date(currentCalendarYear, 3, 1);
  /**
   * Added to a first-earner age to get the youngest earner's age in the same year. The limit on
   * quoted ages reads that, so it does not move with the typing order.
   */
  const earnerAgeGaps = partnerAgeGaps(household, pinnedAsOf);
  const coupleEarners = coupleEarnersOf(household);
  const quotedAgeShift = earnerAgeGaps.younger;

  // Household-level monthly expenses (joint pool) — scope-independent base.
  //
  // #176: this is the ACCUMULATION bill — every recurring line the household is paying TODAY,
  // `endYear` or not. It feeds `annualExpensesToday`, hence the savings residual, hence the corpus
  // inflow, and it is also the figure the UI shows as "what we spend". A line that ends in 2036 is
  // genuinely money leaving the household this month, so it MUST stay here.
  const totalMonthlyExpenses =
    household.expenses.avgMonthly +
    household.expenses.recurring.reduce(
      (s, r) => s + toMonthly({ amount: r.amount, period: r.frequency }),
      0,
    );

  /**
   * #176 — THE HORIZON SPLIT. `RecurringExpenseLine.endYear` is a CALENDAR year and it is
   * INCLUSIVE: the line is paid THROUGH that year (its two producers derive it from the loan
   * amortisation end — `amortization.ts` returns `startYear + floor((endMonth - 1) / 12)` — and
   * from `Liability.derivedEndYear`, the year the last EMI falls in).
   *
   * A line that has ENDED by the time the household retires is not retirement spending: the
   * corpus never has to fund it, so capitalising it at the SWR inflates the FIRE number by
   * `annualAmount / SWR` for money nobody will spend. Before this split, `derive()` never read
   * `endYear` at all and one undifferentiated total fed BOTH legs (gh #176).
   *
   * CONVENTION (stated, not implied): a line is EXCLUDED from the retirement base only when it
   * ends STRICTLY BEFORE the first retirement calendar year — `endYear < retirementCalendarYear`.
   * `endYear === retirementCalendarYear` means the last payment falls INSIDE the first retirement
   * year, so the line is RETAINED. That is the conservative boundary: retaining a line can only
   * ever make the target larger, and for the salaried accumulator an over-stated target is the
   * safe error while an under-stated one is the Tier-0 honesty failure.
   *
   * WHICH YEAR (the non-loop): the retirement year is derived from the `targetRetirementAge` the
   * kernel has ALREADY resolved (member field / hero-slider override / the 50 default), never from
   * the solved FIRE age. The FIRE age depends on the FIRE number which depends on this base, so
   * keying off it would be a fixed point — solved by iteration, non-deterministic under a
   * golden-master gate, and it would make the target move when the user's savings move (an
   * expense base that reacts to returns is not an expense base). The target age is the horizon the
   * user is planning TO, and it is the same age every other horizon-dependent layer already reads
   * (the SWR, the glide path, the bridge window), so the base is now consistent with them.
   *
   * A line with NO `endYear` is perpetual and always counted — every pre-#176 household is
   * therefore byte-identical.
   */
  function recurringEndsBeforeRetirement(
    line: { endYear?: number },
    anchorAgeForScope: number,
    targetRetirementAgeForScope: number,
  ): boolean {
    const endYear = line.endYear;
    if (typeof endYear !== "number" || !Number.isFinite(endYear)) return false;
    const yearsToRetirement = Math.max(0, targetRetirementAgeForScope - anchorAgeForScope);
    const retirementCalendarYear = currentCalendarYear + yearsToRetirement;
    return endYear < retirementCalendarYear;
  }

  /**
   * #176 — the annual ₹ of recurring lines that have ENDED by retirement, i.e. the amount the
   * ACCUMULATION bill carries but the RETIREMENT base must not. Computed over the same line set
   * and with the same `toMonthly` conversion as `totalMonthlyExpenses`, so the two can never drift
   * apart, and returned as a SUBTRACTION rather than a second total for exactly that reason.
   */
  function endedByRetirementAnnual(
    lines: readonly { endYear?: number; amount: number; frequency: Parameters<typeof toMonthly>[0]["period"] }[],
    anchorAgeForScope: number,
    targetRetirementAgeForScope: number,
  ): number {
    return (
      lines.reduce(
        (s, r) =>
          recurringEndsBeforeRetirement(r, anchorAgeForScope, targetRetirementAgeForScope)
            ? s + toMonthly({ amount: r.amount, period: r.frequency })
            : s,
        0,
      ) * 12
    );
  }

  const cfg = getTaxConfigForFY(lens.currentFY);

  /**
   * Compute the income → deductions → tax → marginal-rate → savings → corpus → ages bundle for a
   * given member-set. `scoped` is true ONLY for the lensed-drill-down call (so the anchor/expense
   * scoping that lensing implies fires); the household call passes false and reproduces the no-lens
   * path. Called twice (lensed + household, gh-issue #23) — when no member lens applies the two calls
   * have identical inputs and return identical bundles, keeping the default path byte-identical.
   */
  function computeScope(scopeMemberIds: Set<string>, scoped: boolean) {
    const scopeIsLensed = scoped && applyMemberLens;
    const scopeMembers = members.filter((m) => scopeMemberIds.has(m.id));
    const scopeEarners = scopeMembers.filter((m) => isEarningMember(m, household.businesses));
    const scopeOwnerMatches = (ownerId: string): boolean => {
      if (!scopeIsLensed) return true;
      if (ownerId === "Joint") return true;
      return scopeMemberIds.has(ownerId);
    };
    const scopeInvestments = household.investments.filter((i) => scopeOwnerMatches(i.ownerId));
    const scopeLiabilities = household.liabilities.filter(
      (l) => scopeOwnerMatches(l.ownerId) || l.isSharedWithSpouse,
    );
    const scopeInsurance = household.insurance.filter((p) =>
      scopeIsLensed ? scopeMemberIds.has(p.insuredPersonId) : true,
    );
    const scopeBusinesses = household.businesses.filter((b) => scopeOwnerMatches(b.ownerId));
    const scopeOtherIncome = household.otherIncome.filter((o) => scopeOwnerMatches(o.ownerId));

    const anchorAge = anchorAgeFor(scopeIsLensed);
    const targetRetirementAge = targetRetirementAgeFor(scopeIsLensed);
    const planToAge = planToAgeFor(scopeIsLensed);

    // Annual income totals (scoped).
    const salaryIncome = scopeEarners.reduce((s, m) => s + (m.salary?.annualCTC ?? 0), 0);
    const otherTaxable = scopeOtherIncome
      .filter((o) => !o.isTaxExempt)
      .reduce((s, o) => s + toAnnual({ amount: o.amount, period: o.frequency }), 0);
    const otherExempt = scopeOtherIncome
      .filter((o) => o.isTaxExempt)
      .reduce((s, o) => s + toAnnual({ amount: o.amount, period: o.frequency }), 0);
    // §24a/§24b/municipal-tax/§71 collapse of let-out rent → taxable house-property income.
    // Reduces TAXABLE income ONLY — the landlord still receives full rent as CASH (and the home-loan
    // EMI is a separate household expense), so rentalTaxDeduction is subtracted from the tax
    // grossIncome below, NEVER from annualIncome.total / annualSavings (gh-issue #29 / #32). The math
    // lives in computeHousePropertyTax — the single source of truth shared with /tax-planning so the
    // FIRE-model tax and the tax-planning screen can never diverge (gh-issue #65).
    const { rentalTaxDeduction } = computeHousePropertyTax(scopeOtherIncome);
    const businessShare = scopeBusinesses.reduce(
      (s, b) => s + toAnnual({ amount: b.annualProfit, period: b.frequency }) * (b.sharePercent / 100),
      0,
    );
    const annualIncome = {
      salaryIncome,
      otherTaxable,
      otherExempt,
      businessShare,
      total: salaryIncome + otherTaxable + otherExempt + businessShare,
    };

    // Expenses: household pool is always whole-household (joint) per D6; auto-flow
    // lines tied to lensed insurance/loans only count when those are visible.
    // #176: the recurring lines VISIBLE to this scope, extracted as a list so the accumulation
    // total and the retirement-base subtraction below are computed over the SAME set (a second
    // hand-rolled filter is how the two legs would silently diverge again).
    const scopeRecurring = (() => {
      if (!scopeIsLensed) return household.expenses.recurring;
      const insuranceIds = new Set(scopeInsurance.map((p) => p.id));
      const loanIds = new Set(scopeLiabilities.map((l) => l.id));
      return household.expenses.recurring.filter((r) => {
        if (r.source === "auto-insurance" && r.sourceRefId && !insuranceIds.has(r.sourceRefId)) return false;
        if (r.source === "auto-loan" && r.sourceRefId && !loanIds.has(r.sourceRefId)) return false;
        return true;
      });
    })();
    // The ACCUMULATION bill — every visible line, `endYear` or not (#176: this leg must not change).
    const annualExpensesToday = scopeIsLensed
      ? (household.expenses.avgMonthly +
          scopeRecurring.reduce((s, r) => s + toMonthly({ amount: r.amount, period: r.frequency }), 0)) *
        12
      : totalMonthlyExpenses * 12;
    // #176: the slice of that bill which has ENDED by `targetRetirementAge` — subtracted from the
    // RETIREMENT expense base only. Zero for every household whose lines carry no `endYear`.
    const endedByRetirementAnnualExpenses = endedByRetirementAnnual(
      scopeRecurring,
      anchorAge,
      targetRetirementAge,
    );

    // Single source of truth for deductions — audit-grounded deriveDeductions()
    // over the SCOPED subset so the recommendation + fyTax match /tax-planning.
    const scopeDeductions = deriveDeductions({
      ...household,
      // members MUST be scoped too: section80CCD2 sums members' employerNpsAnnual, and
      // grossIncome below is built from scopeEarners only. Passing full household.members
      // here would deduct the whole household's employer NPS from a single lensed earner's
      // income (understating tax / overstating FIRE). Scope it to the scope's earners.
      members: scopeEarners,
      investments: scopeInvestments,
      liabilities: scopeLiabilities,
      insurance: scopeInsurance,
    }, { asOfDate: todayIsoLocal(pinnedAsOf) });
    const estimatedDeductionsForOld = scopeDeductions.totalDeductions;
    // ===== #87 — the household's tax is the SUM of each earning adult's OWN tax =====
    //
    // India taxes each adult SEPARATELY. This block used to run ONE `recommendRegime` +
    // `computeTax` over the POOLED household income (Σ salaries + business + other − rental
    // collapse), a single-filer model. That pushed the second earner's whole income through the
    // first earner's marginal slabs and granted only ONE basic exemption / standard deduction /
    // 87A rebate for the household — always OVERSTATING tax for a dual-earner household (measured
    // on the seeds: ₹2.5L–₹6.4L/yr too much), hence understating savings and pushing the honest
    // FIRE date LATER than the truth. Single-earner households are byte-identical.
    //
    // `perAssesseeHouseholdTax` is the ONE derivation shared with /tax-planning's per-earner
    // cards, so the card sum equals this kernel figure to the rupee (spec-locked). Attribution
    // conventions (own 100% / Joint at the complementary split / unowned → anchor adult) are
    // documented on the helper.
    const perAssesseeTax = perAssesseeHouseholdTax(
      household,
      {
        members: scopeMembers,
        businesses: scopeBusinesses,
        otherIncome: scopeOtherIncome,
      },
      lens.currentFY,
      assumptions.householdSplitPercent ?? 50,
      pinnedAsOf,
    );
    const annualTax = perAssesseeTax.totalTax;

    /**
     * The household-level tax DISPLAY bundle, synthesized from the per-assessee returns so every
     * existing consumer (`fire.fyTax`, `fire.householdTaxRecommendation`, the dashboard tile, the
     * nudge/lever/digest regime reads) keeps its shape. It is a ROLL-UP, not a second derivation:
     * `totalTax` is the Σ above, `taxableIncome`/`estimatedDeductions` are Σ over assessees, and
     * the reported regime is the one the LARGEST earner picked — the bracket a marginal household
     * rupee actually lands in. `effectiveRate` is re-derived off the pooled gross so the
     * percentage a user reads still divides the household's real tax by the household's real
     * taxable gross.
     */
    const pooledTaxGross =
      annualIncome.salaryIncome +
      annualIncome.businessShare +
      annualIncome.otherTaxable -
      rentalTaxDeduction; // §24a/§24b/municipal-tax/§71 collapse rent to taxable HP — cash stays full (#29/#32)
    // #87 round 1: the Old/New comparison is per person too — `oldTax`/`newTax` are what the
    // household would pay if EVERY adult filed under that regime, each on their own return. The
    // reported regime is the LARGEST assessee's pick (the bracket a marginal household rupee lands
    // in); the household actually pays `annualTax` (each adult's own cheaper regime), which can be
    // below both sums when the adults pick different regimes.
    const oldTaxSum = perAssesseeTax.perAssessee.reduce((s, a) => s + a.oldTax, 0);
    const newTaxSum = perAssesseeTax.perAssessee.reduce((s, a) => s + a.newTax, 0);
    const householdTaxRecommendation = {
      recommended:
        perAssesseeTax.marginalAssessee?.regime ?? (oldTaxSum <= newTaxSum ? "OLD" : "NEW"),
      oldTax: oldTaxSum,
      newTax: newTaxSum,
      savings: Math.abs(oldTaxSum - newTaxSum),
    } as { recommended: "OLD" | "NEW"; oldTax: number; newTax: number; savings: number };
    const summedTaxableIncome = perAssesseeTax.perAssessee.reduce((s, a) => s + a.taxableIncome, 0);
    const fyTax = {
      grossIncome: pooledTaxGross,
      standardDeduction: 0,
      estimatedDeductions: perAssesseeTax.perAssessee.reduce((s, a) => s + a.deductions, 0),
      taxableIncome: summedTaxableIncome,
      slabTax: annualTax,
      rebate: 0,
      taxAfterRebate: annualTax,
      surcharge: 0,
      cess: 0,
      totalTax: annualTax,
      effectiveRate: pooledTaxGross > 0 ? (annualTax / pooledTaxGross) * 100 : 0,
    };

    // Marginal slab rate — computed here so BOTH the NPS-annuity post-tax offset (A2, #7)
    // and the EPF after-tax yield drag (A15.3) use the SAME scope's rate. #87: it is now the
    // LARGEST assessee's own slab on their OWN taxable income, not a rate read off the pooled
    // household total (which sat one or two brackets too high for a dual-earner household).
    const marginalSlabSource = perAssesseeTax.marginalAssessee;
    const slabs =
      (marginalSlabSource?.regime ?? householdTaxRecommendation.recommended) === "NEW"
        ? cfg.newRegime.slabs
        : cfg.oldRegime.slabs;
    const marginalRate = marginalSlabRate(
      marginalSlabSource?.taxableIncome ?? summedTaxableIncome,
      slabs,
    );

    const annualNotInvested = (household.expenses.notInvestedMonthly ?? 0) * 12;
    const annualSavings = Math.max(0, annualIncome.total - annualTax - annualExpensesToday - annualNotInvested);
    // gh-issue #11: the monthly amount flowing to the corpus is the savings residual ALONE. The
    // expense input EXCLUDES SIPs (UI contract: /expenses "Exclude rent, EMIs, insurance, and SIPs"),
    // so investments[].monthlyContribution is ALREADY inside annualSavings — adding it again
    // double-counted every SIP (≈10× over-statement for the Sharmas) and pulled the FIRE date years
    // early. SIPs are a subset of the surplus, never additive to it.
    // T-377: the solver replaces ONLY the corpus inflow — `annualSavings`/`savingsRate` keep
    // describing the household's real cashflow, so no display figure is silently rewritten.
    // gh #244: the EPS share of the employer's PF buys a pension, not corpus.
    const annualEpsShare = scopeEarners.reduce((sum, m) => sum + epsShareAnnualFor(m), 0);
    const monthlyContribution =
      contributionOverride ?? Math.round(Math.max(0, annualSavings - annualEpsShare) / 12);
    // gh #218 — `monthlyTakeHome` is the CASH figure a user can recognise on a payslip: gross
    // minus the PF that leaves it, income tax and professional tax. It used to be `gross - tax`,
    // which for the salaried-accumulator persona overstated the bank credit by the whole PF
    // block (~12% of CTC). ONE helper owns the formula (`salary-cash.ts`).
    //
    // WHERE THE PF NUMBER COMES FROM: the EPF_VPF rows ALREADY IN SCOPE (`scopeInvestments`) —
    // the exact rupees this same scope's corpus receives. Money leaving the payslip and money
    // entering the corpus are therefore one number read from one place. Those rows are written off
    // the ONE basic base (`resolveBasicAnnual`, gh #218 PR B), so there is no second basic base.
    //
    // PF is deliberately NOT removed from `annualSavings`/`monthlyContribution` above: it is
    // funded out of that residual and already reaches the corpus through that same EPF row
    // (gh #11 LOCK). Subtracting it twice would move every EPF household's FIRE date years
    // later for no real change in their finances.
    const scopePf = pfFromRows(scopeInvestments);
    // Professional tax is levied on EMPLOYMENT, so it is counted per SALARIED earner — gated on
    // `salary.annualCTC` exactly as the earner card, the member lens and the salary form do. A
    // business-only earner has no payslip and was previously charged a spurious ₹208/mo.
    const scopeProfessionalTax =
      scopeEarners.filter((m) => (m.salary?.annualCTC ?? 0) > 0).length *
      PROFESSIONAL_TAX_ANNUAL_PER_EARNER;
    const monthlyTakeHome = netCashSalary({
      annualCTC: annualIncome.total,
      annualPf: scopePf,
      annualEmployerNps: employerNpsOf(scopeEarners),
      annualTax,
      professionalTax: scopeProfessionalTax,
    }).monthly;
    // `savingsRate` keeps its ORIGINAL post-tax-gross base - the savings residual is measured
    // against the same gross it was carved out of, so re-basing it on the smaller cash figure
    // would inflate the percentage without any behaviour changing (gh #218).
    const monthlyGrossPostTax = Math.round((annualIncome.total - annualTax) / 12);
    const savingsRate = calculateSavingsRate(monthlyGrossPostTax, Math.round(annualSavings / 12));

    // ===== ADR-0007 / gh #185 — the per-earner INCOME path (replaces the savings step-up proxy) ==
    //
    // THE FORMULA (all REAL, today's rupees — `derive.ts` re-inflates at the one existing
    // `toNominalContribution` seam):
    //
    //   income(t)   = Σ_earners CTC_e · (1 + g_e)^min(t, taperAge − age_e)          [income-path.ts]
    //   expense(t)  = expenses₀ · (1 + b_creep)^t / (1 + CPI)^t
    //                 where b_creep = blend({general: CPI + creep, healthcare, education, housing})
    //   surplus(t)  = max(0, income(t) + otherIncome₀ − tax(t) − expense(t))
    //   tax(t)      = tax₀ · income(t) / income(0)        (effective rate held at year 0 — see below)
    //
    // WHY THE TAX APPROXIMATION IS SAFE AND WHICH WAY IT ERRS. Re-running `computeTax` per projection
    // year would need the whole deduction bundle re-derived per year (and the slab config for a
    // future FY, which does not exist). Holding the year-0 EFFECTIVE rate and scaling it with income
    // is CONSERVATIVE for the persona this change exists to serve: real bracket creep is a fiction
    // in the real frame (slabs are indexed in practice), and for a household below ₹12L the year-0
    // rate is ZERO under the new regime, so scaling zero stays zero — exactly right. For a
    // high-income household the year-0 effective rate is already near the marginal rate, so the
    // error is second-order. Documented as an accepted simplification, not hidden.
    //
    // WHY INCOME AND NOT SAVINGS (the RCA). A 2% step-up on a ₹50k surplus is ₹1k/yr; the same 2% on
    // a ₹3L income is ₹6k/yr, and nearly every rupee of income growth is surplus because expenses
    // only track prices. Growing the residual instead of the income understated future surplus by
    // roughly income ÷ surplus for the whole lower-middle band.
    const conservativeGrowthPct = assumptions.salaryGrowthRealPercent ?? 0;
    const taperAge = assumptions.salaryGrowthTaperAge ?? 50;
    const generalInflationForPath = assumptions.inflation;
    /** Build this scope's earner income paths at a given real growth rate per earner. */
    const salaried = scopeEarners.filter((m) => (m.salary?.annualCTC ?? 0) > 0);
    const stopAges = salaryStopAges(
      salaried.map((m) => ({
        id: m.id,
        age: ageFromDOB(m.dateOfBirth, pinnedAsOf),
        stopAt: overrides?.earlierStopAges?.[m.id],
        salary: m.salary?.annualCTC ?? 0,
      })),
    );
    /** Whole years for which this person's salary, and what comes out of it, still runs. */
    const salaryYearsLeft = (ownerId: string): number => {
      const stopAge = stopAges.get(ownerId);
      const m = scopeEarners.find((e) => e.id === ownerId);
      return stopAge === undefined || !m ? Infinity : stopAge - ageFromDOB(m.dateOfBirth, pinnedAsOf);
    };
    const ownTaxRate = (memberId: string): number | undefined => {
      const own = perAssesseeTax.perAssessee.find((r) => r.memberId === memberId);
      return own && own.grossIncome > 0 ? own.tax / own.grossIncome : undefined;
    };
    const buildEarnerPaths = (growthFor: (m: (typeof scopeEarners)[number]) => number): EarnerIncomePath[] =>
      salaried.map((m) => ({
        ownerId: m.id,
        annualAmount: m.salary?.annualCTC ?? 0,
        ageAtYear0: ageFromDOB(m.dateOfBirth, pinnedAsOf),
        realGrowthPercent: growthFor(m),
        taperAge,
        stopAge: stopAges.get(m.id),
        nonCorpusPf: epsShareAnnualFor(m),
        ownTaxRate: ownTaxRate(m.id),
      }));
    const conservativePaths = buildEarnerPaths(() => conservativeGrowthPct);
    // The EXPECTED band reads the user's OWN typed nominal `salary.hikePercent`, de-inflated to real
    // and clamped to [0, INCOME_GROWTH_MAX_PERCENT] — floored at ZERO, not at the conservative
    // default, so a typed hike BELOW inflation yields a flat real income path rather than silently
    // inheriting the 2% headline assumption (spec §3.2: the hike NEVER moves the headline).
    const expectedPaths = buildEarnerPaths((m) =>
      expectedRealGrowthPercent(m.salary?.hikePercent, generalInflationForPath),
    );
    /**
     * The highest typed nominal hike% among this scope's earners — the number the UI quotes as the
     * BASIS of the second figure ("...if your 12% hikes continue"). It is the raw user input, not a
     * derived rate, because that is what the copy names. Whether the second figure is worth showing
     * at all is decided below from the SOLVED result, never from this number.
     */
    const expectedBasisPercent = scopeEarners.reduce(
      (best, m) => Math.max(best, m.salary?.hikePercent ?? 0),
      0,
    );
    // Creep rides the GENERAL bucket only (ADR-0007 (c)) and it is folded into the ONE household
    // basket (see the `householdInflation` block above), so the surplus's expense line and the FIRE
    // target grow at exactly the same rate — the coherence the FinTech review found missing in the
    // first pass. Recomputed here rather than closed over because `computeScope` runs before that
    // block; the two expressions are identical by construction and the coherence invariant in
    // `kernel-invariants.property.spec.ts` asserts they stay that way.
    const creepPercent = assumptions.expenseGrowthAboveInflationPercent ?? 0;
    const basketWithCreep = resolveHouseholdInflation({
      ...assumptions,
      inflation: generalInflationWithCreep(generalInflationForPath, creepPercent),
    });
    /** REAL expense growth rate: the creep-adjusted basket, deflated at general CPI. */
    const realExpenseDrift = (1 + basketWithCreep) / (1 + generalInflationForPath) - 1;
    const income0 = conservativePaths.reduce((sum, p) => sum + p.annualAmount, 0);
    const nonSalaryIncome0 = Math.max(0, annualIncome.total - income0);
    // Business and rent are taxed with or without a salary beside them.
    const effectiveTaxRate0 = income0 + nonSalaryIncome0 > 0 ? annualTax / (income0 + nonSalaryIncome0) : 0;
    /**
     * REAL ₹/month flowing to the corpus at `yearIndex` — the surplus RESIDUAL, now time-varying
     * because INCOME grows and expenses creep, rather than because the residual was stepped up.
     * Floored at 0 while every salary runs: a household whose expenses outrun its income
     * contributes nothing (and the FIRE date goes to Infinity via the solver). Once a salary has
     * stopped the shortfall is real and comes out of the corpus, so it stays negative.
     */
    // gh #232: the formula lives in `income-path.ts` (`realAnnualSurplusAt`) — the member lens
    // (`individual-fire.ts`) projects each adult with the SAME function, never a second method.
    const signedAnnualSurplusAt = (yearIndex: number, paths: EarnerIncomePath[]): number =>
      realAnnualSurplusAt(
        {
          paths,
          nonSalaryIncome0,
          effectiveTaxRate0,
          annualExpenses0: annualExpensesToday,
          annualNotInvested0: annualNotInvested,
          realExpenseDrift,
          annualNonCorpusPf: annualEpsShare,
        },
        yearIndex,
      );
    const realMonthlySurplusAt = (yearIndex: number, paths: EarnerIncomePath[]): number => {
      if (!Number.isFinite(yearIndex)) return 0;
      const surplus = signedAnnualSurplusAt(yearIndex, paths);
      const monthly = surplus / 12;
      if (!Number.isFinite(monthly)) return 0;
      // Negative when spending is above pay: it comes out of savings, working or not.
      return monthly;
    };
    /**
     * #207 — the REAL income-path SCALE the T-377 solver override rides, so the prescription's
     * probe grows exactly as the organic residual does instead of being a flat scalar the income
     * path never touches. THE formula lives in `income-path.ts` (`realIncomeScaleAt`) because
     * `individual-fire.ts` scales the member-lens prescription by the same one — one formula, two
     * scopes, no second growth model to drift.
     */
    const incomeScaleAt = (yearIndex: number, paths: EarnerIncomePath[]): number =>
      realIncomeScaleAt(paths, yearIndex);

    // Primary-residence exclusion (A20.2).
    const fireCorpusInvestments = withoutEpsShare(scopeInvestments, scopeEarners).filter(
      (i) => isSpendable(i, overrides?.propertyAssumption ?? "Sell"),
    );
    const totalCorpus = fireCorpusInvestments.reduce((s, i) => s + i.value, 0);
    const totalLiabilitiesValue = scopeLiabilities.reduce((s, l) => s + l.outstandingBalance, 0);

    return {
      scopeOtherIncome,
      scopeEarners,
      anchorAge,
      targetRetirementAge,
      planToAge,
      annualIncome,
      annualExpensesToday,
      // #176 — the ended-by-retirement slice, so the retirement legs can net it off.
      endedByRetirementAnnualExpenses,
      estimatedDeductionsForOld,
      householdTaxRecommendation,
      fyTax,
      annualTax,
      // #87 — the per-assessee returns behind `annualTax`, exposed so /tax-planning renders the
      // SAME per-earner numbers the kernel summed (one derivation, never two).
      perAssesseeTax,
      marginalRate,
      annualSavings,
      annualEpsShare,
      monthlyContribution,
      monthlyTakeHome,
      savingsRate,
      realMonthlySurplusAt,
      signedAnnualSurplusAt,
      incomeScaleAt,
      conservativePaths,
      expectedPaths,
      expectedBasisPercent,
      salaryYearsLeft,
      /** Salaries the plan stops before it reaches FIRE, so the screen can say why the date moved. */
      salaryStops: salaried.flatMap((m) => {
        const stopAge = stopAges.get(m.id);
        if (stopAge === undefined) return [];
        const inYears = stopAge - ageFromDOB(m.dateOfBirth, pinnedAsOf);
        // Lower than `stopAge` = the age given has passed.
        const chosenAge = overrides?.earlierStopAges?.[m.id];
        return [{ memberId: m.id, name: m.name, stopAge, inYears, chosenAge }];
      }),
      realExpenseDrift,
      fireCorpusInvestments,
      totalCorpus,
      totalLiabilitiesValue,
    };
  }

  // DISPLAY scope (lensed → the selected member's income/tax) vs ADEQUACY scope (whole household).
  // When no member lens is applied both calls share inputs and the two bundles are identical.
  const lensedScope = computeScope(lensedMemberIds, true);
  const householdScope = applyMemberLens ? computeScope(householdMemberIds, false) : lensedScope;

  // The 4 DISPLAY fields lens to the selected member (gh-issue #23 — display drill-down only).
  const annualIncome = lensedScope.annualIncome;
  const fyTax = lensedScope.fyTax;
  const annualTax = lensedScope.annualTax;
  const estimatedDeductionsForOld = lensedScope.estimatedDeductionsForOld;
  const householdTaxRecommendation = lensedScope.householdTaxRecommendation;
  const perAssesseeTax = lensedScope.perAssesseeTax;

  // Everything else (the ADEQUACY leg) reads the HOUSEHOLD scope — the family's one shared corpus.
  const anchorAge = householdScope.anchorAge;
  const targetRetirementAge = householdScope.targetRetirementAge;
  const planToAge = householdScope.planToAge;
  const annualExpensesToday = householdScope.annualExpensesToday;
  // #176 — the recurring ₹/yr the household pays TODAY but will NOT be paying in retirement.
  const endedByRetirementAnnualExpenses = householdScope.endedByRetirementAnnualExpenses;
  /**
   * #176 — the RETIREMENT expense base: the ongoing annual spend the CORPUS has to fund, in today's
   * rupees. Identical to `annualExpensesToday` for every household whose recurring lines have no
   * `endYear` (so the golden masters are untouched); lower by the capitalisable EMI / school fee /
   * lease that clears before the target retirement age.
   *
   * Clamped at 0: a household whose entire bill is terminating lines has no perpetual spend, and a
   * negative base would drive a negative FIRE number.
   */
  const retirementAnnualExpensesToday = Math.max(
    0,
    annualExpensesToday - endedByRetirementAnnualExpenses,
  );
  const householdMarginalRate = householdScope.marginalRate;
  const annualSavings = householdScope.annualSavings;
  const savingShift =
    contributionOverride == null && Number.isFinite(overrides?.monthlySavingShiftReal)
      ? (overrides?.monthlySavingShiftReal as number)
      : 0;
  const monthlyContribution =
    savingShift === 0
      ? householdScope.monthlyContribution
      : Math.max(0, householdScope.monthlyContribution + savingShift);
  const monthlyTakeHome = householdScope.monthlyTakeHome;
  const savingsRate = householdScope.savingsRate;
  const fireCorpusInvestments = householdScope.fireCorpusInvestments;
  const totalCorpus = householdScope.totalCorpus;
  const totalLiabilitiesValue = householdScope.totalLiabilitiesValue;
  // The bridge layer reads household-scope earners + other-income (adequacy, not display).
  const householdOtherIncome = householdScope.scopeOtherIncome;
  const householdEarners = householdScope.scopeEarners;

  // EPF/VPF after-tax yield drag (A15.3).
  const annualEpfVpfContribution = fireCorpusInvestments
    .filter((i) => i.type === "EPF_VPF")
    .reduce((s, i) => s + (i.monthlyContribution ?? 0) * 12, 0);
  // cfg / householdMarginalRate are computed earlier (NPS A2 offset); slabs now live in computeScope.
  const epfAfterTaxReturn = epfBucketAfterTaxReturn({
    annualContribution: annualEpfVpfContribution,
    taxableContribution: epfExcessOverLimit(
      household.investments,
      household.members,
      {
        // The same years the projection saves for: to the stop, or until that person's pay ends.
        years: (id) => Math.min(householdScope.salaryYearsLeft(id), targetRetirementAge - anchorAge),
        growth: assumptions.inflation,
      },
    ),
    marginalSlabRate: householdMarginalRate,
    epfRate: assumptions.epfReturn,
  });

  const saving = afterInterestTax(assumptions, householdMarginalRate);
  const newReturn = (saving.equityReturn + saving.debtReturn) / 2;
  const priceGrowth = 1 + assumptions.inflation;
  const rowsFundedShare = (rows: Investment[]): number =>
    fundedShare(rows.reduce((s, i) => s + typedMonthly(i), 0), monthlyContribution);
  const unassigned = Math.max(
    0,
    monthlyContribution -
      fireCorpusInvestments.reduce((s, i) => s + typedMonthly(i), 0) *
        rowsFundedShare(fireCorpusInvestments),
  );
  const fallbackOwnerId = householdEarners[0]?.id ?? members.find((m) => isAdultRole(m.role))?.id ?? "self";
  const earnerPay = householdEarners.map((m) => ({ id: m.id, pay: Math.max(0, m.salary?.annualCTC ?? 0) }));
  const payTotal = earnerPay.reduce((s, e) => s + e.pay, 0);
  const newOwners =
    payTotal > 0
      ? earnerPay.map((e) => ({ id: e.id, share: e.pay / payTotal }))
      : [{ id: fallbackOwnerId, share: 1 }];
  const potsInput = {
    saving,
    epfReturn: epfAfterTaxReturn,
    holdings: fireCorpusInvestments.map((investment) => ({
      investment,
      share: 1,
      yearsLeft: householdScope.salaryYearsLeft(investment.ownerId),
    })),
    savedMonthly: monthlyContribution,
    owners: newOwners.map((o) => ({ share: o.share, yearsLeft: householdScope.salaryYearsLeft(o.id) })),
  };
  const pots = moneyPots(potsInput);
  const enteredStopAge = householdTargetAge();
  const stopWeights = pots.mixAt(targetRetirementAge - anchorAge);

  // M1 (#9): the glide path moves shares into deposits as the planned stop nears, which takes the
  // shed share's extra return off each of those years. It can only make the date later.
  const glide = household.glidePath;
  const glideYearsToRetirement = Math.max(0, targetRetirementAge - anchorAge);
  const equityRiskPremium = Math.max(0, saving.equityReturn - saving.debtReturn);
  const glideShedAt = (yearIndex: number): number => {
    if (!glide?.enabled) return 0;
    const equityNow = equityPercentAtYear(glide, glideYearsToRetirement, yearIndex) / 100;
    return Math.max(0, glide.startEquityPercent / 100 - equityNow) * equityRiskPremium;
  };
  // Each year earns what the separate pots earn that year with the plan's own saving. Worked out on
  // first use, because the saving is not known yet here; remembered by year because the solvers ask
  // for the same few years hundreds of thousands of times.
  let potReturns: ((year: number) => number) | undefined;
  const returnSeen = new Map<number, number>();
  const expectedReturnSchedule = (yearIndex: number): number => {
    let value = returnSeen.get(yearIndex);
    if (value === undefined) {
      potReturns ??= pots.yearlyReturns((y) => resolveContribution(nominalContributionSchedule, y));
      value = potReturns(yearIndex) - glideShedAt(yearIndex);
      returnSeen.set(yearIndex, value);
    }
    return value;
  };
  // What the money at the stop earns after it: its mix then, before tax on deposit interest, which
  // is charged on each year's withdrawal instead.
  const retirementReturn =
    blendPortfolioReturn(assumptions, stopWeights, epfAfterTaxReturn) -
    glideShedAt(glideYearsToRetirement);
  const realLivingReturn = (1 + retirementReturn) / (1 + resolveHouseholdBasket(assumptions)) - 1;

  // Horizon-driven SWR (A1.1). `atTodaysMix` also holds it to what today's holdings can carry to
  // the plan-to age, which answers "when could we stop if the money stays invested as it is".
  const horizonSWR = resolveEffectiveSWRByHorizon(assumptions, targetRetirementAge, planToAge);
  // `tableSWR` sizes the medical reserve and the health premium; `effectiveSWR` prices spending, and
  // is higher when the years left are few (`spendingRate`). Today's mix is held to its own rate.
  const tableSWR = overrides?.atTodaysMix
    ? Math.min(horizonSWR, sustainableWithdrawalRate(realLivingReturn, planToAge - targetRetirementAge))
    : horizonSWR;
  // The higher rate is given only where the bad-start run can check it: no age past the last one
  // quoted, and not where the caller asks for the table rate.
  const effectiveSWR =
    overrides?.atTodaysMix || overrides?.tableRateOnly || targetRetirementAge + quotedAgeShift > LATEST_QUOTED_AGE
      ? tableSWR
      : spendingRate(tableSWR, planToAge - targetRetirementAge);

  // A14.2 — NPS at exit. The annuitised share (see nps-withdrawal.ts) becomes a pension that
  // offsets the expenses the corpus must fund, and is removed, with the lump-sum tax, from the
  // spendable corpus. The split is worked out on the balance projected to the exit year, because
  // the ₹8L / ₹5L thresholds and the tax apply to that balance, not today's. The shares then
  // apply to today's balance AND to the NPS part of future saving.
  const npsSectorOf = (ownerId: string) =>
    members.find((m) => m.id === ownerId)?.salary?.employerSector;
  const npsHoldings = fireCorpusInvestments.filter((i) => i.type === "NPS");
  const npsYears = Math.max(0, Math.floor(npsExitYears));
  const npsInflation = Number.isFinite(assumptions.inflation) ? assumptions.inflation : 0;
  // Only money that really goes in: the rows' flat monthly figure (a step-up plan is display
  // metadata, gh #11), and never more than the household's whole monthly saving.
  const npsMonthlyRows = npsHoldings.reduce((sum, i) => sum + (i.monthlyContribution ?? 0), 0);
  const npsFunded =
    npsMonthlyRows > 0 ? Math.min(1, Math.max(0, monthlyContribution) / npsMonthlyRows) : 0;
  const salaryYearsLeft = householdScope.salaryYearsLeft;
  /** The NPS balances as they will stand `years` from now, and the exit rules that then apply. */
  const npsSplitAt = (years: number, ownerOnly?: string) => {
    const projected = npsHoldings
      .filter((i) => ownerOnly === undefined || i.ownerId === ownerOnly)
      .map((inv) => {
        const annualReturn = expectedReturn(inv, assumptions);
        const monthly = (inv.monthlyContribution ?? 0) * npsFunded;
        let value = inv.value;
        for (let y = 0; y < Math.floor(years); y++) {
          value =
            value * (1 + annualReturn) +
            (y < salaryYearsLeft(inv.ownerId) ? monthly * 12 * (1 + npsInflation) ** y : 0);
        }
        return { ownerId: inv.ownerId, value };
      });
    return calculateHouseholdNps(projected, npsSectorOf, (ownerId) => {
      const owner = members.find((m) => m.id === ownerId);
      const ageNow = owner ? ageFromDOB(owner.dateOfBirth, pinnedAsOf) : anchorAge;
      return npsExitType(npsSectorOf(ownerId), ageNow + years, years);
    });
  };
  const npsSplit = npsSplitAt(npsExitYears);
  const npsTax = npsLumpSumTax(npsSplit.taxableLumpSum, householdMarginalRate);
  const npsShare = (part: number) =>
    npsSplit.totalCorpus > 0 ? part / npsSplit.totalCorpus : 0;
  const npsTodayValue = npsHoldings.reduce((sum, i) => sum + i.value, 0);
  const npsAnnuityCorpus = Math.round(npsTodayValue * npsShare(npsSplit.annuityCorpus));
  /** Real ₹/month of saving that goes into NPS but will not be spendable corpus. */
  const npsLockedMonthly =
    npsMonthlyRows * npsFunded * npsShare(npsSplit.annuityCorpus + npsTax);
  /** The same, in a year when some owners' salaries (and so their NPS saving) have ended. */
  const npsLockedMonthlyAt = (yearIndex: number): number =>
    npsHoldings.reduce(
      (sum, i) => sum + (yearIndex < salaryYearsLeft(i.ownerId) ? i.monthlyContribution ?? 0 : 0),
      0,
    ) * npsFunded * npsShare(npsSplit.annuityCorpus + npsTax);
  // A2 (#7): the NPS annuity is slab-taxable — offset expenses with the POST-TAX pension.
  // The current marginal rate is a conservative proxy for the retiree's slab (slab rate plus
  // cess).
  //
  // The annuity is a LEVEL rupee payment from the exit year, while expenses rise with prices. It is
  // credited at its average purchasing power over the retirement years (`levelPensionRealFactor`),
  // in today's rupees. The chart below runs in nominal rupees, so it takes the level payment.
  // Deflated at general CPI, so that today's FIRE number does not move with the expense basket.
  const npsAnnuityLevel = postTaxAnnuityIncome(
    npsSplit.annuityIncomeAnnual,
    householdMarginalRate,
  );
  const npsRetirementAge = npsYears > 0 ? anchorAge + npsYears : targetRetirementAge;
  // ADR-0009: the pension is netted BEFORE tax; its tax is part of the draw the corpus must give.
  const npsAnnuityIncome = Math.round(
    (npsSplit.annuityIncomeAnnual / (1 + npsInflation) ** npsYears) *
      levelPensionRealFactor(npsInflation, planToAge - npsRetirementAge),
  );
  // Corpus available for withdrawal excludes the locked annuitised portion, and the
  // tax on any NPS lump above the 60% exemption.
  const fireWithdrawableCorpus = Math.max(
    0,
    totalCorpus - npsAnnuityCorpus - Math.round(npsTodayValue * npsShare(npsTax)),
  );

  // ADR-0009 — tax on living off the corpus. The holdings as they will stand when work stops.
  const yearsToStop = Math.max(0, targetRetirementAge - anchorAge);
  const adultIds = members.filter((m) => isAdultRole(m.role)).map((m) => m.id);
  const anchorOwnerId = householdEarners[0]?.id ?? adultIds[0] ?? "self";
  // #87: a non-earning adult's money is taxed on an earner's return.
  const taxpayerFor = (id: string): string =>
    adultIds.includes(id) && (householdEarners.length === 0 || householdEarners.some((e) => e.id === id))
      ? id
      : anchorOwnerId;
  const taxedHoldings = overrides?.taxedAs
    ? withoutEpsShare(overrides.taxedAs, householdEarners).filter(
        (i) => isSpendable(i, overrides.propertyAssumption ?? "Sell"),
      )
    : fireCorpusInvestments;
  const taxedFunded = rowsFundedShare(taxedHoldings);
  const atStop = (start: number, annualReturn: number, monthlyAt: (y: number) => number, years: number): number => {
    let value = start;
    for (let y = 0; y < yearsToStop; y++) {
      value = value * (1 + annualReturn) + (y < years ? monthlyAt(y) * 12 : 0);
    }
    return value;
  };
  // Locked money opens at its owner's own 60; the stop age below is read on the youngest earner.
  const firstEarner = household.members.find((m) => isEarningMember(m, household.businesses));
  const youngestAge = firstEarner ? ageFromDOB(firstEarner.dateOfBirth, pinnedAsOf) + earnerAgeGaps.younger : 0;
  const olderThanYoungest = (id: string): number => {
    const owner = household.members.find((m) => m.id === id);
    const age = owner ? ageFromDOB(owner.dateOfBirth, pinnedAsOf) : 0;
    return age > 0 && youngestAge > 0 ? age - youngestAge : 0;
  };
  const retirementHoldings: RetirementHolding[] = taxedHoldings.map((inv) => {
    let value = atStop(
      inv.value,
      expectedReturn(inv, saving),
      (y) => typedMonthly(inv, priceGrowth ** y) * taxedFunded,
      salaryYearsLeft(inv.ownerId),
    );
    // Only the NPS lump stays in the corpus, and it is reinvested.
    if (inv.type === "NPS") value *= npsShare(npsSplit.totalCorpus - npsSplit.annuityCorpus - npsTax);
    const owners =
      inv.ownerId === JOINT_DEDUCTION_OWNER
        ? adultIds.map((id) => ({
            id: taxpayerFor(id),
            share: jointShareFor(household, id, assumptions.householdSplitPercent ?? 50),
          }))
        : [{ id: taxpayerFor(inv.ownerId), share: 1 }];
    return {
      bucket: overrides?.lockedMoneyTaxedAsEpf && inv.type === "PPF" ? "deposits" : withdrawalBucket(inv),
      value,
      lockedTo60: inv.type === "PPF" || inv.type === "EPF_VPF" || inv.type === "NPS",
      untaxedWhileLocked: inv.type === "NPS",
      // The owner's age, not the taxpayer's: a non-earner's money is taxed on an earner's return.
      ownerOlderBy:
        inv.ownerId === JOINT_DEDUCTION_OWNER
          ? adultIds.reduce(
              (t, id) =>
                t + jointShareFor(household, id, assumptions.householdSplitPercent ?? 50) * olderThanYoungest(id),
              0,
            )
          : olderThanYoungest(inv.ownerId),
      owners,
    };
  });
  // Rent that goes on after work stops: from a property kept, or from none of those listed. Every
  // other rent stops, its property being counted as money instead.
  const rentAfterStop = householdOtherIncome.filter(
    (o) => o.type === "Rental" && rentContinues(o, household.investments, overrides?.propertyAssumption ?? "Sell"),
  );
  const rentTaxable = rentAfterStop
    .filter((o) => !o.isTaxExempt)
    .reduce((s, o) => s + toAnnual({ amount: o.amount, period: o.frequency }), 0);
  const epsTaxable = householdEarners.reduce(
    (s, m) => s + (deriveEpsPensionForMember(m, pinnedAsOf, Math.min(yearsToStop, salaryYearsLeft(m.id)))?.annualPension ?? 0),
    0,
  );
  const glideShift =
    glide?.enabled && glide.startEquityPercent > 0
      ? Math.max(0, 1 - glide.endEquityPercent / glide.startEquityPercent)
      : 0;
  // Saving at the stop that sits in no holding: what was never typed against one, and what a PPF
  // account can no longer take once the typed amount, rising with prices, passes its yearly limit.
  const overPpfLimit = taxedHoldings.reduce(
    (s, inv) =>
      s +
      atStop(
        0,
        newReturn,
        (y) => (typedMonthly(inv) * priceGrowth ** y - typedMonthly(inv, priceGrowth ** y)) * taxedFunded,
        salaryYearsLeft(inv.ownerId),
      ),
    0,
  );
  const newAtStop = newOwners.map((o) => ({
    id: o.id,
    value:
      atStop(0, newReturn, (y) => unassigned * o.share * priceGrowth ** y, salaryYearsLeft(o.id)) +
      overPpfLimit * o.share,
  }));
  const unassignedAtStop = newAtStop.reduce((s, o) => s + o.value, 0);
  const newSaving: RetirementHolding[] = newAtStop.flatMap((o) =>
    (["equity", "deposits"] as const).map((bucket) => ({
      bucket,
      value: o.value / 2,
      lockedTo60: false,
      owners: [{ id: o.id, share: 1 }],
    })),
  );
  // For the tax mix only, cash is sized as a deposit: a smaller pot would leave more of the target
  // to new money, half of it in lightly taxed shares, and so lower the target (PR 341 review).
  const forMix = retirementHoldings.map((h, i) => {
    const inv = taxedHoldings[i]!;
    if (inv.type !== "Cash") return h;
    const value = atStop(
      inv.value,
      saving.debtReturn,
      (y) => typedMonthly(inv, priceGrowth ** y) * taxedFunded,
      salaryYearsLeft(inv.ownerId),
    );
    return { ...h, value };
  });
  const shownHoldings = [...forMix, ...(unassignedAtStop > 0 ? newSaving : [])];
  /** Today's money, so it can be set against the corpus the plan needs. */
  const shownToday =
    shownHoldings.reduce((s, h) => s + Math.max(0, h.value), 0) /
    (1 + resolveHouseholdBasket(assumptions)) ** yearsToStop;
  const shown = {
    holdings: shownHoldings,
    equityShiftedToDeposits: glideShift,
    unsaved: { held: shownToday, owners: newOwners },
  };
  // Less upkeep, empty months and tax, it pays spending.
  const rentCash =
    rentAfterStop.reduce((s, o) => s + toAnnual({ amount: o.amount, period: o.frequency }) - (o.municipalTaxes ?? 0), 0) *
    (1 - RENT_UPKEEP_ALLOWANCE);
  const rentNetAnnual = Math.max(
    0,
    Math.round(rentCash - taxOnIncomeAlone(rentTaxable * (1 - SEC_24A_DEDUCTION_RATE), lens.currentFY)),
  );
  const taxProfile: WithdrawalTaxProfile = {
    ...profileMoney({
      ...shown,
      retirementAge:
        (taxStopYears != null ? anchorAge + taxStopYears : targetRetirementAge) + earnerAgeGaps.younger,
    }),
    pensionAnnual: npsAnnuityIncome,
    rentNetAnnual,
    medicalBufferShare: household.healthcareCorpusReservationPercent ?? 0.2,
    rentTaxableAnnual: rentTaxable * (1 - SEC_24A_DEDUCTION_RATE),
    otherTaxableAnnual: rentTaxable * (1 - SEC_24A_DEDUCTION_RATE) + epsTaxable,
    depositReturn: assumptions.debtReturn,
    fy: lens.currentFY,
  };
  // With PPF, EPF and NPS still locked: for a member who stops before 60 while the household,
  // as a whole, gets there later.
  const lockedTaxProfile: WithdrawalTaxProfile = {
    ...taxProfile,
    ...profileMoney({ ...shown, retirementAge: 0 }),
  };
  /**
   * Corpus needed for `spending` a year, in today's rupees. Tax limits are assumed to rise with
   * prices (ADR-0009), so the answer scales with the household basket like the spending does.
   */
  const corpusNeeded = (spending: number, profile: WithdrawalTaxProfile = taxProfile) =>
    corpusFor(spending, effectiveSWR, profile);

  // The medical buffer is sized on the whole spending: rent can stop, and a hospital bill cannot
  // be paid out of next month's.
  const needWithoutRent =
    rentNetAnnual > 0 ? corpusFor(retirementAnnualExpensesToday, tableSWR, withoutRent(taxProfile)) : null;
  const baseFireNumber = baseCorpusFor(retirementAnnualExpensesToday, effectiveSWR, taxProfile);
  /** The same base at the table rate: what the medical reserve and the premium are sized on. */
  const tableBaseFireNumber =
    effectiveSWR === tableSWR
      ? baseFireNumber
      : baseCorpusFor(retirementAnnualExpensesToday, tableSWR, taxProfile);

  // Family-layer additive corpus (A6.10). T-376/gh-#165: EVERY plannedFuture line
  // (general/education/marriage/medical/undefined kind) enters the lump — not just
  // education+marriage. A general goal (e.g. a house upgrade) that doesn't move the
  // FIRE number is an optimistic honesty error for the accumulator persona.
  const familyLayer = derivedFamilyLayer(household);
  const plannedGoalsLumpToday = familyLayer.allPlannedGoals.reduce(
    (s, g) => s + (g.todayAmount ?? 0),
    0,
  );
  // The buffer is a share of spending, so after work stops it is a share of what is still spent:
  // an EMI or fee that has ended by then leaves the buffer with it.
  const extendedContingencyAnnual = familyLayer.extendedContingency
    ? Math.max(
        0,
        familyLayer.extendedContingency.amount * 12 -
          endedByRetirementAnnualExpenses * (household.extendedFamilyContingencyPercent ?? 0.075),
      )
    : 0;
  // Selling to pay for a goal is taxed too, and the contingency is part of the taxed spending.
  const goalGrossUp = saleTaxGrossUp(taxProfile.mixes[taxProfile.mixes.length - 1]!);
  const perpetualToday = corpusNeeded(retirementAnnualExpensesToday + extendedContingencyAnnual);
  // ADR-0006 Phase 1c — the two HALVES of the family layer drift differently, so they are kept
  // apart here (their sum is `familyLayerCorpus` by construction — same clamps, same order as
  // `calculateFamilyLayerCorpus`). The extended-family contingency is a PERPETUAL expense
  // capitalised at SWR, so it rises with the household basket like the base. The planned goals are
  // DATED lumps, so each one rises at its OWN bucket rate and stops on its due year (below).
  const extendedContingencyCorpusToday = Number.isFinite(perpetualToday)
    ? Math.max(0, perpetualToday - baseFireNumber)
    : 0;
  const familyLayerCorpus =
    Math.max(0, plannedGoalsLumpToday) * goalGrossUp + extendedContingencyCorpusToday;
  const withdrawalTaxAnnual = drawFor(
    retirementAnnualExpensesToday + extendedContingencyAnnual,
    effectiveSWR,
    taxProfile,
  ).tax;

  // Healthcare corpus reservation (A10.5).
  const healthcareReservationPercent = household.healthcareCorpusReservationPercent ?? 0.2;
  // ADR-0006 Phase 1c (FinTech Phase-1b fork 1, DECIDED): the reservation is SIZED off the base
  // today, but it DRIFTS at `healthcareInflation` (9%), not at the household basket.
  //
  // It buffers MEDICAL SHOCKS — a hospitalisation, a surgery, a long-term-care episode — whose
  // price rises at medical inflation, not at the household's all-items basket. The basket's own
  // 8%-weighted healthcare bucket covers RECURRING healthcare SPEND (premiums, consultations,
  // medicines) inside the ongoing-expenses corpus. Different rupees, so no double count.
  //
  // The consequence is the mechanism, not a bug: a buffer that is 20% of the base today grows
  // toward ~44% of it by year 30. That IS "the healthcare weight of a household rises with age"
  // (FinTech ADR review), and it is bounded — the weight can never exceed the buffer's own price
  // path, because both legs are explicit schedules rather than one blended rate.
  const shockBuffer = (needWithoutRent ?? tableBaseFireNumber) * healthcareReservationPercent;

  // F10: premiums that start when the employer's cover ends. A separate sum from the buffer.
  const premiumInput: PremiumInput = {
    // Blank means "estimate it for us"; a typed 0 means "do not count it".
    premiumToday: household.healthPremiumAfterJob ?? estimatedFamilyPremium(household, currentCalendarYear),
    ownPremiums: ownHealthPremiums(household, currentCalendarYear),
    insured: insuredPeople(household, currentCalendarYear),
    premiumRise: household.healthPremiumRise ?? DEFAULT_PREMIUM_RISE,
    generalInflation: assumptions.inflation,
    householdInflation: resolveHouseholdBasket(assumptions),
  };
  const premiumRate = impliedRealRate(tableSWR, planToAge - targetRetirementAge);
  // Tax on drawing the premium, at the margin above the household's spending.
  const premiumGrossUp = (() => {
    const p = premiumInput.premiumToday;
    if (!(p > 0) || !(tableSWR > 0)) return 1;
    // Premiums grow with age, so tax is taken at the margin of the largest one (the cautious end).
    const largest = Math.max(p, extraPremiumAt(premiumInput, planToAge - anchorAge, 0));
    const ratio =
      (corpusFor(retirementAnnualExpensesToday + largest, tableSWR, taxProfile) - tableBaseFireNumber) /
      (largest / tableSWR);
    return Number.isFinite(ratio) ? Math.max(1, ratio) : 1;
  })();
  /** Today's-₹ money needed for the premium if work stops `t` years from now. */
  const reserveSeen = sharedReserves([premiumInput, planToAge - anchorAge, premiumRate]);
  const healthPremiumReserveAt = (t: number): number => {
    const stopIn = Math.max(0, t);
    let value = reserveSeen.get(stopIn);
    if (value === undefined) {
      const years = planToAge - anchorAge - stopIn;
      value = premiumReserve(premiumInput, stopIn, years, premiumRate);
      reserveSeen.set(stopIn, value);
    }
    return premiumGrossUp * value;
  };
  const healthPremiumReserve = healthPremiumReserveAt(0);
  // Lean spends less, so it already holds less of the premium and must reserve more of it.
  const leanPremiumInput: PremiumInput = {
    ...premiumInput,
    ownPremiums: premiumInput.ownPremiums * Math.min(1, assumptions.leanMultiplier),
  };
  const leanReserveSeen = sharedReserves([leanPremiumInput, planToAge - anchorAge, premiumRate]);
  const leanPremiumReserveAt = (t: number): number => {
    const stopIn = Math.max(0, t);
    let value = leanReserveSeen.get(stopIn);
    if (value === undefined) {
      const years = planToAge - anchorAge - stopIn;
      value = premiumReserve(leanPremiumInput, stopIn, years, premiumRate);
      leanReserveSeen.set(stopIn, value);
    }
    return premiumGrossUp * value;
  };
  const healthcareReservation = shockBuffer + healthPremiumReserve;

  // Headline FIRE target = base + family layer + healthcare reservation.
  const fireNumber =
    calculateFireTarget({ baseFireNumber, familyLayerCorpus, healthcareReservationPercent }) +
    (shockBuffer - baseFireNumber * healthcareReservationPercent) +
    healthPremiumReserve;

  // These `variants` are not what any screen shows as Lean or Fat: `stopAgeVariants` is.
  // Lean and Fat are other spending levels, so their tax is worked out on their own figures. They
  // do not net the pension, which only fills slabs here.
  const variantProfile: WithdrawalTaxProfile = {
    ...taxProfile,
    pensionAnnual: 0,
    otherTaxableAnnual: taxProfile.otherTaxableAnnual + taxProfile.pensionAnnual,
  };
  const variants = {
    leanFIRE: corpusNeeded(annualExpensesToday * assumptions.leanMultiplier, variantProfile),
    regularFIRE: corpusNeeded(annualExpensesToday, variantProfile),
    fatFIRE: corpusNeeded(annualExpensesToday * assumptions.fatMultiplier, variantProfile),
  };

  // ===== ADR-0006 — ONE FRAME (supersedes the #20 "collapse both sides to CPI" decision) =====
  //
  // The projection runs in NOMINAL rupees end-to-end and is deflated at GENERAL CPI only for
  // DISPLAY (`useFireDerive.deflateProjectionPoints`) and for the today's-₹ figures the hero
  // quotes (`required-contribution.ts`). Concretely, every year:
  //   expenses / target  grow at the household EXPENSE BASKET `householdInflation` (b ≈ 6.24%)
  //   corpus             grows at the NOMINAL `expectedReturnSchedule` (glide-tapered)
  //   contributions      grow at general CPI × the REAL step-up (ADR-0004 semantics preserved)
  //
  // WHY THIS REPLACES #20. #20 fixed a real bug (a NOMINAL return against a FIXED target reaches
  // optimistically early) by collapsing BOTH sides to general CPI. That left the same run asserting
  // two contradictory things about one household: the retiree's spending grows at the 4-bucket
  // basket (the Floor/Ceiling overlay below) while the saver's target grows at CPI. Since the
  // target is expenses ÷ SWR, the REAL target actually drifts up at
  //   g = (1+b)/(1+CPI) − 1
  // and every prescriptive figure — needReal, needNominal, requiredMonthlyReal, householdFireAge —
  // was short by (1+g)^T. That error is OPTIMISTIC, so it makes the salaried accumulator
  // UNDER-SAVE: Tier-0 (gh #167, `goal-anchored-decisions.md`).
  //
  // WHY IT IS SAFE NOW. #20's counter-example (real return crushed to ~0.9%, FIRE at ~115) came
  // from a 7.90% basket built on NON-DISJOINT weights and a 14% healthcare claims-cost trend
  // mis-used as a price index. ADR-0006 re-grounds both (`types/assumptions.ts`): the basket is
  // ≈ 6.24%, so g ≈ 0.23%/yr — a real drift the corpus comfortably out-earns. The frame is now
  // honest AND reachable, and it is honest for the RIGHT reason (the inputs), not because the
  // kernel was bent to print a number.
  //
  // `realReturnSchedule` / `realBlendedReturn` REMAIN exported. They are no longer the headline
  // solver's return, but they are the ONE real return every display surface and the Monte Carlo
  // band must read (ADR-0006 item 5 / gh #180) — deflated at GENERAL CPI, never at the basket.
  // ADR-0007 / gh #185 — CREEP RIDES BOTH LEGS, or neither.
  //
  // FinTech review of this change (2026-09-29) found a CRITICAL coherence bug in the first pass:
  // lifestyle creep was added to the basket used for the SURPLUS's expense line but NOT to the one
  // the FIRE TARGET grows at. That declared Ravi FIRE-ready at 60.5 on a corpus funding ~₹2.73L/yr
  // real while his own projection had him spending ~₹3.57L/yr — a 31% shortfall AT THE MOMENT OF
  // THE VERDICT, in the OPTIMISTIC direction, which is the Tier-0 failure mode for this persona.
  //
  // Creep is a permanent lifestyle RATCHET: a household that creeps its way to ₹3.57L of real
  // spending does not revert to ₹2.73L on retirement day, so the corpus must capitalise the crept
  // level. The fix is therefore structural, not a second creep term: the creep is folded into
  // `householdInflation` ITSELF, so every consumer of the basket — the target schedule, the bridge's
  // expense line, the Floor/Ceiling decumulation overlay, `effectiveTargetDriftRate` and the Monte
  // Carlo band — inherits exactly one rate. ADR-0007 (c) settled which BUCKET creep attaches to and
  // was silent on which LEG consumes it; this is that gap closed.
  // ONE formula, shared with the store's `householdInflation()` (see `resolveHouseholdBasket`) so
  // the rate on the screen and the rate in the plan cannot diverge.
  const householdInflation = resolveHouseholdBasket(assumptions);
  const generalInflation = assumptions.inflation;
  const toRealReturn = (nominal: number) => (1 + nominal) / (1 + generalInflation) - 1;
  const realReturnSchedule = ((yearIndex: number) => toRealReturn(expectedReturnSchedule(yearIndex))) as ReturnSchedule;
  const realDrawdownSchedule = toRealReturn(retirementReturn) as ReturnSchedule;
  // The REAL drift of the FIRE target: how fast the target rises in TODAY's rupees. 0 exactly
  // when all four buckets equal general CPI (the positive control in
  // `inflation-frame-invariant.spec.ts`), in which case every headline field collapses to the
  // single-rate model. Exported so the Monte Carlo band and the solver share one drift.
  const realTargetDriftRate = (1 + householdInflation) / (1 + generalInflation) - 1;
  /** Nominal-frame growth factor applied to the target/expense line at `yearIndex`. */
  const basketFactor = (yearIndex: number) => Math.pow(1 + householdInflation, yearIndex);
  /** Nominal-frame growth factor applied to a REAL contribution at `yearIndex`. */
  const cpiFactor = (yearIndex: number) => Math.pow(1 + generalInflation, yearIndex);

  // #18 Monte Carlo inputs — the confidence band runs lazily in useFireDerive on
  // the SAME real frame as the corrected headline: a scalar real blended return
  // (the pre-glide anchor; glide-taper inside the band is a tracked v2 limitation)
  // + a value-weighted portfolio volatility. Deterministic + cheap to expose here;
  // the heavy simulation stays out of the kernel (the server nudge loop never pays).
  const portfolioVolatility = blendPortfolioVolatility(stopWeights);

  // ----- #46 the SINGLE corpus inflow: the household savings residual, now time-varying -----
  // gh-issue #11 LOCK (non-negotiable): corpus inflow is the household savings RESIDUAL alone
  // (monthlyContribution = annualSavings/12). It becomes time-varying ONLY via a REAL
  // household-level step-up (assumptions.householdSavingsStepUpPercent, default 0 ⇒ scalar ⇒
  // byte-identical headline). Per-investment `investments[].contributionSchedule` is DISPLAY/PLAN
  // metadata ONLY and is DELIBERATELY NOT read here — summing per-investment SIPs into corpus is
  // exactly the ~10× double-count gh #11 fixed (SIPs are already a subset of the surplus residual).
  // The step-up is REAL (no inflation added — derive.ts grows the corpus in the real frame, so a
  // real step-up is net-of-inflation growth on top of the constant-real baseline). The flattening
  // lives in lib/contribution-schedule.ts (single-kernel rule), not inline here.
  // ADR-0007 / gh #185 step 4 — the inflow is now the INCOME-PATH surplus residual, not a stepped-up
  // scalar. `householdSavingsStepUpPercent` is RETIRED from this headline path (the field survives for
  // hydrate/round-trip compatibility and is still read by the explicit "save more each year" lever
  // surfaces — `lever-catalog.ts`, `lever-impact.ts`, `useAcceleration.ts`). The formula and the
  // conservative/expected split live in `computeScope` above (`realMonthlySurplusAt`); the flattening
  // of the per-year values into a resolver stays out of the inline path (single-kernel rule).
  //
  // T-377 contract, AS AMENDED BY #207: when the solver passes a `contributionOverride`, the inflow
  // is that amount as the STARTING real contribution, SCALED along the income path — the override
  // replaces the residual's LEVEL, never its GROWTH. Before #207 it replaced both, so the
  // prescription was solved against a kernel run in which the user's income never grew: pessimistic
  // (over-prescribed), worst for the ₹2.5L-₹10L band. Callers needing a genuinely flat override pass
  // The member-lens prescription rides the SAME primitive (`individual-fire.ts`), so the two scopes
  // cannot drift apart.
  const conservativeSurplusAt = householdScope.realMonthlySurplusAt;
  const conservativeIncomeScaleAt = householdScope.incomeScaleAt;
  // `householdSavingsStepUpPercent` is no longer the WAGE-GROWTH proxy — the income path is. Its
  // DEFAULT therefore moves 2 -> 0 (`types/assumptions.ts`): leaving it at 2 would compound wage
  // growth twice, once through each earner's income and once again through the residual. What the
  // field now means, and the ONLY thing it means, is a DELIBERATE household decision to invest a
  // growing SHARE of its surplus — the "Raise investing 10% every year" plan lever
  // (`lever-catalog.ts`, `PLAN_STEP_UP_PERCENT`) and the What-If slider. That lever must keep
  // moving the solver (its own no-inert-lever guard), so the field stays LIVE in the kernel as a
  // multiplier ON TOP OF the income-path residual, tapering at the same age real wage growth does.
  const deliberateStepUpPct = assumptions.householdSavingsStepUpPercent ?? 0;
  const stepUpTaperAge = assumptions.salaryGrowthTaperAge ?? 50;
  /** The leftover after the what-if shift; negative is money drawn from savings. */
  const leftOverAt = (yearIndex: number, paths: EarnerIncomePath[]): number =>
    conservativeSurplusAt(yearIndex, paths) + savingShift;
  const stepUpFactor = (yearIndex: number): number => {
    if (deliberateStepUpPct <= 0) return 1;
    const years = Math.max(0, Math.min(Math.max(0, yearIndex), stepUpTaperAge - anchorAge));
    const f = Math.pow(1 + deliberateStepUpPct / 100, years);
    return Number.isFinite(f) && f > 0 ? f : 1;
  };
  /**
   * The HEADLINE inflow: the conservative income-path surplus residual, times any DELIBERATE
   * step-up the user (or a lever) set. A non-positive scalar passes through so
   * `calculateYearsToTarget`'s `monthlySavings <= 0 -> Infinity` empty-state sentinel still fires —
   * including for an override of 0 (the T-377 empty-state guarantee, unchanged by #207).
   */
  const baseContributionSchedule: ContributionSchedule =
    monthlyContribution <= 0
      ? monthlyContribution
      : contributionOverride != null
        ? // T-377 as amended by #207: the solver replaces the residual's LEVEL with a fixed real
          // starting amount, and that amount then rides the SAME income path the organic residual
          // does — contribution(t) = override x income(t)/income(0) — so the probe honours the
          // growth the headline already assumes. The DELIBERATE step-up still applies on
          // top (the solver answers "what must I start at, given my plan", and the plan includes
          // stepping up); dropping it made the `step-up-10` lever INERT in
          // `requiredMonthlyContributionFor` (its own no-inert-lever guard caught it).
          (yearIndex: number) => {
            // Once a salary has stopped, scaling the tried amount with income can promise more than
            // is left over: move the leftover by as much as the tried amount moves it today.
            if (anySalaryStopped(householdScope.conservativePaths, yearIndex)) {
              const paths = householdScope.conservativePaths;
              const amount = leftOverAt(yearIndex, paths) + monthlyContribution - leftOverAt(0, paths);
              return amount > 0 ? amount * stepUpFactor(yearIndex) : amount;
            }
            const scale = conservativeIncomeScaleAt(yearIndex, householdScope.conservativePaths);
            // With the only salary stopped, rent and business profit can still be invested.
            const amount =
              scale > 0
                ? monthlyContribution * scale
                : Math.min(
                    monthlyContribution,
                    Math.max(0, conservativeSurplusAt(yearIndex, householdScope.conservativePaths) + savingShift),
                  );
            return amount * stepUpFactor(yearIndex);
          }
        : (yearIndex: number) => {
            const left = leftOverAt(yearIndex, householdScope.conservativePaths);
            return left > 0 ? left * stepUpFactor(yearIndex) : left;
          };
  /**
   * The EXPECTED-band inflow — identical except each earner grows at their own typed
   * `salary.hikePercent` (de-inflated to real, floored at ZERO — see `expectedRealGrowthPercent`;
   * a sub-inflation hike gives a flat real path, it does not fall back to the 2% default). This
   * NEVER feeds the headline (spec §3.2); it feeds `expectedFireAge` alone.
   */
  const expectedContributionSchedule: ContributionSchedule =
    contributionOverride != null || monthlyContribution <= 0
      ? baseContributionSchedule
      : (yearIndex: number) => {
          const left = leftOverAt(yearIndex, householdScope.expectedPaths);
          return left > 0 ? left * stepUpFactor(yearIndex) : left;
        };

  const partnersOnPay = members.filter((m) => isPartnerAdult(m) && (m.salary?.annualCTC ?? 0) > 0);
  const salariedPartners =
    partnersOnPay.length < 2
      ? []
      : partnersOnPay
          .filter((m) => overrides?.earlierStopAges?.[m.id] == null)
          .map((m) => ({ memberId: m.id, name: m.name, age: ageFromDOB(m.dateOfBirth, pinnedAsOf) }));

  // What is spent beyond what reaches the bank: PF, the employer's NPS and professional tax are
  // part of the leftover the plan counts, but none of them can pay a bill.
  const salariedNow = householdScope.scopeEarners.filter((m) => (m.salary?.annualCTC ?? 0) > 0);
  const neverInHand = salariedNow.length
    ? pfFromRows(withoutEpsShare(household.investments, household.members)) +
      salariedNow.reduce(
        (s, m) => s + (m.salary?.employerNpsAnnual ?? 0) + PROFESSIONAL_TAX_ANNUAL_PER_EARNER,
        0,
      )
    : 0;
  // Before the money set aside as not invested: that is still in hand to pay a bill.
  const cashToday =
    (householdScope.annualIncome.total -
      householdScope.annualTax -
      householdScope.annualExpensesToday -
      householdScope.annualEpsShare -
      neverInHand) /
    12;
  const cashShortfallMonthly = Number.isFinite(cashToday) ? Math.max(0, -Math.round(cashToday)) : 0;

  // The part of NPS saving that ends up as annuity or tax is not corpus.
  const spendable = (schedule: ContributionSchedule): ContributionSchedule =>
    npsLockedMonthly <= 0 || typeof schedule === "number"
      ? schedule
      : (yearIndex: number) => {
          const amount = schedule(yearIndex);
          return amount > 0 ? Math.max(0, amount - npsLockedMonthlyAt(yearIndex)) : amount;
        };

  // QN-5 (T-379): optional EXTRA segments from the override seam (the "roll the EMI into
  // investing when the loan ends" lever) are SUMMED onto the base inflow — each segment gets
  // its own resolver because `buildContributionResolver` picks the latest-starting segment on
  // overlap (replace semantics), and a lever must add to the residual, never replace it. With no
  // segments the base schedule passes through untouched (scalar stays scalar).
  const extraSegments = (overrides?.extraContributionSegments ?? []).filter(
    (s) => Number.isFinite(s.amount) && s.amount > 0 && Number.isFinite(s.startAtAge),
  );
  const householdContributionSchedule: ContributionSchedule =
    extraSegments.length === 0
      ? spendable(baseContributionSchedule)
      : (() => {
          const extras = extraSegments.map((s) => buildContributionResolver([s], anchorAge));
          return (yearIndex: number) => {
            const spent = spendable(baseContributionSchedule);
            const base = typeof spent === "function" ? spent(yearIndex) : spent;
            const added = extras.reduce((sum, r) => sum + r(yearIndex), 0);
            // With spending above pay the base is 0, so what is added covers the gap first.
            const short =
              monthlyContribution <= 0 && contributionOverride == null
                ? Math.min(0, leftOverAt(yearIndex, householdScope.conservativePaths))
                : 0;
            return short < 0 ? Math.max(0, added + short) : base + added;
          };
        })();

  // Headline FIRE dates (FireHero) — the ADEQUACY leg (corpus grows to the FIRE
  // number) in the REAL frame. The bridge layer below can push the HEADLINE later
  // when the adequate corpus is not yet liquid (#15). Lean/Fat stay corpus-only.
  // gh #39: a household with no expenses has fireNumber 0 → calculateYearsToTarget
  // returns 0 (corpus 0 ≥ target 0) → the dashboard falsely claims "already at FIRE"
  // for a brand-new zero-data user. There is no real FIRE target to reach, so the
  // honest value is UNREACHABLE (Infinity) — FireHero then shows "increase income or
  // savings" and the crossovers show "not within horizon". A genuine achiever has
  // fireNumber > 0 (real expenses) and is unaffected.
  const hasFireTarget = fireNumber > 0;

  // ADR-0006 nominal frame. `householdContributionSchedule` is REAL (today's ₹/month, ADR-0004);
  // the nominal inflow is that amount grown at general CPI. A NON-POSITIVE SCALAR is passed
  // through UNCHANGED so `calculateYearsToTarget`'s `monthlySavings <= 0 → Infinity` empty-state
  // sentinel still fires (a function schedule is never eagerly rejected — it may ramp up).
  const toNominalContribution = (real: ContributionSchedule): ContributionSchedule => {
    if (typeof real === "number" && real <= 0) return real;
    return (yearIndex: number) =>
      (typeof real === "function" ? real(yearIndex) : real) * cpiFactor(yearIndex);
  };
  const nominalContributionSchedule = toNominalContribution(householdContributionSchedule);
  // Spending above pay today: no date is worked out from it (the schedule above is 0), but the
  // chart and "you'll have by" still take the gap out of the savings, year by year.
  const haveContributionSchedule: ContributionSchedule =
    contributionOverride == null && leftOverAt(0, householdScope.conservativePaths) < 0
      ? (y: number) => leftOverAt(y, householdScope.conservativePaths)
      : householdContributionSchedule;
  const chartContributionSchedule = toNominalContribution(haveContributionSchedule);
  // The one number quoted as "your return": the yearly returns up to the age the household entered,
  // as a single rate. Trying another stop age does not change it.
  const quotedYears = Math.max(1, Math.round(enteredStopAge - anchorAge));
  let grown = 1;
  for (let y = 0; y < quotedYears; y++) grown *= 1 + expectedReturnSchedule(y) + glideShedAt(y);
  const blendedReturn = Math.pow(grown, 1 / quotedYears) - 1;
  const realBlendedReturn = toRealReturn(blendedReturn);

  // ADR-0006 Phase 1b (MEDIUM-4) — the CPI-RE-INDEXED real inflow, for engines that work in the
  // CPI-real frame (the Monte Carlo band, `lever-bands`) rather than the nominal one the headline
  // solves in. Deflating the nominal path reproduces the real path exactly for RETURNS but NOT for
  // contributions: the nominal inflow steps once a year, so the amount paid in month `j` of year
  // `y` is worth `C_real(y)·(1+CPI)^−(j+1)/12` in today's rupees — strictly less than `C_real(y)`
  // in every month. Handing a real-frame engine the un-discounted `C_real(y)` credits the
  // household with purchasing power the nominal kernel never gives them, which put the band's p50
  // ~0.4 years AHEAD of the headline it exists to bracket. The factor is the mean of those twelve
  // monthly discounts — exact for the year's contribution TOTAL, and independent of `y`, so it is
  // one scalar.
  // ADR-0006 Phase 1d: hoisted to an exported function so a spec fixture can COMPUTE it instead
  // of hard-coding a rounded copy — the first hard-coded copy (0.96766) was simply wrong, and a
  // wrong constant in a test is a lock on the wrong behaviour. At 6% CPI it is 0.969067.
  const CPI_WITHIN_YEAR_REINDEX = cpiWithinYearReindexFactor(generalInflation);
  const bandContributionSchedule: ContributionSchedule =
    typeof householdContributionSchedule === "number" && householdContributionSchedule <= 0
      ? householdContributionSchedule
      : (yearIndex: number) =>
          (typeof householdContributionSchedule === "function"
            ? householdContributionSchedule(yearIndex)
            : householdContributionSchedule) * CPI_WITHIN_YEAR_REINDEX;

  // ---------------- ADR-0006 Phase 1c: the REGULAR target is a SUM OF COMPONENT SCHEDULES -------
  // Phase 1 grew the WHOLE target at one rate (the household basket). That is right for the
  // perpetual legs and wrong for the dated ones: an education goal must rise at education
  // inflation, and it must STOP rising once it has been paid.
  //
  //   target(t) = (base + contingency)·(1+b)^t
  //             + reservation·(1+healthcareInflation)^t
  //             + Σ goal_i.todayAmount·(1+rate_i)^min(t, dueYears_i)
  //
  // At t = 0 this is EXACTLY `fireNumber`, so the headline SIZE does not move — only its
  // TRAJECTORY. Each goal is held FLAT IN NOMINAL RUPEES after its due year: the money was spent
  // then, so growing it for another twenty years is fiction. Holding it flat rather than removing
  // it is still conservative (the corpus must have carried the full amount to the due date and is
  // never credited back), and it never grows past the due year.
  /**
   * ADR-0006 Phase 1d — the price index for one dated goal.
   *
   * `inflationBucket` is OPTIONAL on a planned line and most real entries never carry one: the
   * goal forms and `derived-records.ts` classify by `kind` ("education", "marriage", "medical",
   * "general"), which is the field the user actually chooses. Routing on the bucket alone and
   * falling straight through to general CPI therefore inflated a ₹50 L college fund at 6% instead
   * of 9% for anyone who had not hand-set a bucket — the target came out too small, which is the
   * optimistic direction and the one this ADR exists to remove.
   *
   * So the bucket wins when it is set (an explicit override stays an override), and otherwise the
   * `kind` decides — via `plannedGoalRise`, shared with the screens, so the kernel, the
   * store's legacy backfill and the goal form cannot answer this differently.
   */
  /** One dated lump: its today's-₹ size, its own price index, and when it stops rising. */
  const plannedGoalComponents = familyLayer.allPlannedGoals.map((g) => ({
    todayAmount: Math.max(0, g.todayAmount ?? 0),
    rate: plannedGoalRise(g, assumptions),
    // Same origin as `derived-records.ts` / `adequacy.ts` — a calendar targetYear, floored at now.
    dueYears: Math.max(0, g.targetYear - currentCalendarYear),
  }));
  /** The perpetual ONGOING-SPEND legs, which ride the household basket. */
  /** Nominal ₹ in the healthcare-shock reservation at `t` — its own medical price path. */
  const premiumReserveNominalAt = (t: number): number =>
    premiumInput.premiumToday > 0
      ? healthPremiumReserveAt(t) * Math.pow(1 + assumptions.inflation, Math.max(0, t))
      : 0;
  const leanPremiumNominalAt = (t: number): number =>
    premiumInput.premiumToday > 0
      ? leanPremiumReserveAt(t) * Math.pow(1 + assumptions.inflation, Math.max(0, t))
      : 0;
  const healthcareReservationNominalAt = (t: number): number =>
    shockBuffer * Math.pow(1 + assumptions.healthcareInflation, Math.max(0, t)) +
    premiumReserveNominalAt(t);
  const returnInYear = (y: number): number =>
    expectedReturnSchedule(y);
  /** ₹1 left invested from year `from` to year `to`, at the plan's own returns. */
  // The whole years after each `from` are multiplied once and remembered, in the same order.
  const growthSeen = new Map<number, number[]>();
  const growth = (from: number, to: number): number => {
    if (to <= from) return 1;
    let whole = growthSeen.get(from);
    if (whole === undefined) growthSeen.set(from, (whole = [1]));
    const first = Math.floor(from);
    const reached = Math.max(0, Math.floor(to) - first);
    while (whole.length <= reached) {
      const year = first + whole.length - 1;
      const start = Math.max(from, year);
      whole.push(whole[whole.length - 1] * Math.pow(1 + returnInYear(year), year + 1 - start));
    }
    const factor = whole[reached];
    const last = Math.max(from, first + reached);
    return to > last ? factor * Math.pow(1 + returnInYear(Math.floor(last)), to - last) : factor;
  };
  const goalPriceAt = (g: (typeof plannedGoalComponents)[number], t: number): number =>
    g.todayAmount * Math.pow(1 + g.rate, Math.min(Math.max(0, t), g.dueYears)) * goalGrossUp;
  /** Nominal ₹ of the goals still to be paid at fractional year `t` (ADR-0010). */
  const plannedGoalsNominalAt = (t: number): number =>
    plannedGoalComponents.reduce((sum, g) => (g.dueYears < t ? sum : sum + goalPriceAt(g, t)), 0);
  /**
   * ADR-0010: what the goals already paid by year `t` have taken out of the savings, with the growth
   * that money would have earned. A goal is in exactly one of this and `plannedGoalsNominalAt`.
   */
  const goalsPaidSeen = new Map<number, number>();
  const goalsPaidNominalAt = (t: number): number => {
    let paid = goalsPaidSeen.get(t);
    if (paid === undefined) {
      paid = plannedGoalComponents.reduce(
        (sum, g) => (g.dueYears < t ? sum + goalPriceAt(g, g.dueYears) * growth(g.dueYears, t) : sum),
        0,
      );
      goalsPaidSeen.set(t, paid);
    }
    return paid;
  };
  /** The goals paid before year `t`, each at its price when due, in today's rupees. */
  const goalsDueBeforeReal = (t: number): number =>
    plannedGoalComponents.reduce(
      (sum, g) => (g.dueYears < t ? sum + goalPriceAt(g, g.dueYears) / Math.pow(1 + generalInflation, g.dueYears) : sum),
      0,
    );
  // Rent rises with general prices and spending with the household's faster basket, so the rent
  // covers less of the spending the later work stops. Only the part it pays off grows more slowly.
  const rentFree =
    rentNetAnnual > 0 ? corpusFor(retirementAnnualExpensesToday, effectiveSWR, withoutRent(taxProfile)) : 0;
  const rentPaysOff =
    rentNetAnnual > 0 ? rentFree - corpusFor(retirementAnnualExpensesToday, effectiveSWR, taxProfile) : 0;
  const baseNominalAt = (t: number): number =>
    rentNetAnnual > 0
      ? Math.max(
          rentFree * basketFactor(t) - rentPaysOff * cpiFactor(t),
          Math.min(rentFree, retirementAnnualExpensesToday / 2) * basketFactor(t),
        )
      : baseFireNumber * basketFactor(t);
  /** The FIRE number at year `t`: what must be in hand then, with paid goals already gone. */
  const regularNeedNominalAt = (t: number): number =>
    baseNominalAt(t) +
    extendedContingencyCorpusToday * basketFactor(t) +
    healthcareReservationNominalAt(t) +
    plannedGoalsNominalAt(t);
  /**
   * The headline REGULAR target in NOMINAL rupees at fractional year `t`, as the solver reads it:
   * the FIRE number plus the goals paid on the way, so that savings which never pay them out
   * (`calculateYearsToTarget`, the Monte Carlo band, the levers) still have to cover them. The same
   * test as deducting each goal from the savings on its date and comparing with the FIRE number.
   */
  const regularTargetSchedule: TargetSchedule = (t: number) =>
    regularNeedNominalAt(t) + goalsPaidNominalAt(t);
  /**
   * The same target split into the three components the QN-4 explainer narrates, in TODAY's rupees
   * at year `t` (nominal ÷ CPI^t). They sum to `total` exactly — "the steps add up" is an e2e
   * contract, so the split must never be re-derived from a single scalar drift.
   */
  const regularTargetComponentsRealAt = (t: number) => {
    const deflator = Math.pow(1 + generalInflation, Math.max(0, t));
    const basket = basketFactor(Math.max(0, t)) / deflator;
    const base = baseNominalAt(Math.max(0, t)) / deflator;
    const healthcareReservationReal = healthcareReservationNominalAt(Math.max(0, t)) / deflator;
    const plannedGoals =
      extendedContingencyCorpusToday * basket + plannedGoalsNominalAt(t) / deflator;
    return {
      base,
      plannedGoals,
      healthcareReservation: healthcareReservationReal,
      /** The part of `healthcareReservation` that pays health insurance after the job (F10). */
      healthPremium: premiumReserveNominalAt(Math.max(0, t)) / deflator,
      /** What Lean reserves for the same cover (not in `total`). */
      leanHealthPremium: leanPremiumNominalAt(Math.max(0, t)) / deflator,
      total: base + plannedGoals + healthcareReservationReal,
    };
  };

  // Lean and Fat are priced exactly as the milestones card and What-If price them, so one name is
  // one amount on every screen. They hold no goals, but the goals are paid out of the same savings.
  const priceVariants = stopAgeVariantPricer(
    { retirementAnnualExpensesToday, effectiveSWR, taxProfile, regularTargetComponentsRealAt },
    assumptions.leanMultiplier,
    assumptions.fatMultiplier,
  );
  const variantTargetSchedule = (key: "lean" | "fat") => (t: number) => {
    const years = Math.max(0, t);
    return (
      priceVariants(regularTargetComponentsRealAt(years))[key] * Math.pow(1 + generalInflation, years) +
      goalsPaidNominalAt(t)
    );
  };
  const leanTargetSchedule = variantTargetSchedule("lean");
  const fatTargetSchedule = variantTargetSchedule("fat");

  const corpusOnlyYearsToRegular = hasFireTarget
    ? calculateYearsToTarget(
        fireWithdrawableCorpus,
        regularTargetSchedule,
        nominalContributionSchedule,
        expectedReturnSchedule,
      )
    : Number.POSITIVE_INFINITY;
  // ADR-0007 / gh #185 — the SECOND number: "FIRE at 51, or 42 if your 12% hikes continue".
  // Same solver, same target, same return schedule — ONLY the income growth rate differs. It is a
  // separate field and never substituted into the headline: an optimistic headline makes this
  // persona UNDER-SAVE, which is the Tier-0 failure mode (spec §3.2, `goal-anchored-decisions.md`).
  const expectedNominalContributionSchedule = toNominalContribution(
    spendable(expectedContributionSchedule),
  );
  const expectedYearsToRegular = hasFireTarget
    ? calculateYearsToTarget(
        fireWithdrawableCorpus,
        regularTargetSchedule,
        expectedNominalContributionSchedule,
        expectedReturnSchedule,
      )
    : Number.POSITIVE_INFINITY;

  const yearsToLean = hasFireTarget
    ? calculateYearsToTarget(
        fireWithdrawableCorpus,
        leanTargetSchedule,
        nominalContributionSchedule,
        expectedReturnSchedule,
      )
    : Number.POSITIVE_INFINITY;
  const yearsToFat = hasFireTarget
    ? calculateYearsToTarget(
        fireWithdrawableCorpus,
        fatTargetSchedule,
        nominalContributionSchedule,
        expectedReturnSchedule,
      )
    : Number.POSITIVE_INFINITY;

  // ----- #15 accumulation bridge: corpus-adequate ≠ FIRE-ready -----
  // At the age the corpus first meets the FIRE number, check that the LIQUID
  // runway covers every retirement year until locked money (PPF / NPS annuity)
  // unlocks. A short bridge moves the headline FIRE age LATER. A fully-liquid
  // household has no locked window → covered → headline unchanged (byte-identical).
  const bridge = computeBridge();
  // Only a genuine liquidity SHORTFALL moves the headline later — when the bridge
  // is covered (or not evaluated), the headline stays exactly on the adequacy leg
  // (byte-identical; no rounding artifact from the bridge's integer age math).
  const yearsToRegular =
    bridge && !bridge.covered
      ? Math.max(corpusOnlyYearsToRegular, bridge.effectiveFireAge - anchorAge)
      : corpusOnlyYearsToRegular;

  function computeBridge() {
    // Only meaningful when the corpus actually reaches the FIRE number at a
    // plannable age. An unreachable target (Infinity) or one past the plan
    // horizon leaves the headline on the adequacy leg.
    if (!Number.isFinite(corpusOnlyYearsToRegular)) return null;
    const adequacyAge = anchorAge + Math.ceil(corpusOnlyYearsToRegular - 1e-9);
    if (adequacyAge > planToAge) return null;

    const dobForOwner = (ownerId: string): string | null => {
      const direct = members.find((m) => m.id === ownerId);
      if (direct) return direct.dateOfBirth;
      // "Joint" (or an unmatched owner) anchors to the primary earner — the bridge is the
      // ADEQUACY leg, so it stays household-scoped even under an explicit member lens (#23).
      const anchorMember = earners[0] ?? members[0];
      return anchorMember?.dateOfBirth ?? null;
    };

    const holdings: BridgeHolding[] = fireCorpusInvestments.map((asset) => ({
      asset,
      ownerDob: dobForOwner(asset.ownerId),
      npsSector: npsSectorOf(asset.ownerId),
    }));

    // Bridge rental cash, post-tax & per-line (Sec 24a let-out → gross·(1−mr·0.7); exempt → full).
    // Extracted to bridgeRentalPostTaxAnnual() so the #29 formula is unit-tested directly. #29
    // Uses HOUSEHOLD-scope other-income (adequacy, not the lensed display) — #23.
    const rentalAnnualPostTax =
      Math.max(
        0,
        bridgeRentalPostTaxAnnual(rentAfterStop, householdMarginalRate) -
          rentAfterStop.reduce((s, o) => s + (o.municipalTaxes ?? 0), 0),
      ) *
      (1 - RENT_UPKEEP_ALLOWANCE);
    const postTax = (gross: number) => gross * (1 - householdMarginalRate);

    // EPS pension + gratuity aggregated over the HOUSEHOLD earners (Phases D, E) — adequacy stays
    // whole-household even under a member lens (#23).
    let epsAnnualGross = 0;
    let gratuityNet = 0;
    for (const m of householdEarners) {
      // Pension service ends when work does: at the age the corpus is reached, not the target.
      const eps = deriveEpsPensionForMember(m, pinnedAsOf, Math.min(corpusOnlyYearsToRegular, salaryYearsLeft(m.id)));
      if (eps) epsAnnualGross += eps.annualPension;
      const grat = deriveGratuityForMember(
        m,
        Math.min(corpusOnlyYearsToRegular, salaryYearsLeft(m.id)),
        assumptions.inflation,
      );
      if (grat) gratuityNet += grat.net;
    }

    // Map today's holding values to the corpus at the retirement age: it grows
    // toward the FIRE number via contributions + returns. The base MUST match
    // the holdings being scaled — `holdings` is the FULL corpus, so scale on
    // totalCorpus, not the annuity-excluded withdrawable corpus (using the
    // smaller denominator would over-scale NPS and over-credit its annuity income
    // — an optimistic error).
    // ADR-0006: the corpus at the adequacy age equals the NOMINAL target there; the bridge runs
    // in TODAY's rupees, so the scale is that target deflated at general CPI — i.e. the REAL
    // target DRIFTED at g. Using the un-drifted `fireNumber` would under-scale every holding and
    // understate the liquid runway (which happens to be conservative, but it is the wrong frame
    // and it silently disagrees with the adequacy leg the bridge is layered on).
    // ADR-0006 Phase 1c: read the COMPONENT schedule, not a single-rate drift — the goal legs stop
    // rising on their due years, so a scalar (1+g)^t over-scales every holding for a goal-heavy
    // household and over-states the liquid runway (the optimistic direction).
    const driftedTargetReal = regularTargetComponentsRealAt(adequacyAge - anchorAge).total;
    const corpusScale = totalCorpus > 0 ? driftedTargetReal / totalCorpus : 1;

    // #212 — PER-TRANCHE PROJECTION. `corpusScale` above is retained ONLY as the fallback for a
    // holding with no instrument rule; the primary path now projects each accessibility family by
    // its own mechanics.
    //
    // WHAT WAS ACTUALLY WRONG (corrected after the #212 FinTech review): the COMPOSITION of the
    // retirement corpus, not its LEVEL. The portfolio TOTAL was pinned to the drifted adequacy
    // target both before and after this change — `bridgeCoverage.projectedPreTaxTotal` equals that
    // target to within ₹1 on every seed, asserted in `bridge.spec.ts` — so nothing was "inflated
    // against a CPI-only bill". The defect is that one portfolio-wide factor grew locked money as
    // if the household's whole savings residual landed in it (measured: sharmas' ₹6L PPF → ₹53.32L
    // at 8.89×, ~3.4× what ₹1.5L/yr at its own return can reach), pushing the LOCKED slice past
    // its instrument's ceiling. With the total fixed, an over-stated locked slice is exactly a
    // MIS-SPLIT of a correct total — and the liquid-vs-locked split is the one quantity the
    // coverage check consumes, so the gate read the wrong division (Tier-0, optimistic).
    //
    // The bridge runs in TODAY's rupees, so the returns handed over are REAL (nominal de-inflated
    // at general CPI) and the contributions are the REAL ₹/month each holding's own plan carries.
    // The liquid pool absorbs `driftedTargetReal − Σ(bounded projections)` so the household total
    // still equals the target the adequacy solve found (the reconciliation identity — see
    // `computeBridgeCoverage`).
    const perAssetContributionResolvers = new Map<string, (yearIndex: number) => number>();
    for (const inv of fireCorpusInvestments) {
      // NPS: the same funded flat figure the exit split above uses.
      const segments =
        inv.type === "NPS"
          ? scalarToSegments((inv.monthlyContribution ?? 0) * npsFunded)
          : inv.contributionSchedule && inv.contributionSchedule.length > 0
            ? inv.contributionSchedule
            : scalarToSegments(inv.monthlyContribution);
      const resolve = buildContributionResolver(segments, anchorAge);
      perAssetContributionResolvers.set(inv.id, (y) => (y < salaryYearsLeft(inv.ownerId) ? resolve(y) : 0));
    }

    return computeBridgeCoverage({
      holdings,
      retirementAge: adequacyAge,
      anchorAge,
      planToAge,
      // #17 cross-leg "annuity-once" CONTRACT: this MUST be GROSS annualExpensesToday,
      // NOT the spending net of pension. The NPS annuity is credited to the bridge exactly once —
      // via the NPS holding's own income stream inside computeBridgeCoverage. Feeding net
      // (gross − annuity) here would subtract the annuity a SECOND time → optimistic
      // over-coverage (the bridge looks more covered than it is → retire-too-early, a
      // Tier-0 honesty error). The adequacy leg separately nets the pension off for the
      // FIRE number — locked by derive.spec's "annuity-once" magnitude test.
      //
      // #176 follow-up (deliberately deferred, see gh good-to-have issue): the bridge runway
      // still uses the accumulation total, unchanged by #176's fix (kept narrow deliberately).
      annualExpenses: annualExpensesToday,
      // ADR-0006 Phase 1d: …and the SAME expenses re-priced year by year, so the bridge stops
      // being a mixed frame. `corpusScale` above already scales the holdings by the DRIFTED
      // target; leaving the bill flat meant a rising target made the bridge look BETTER covered,
      // which is optimistic in the one layer whose whole job is to be pessimistic.
      //
      // The drift is the BASE leg's alone — `regularTargetComponentsRealAt(t).base / baseFireNumber`
      // — because the base leg IS the perpetual ongoing-spend the retiree lives on. Dated goals
      // are lumps paid on their own dates and the medical reservation is a shock buffer; neither
      // is bridge spending, and folding either in would inflate the retiree's grocery bill at
      // education or medical inflation.
      annualExpensesAt: (t: number) =>
        annualExpensesToday * (basketFactor(t) / Math.pow(1 + generalInflation, Math.max(0, t))) +
        extraPremiumAt(premiumInput, t),
      // Goals due before the stop are already out of the pots (`heldAt` below). The money here is
      // already after sale tax, so the goal goes in without its tax gross-up.
      goalsDueAt: (t: number) =>
        plannedGoalComponents.reduce(
          (sum, g) =>
            g.dueYears === t ? sum + goalPriceAt(g, t) / goalGrossUp / Math.pow(1 + generalInflation, t) : sum,
          0,
        ),
      income: {
        rentalAnnualPostTax: Math.round(rentalAnnualPostTax),
        // EPS pension is fully taxable (no Sec 24a) — postTax() taxes the full gross, correct here.
        epsAnnualPostTax: Math.round(postTax(epsAnnualGross)),
        inflationRate: assumptions.inflation,
        epsStartAge: EPS_NORMAL_START_AGE,
      },
      exitLumpNet: Math.round(gratuityNet),
      marginalRate: householdMarginalRate,
      asOf: pinnedAsOf,
      corpusScale,
      // Also when the number is already met today: a later stop still has more saving behind it.
      projection: {
        targetReal: driftedTargetReal,
        // What each pot really holds then. Goals come out of money that is open before 60 first.
        heldAt: (years: number) => {
          const held = pots.heldAt(
            (y) => resolveContribution(nominalContributionSchedule, y),
            years,
            glideShedAt,
          );
          const open = new Set(
            fireCorpusInvestments.filter((i) => accessibilityClass(i) === "liquid").map((i) => i.id),
          );
          const sum = (ids: [string, number][]) => ids.reduce((s, [, v]) => s + v, 0);
          const rows = [...held.byHolding];
          const openTotal = held.savedShares + held.savedDeposits + sum(rows.filter(([id]) => open.has(id)));
          const lockedTotal = sum(rows.filter(([id]) => !open.has(id)));
          const paid = goalsPaidNominalAt(years);
          const kept = (total: number, taken: number) => (total > 0 ? Math.max(0, 1 - taken / total) : 0);
          const price = Math.pow(1 + generalInflation, years);
          const openKept = kept(openTotal, paid) / price;
          const lockedKept = kept(lockedTotal, Math.max(0, paid - openTotal)) / price;
          return {
            byHolding: new Map(rows.map(([id, v]) => [id, v * (open.has(id) ? openKept : lockedKept)])),
            savedShares: held.savedShares * openKept,
            savedDeposits: held.savedDeposits * openKept,
          };
        },
        realReturnFor: (asset) => toRealReturn(expectedReturn(asset, assumptions)),
        realMonthlyContributionFor: (asset, yearIndex) =>
          perAssetContributionResolvers.get(asset.id)?.(yearIndex) ?? 0,
        yearsToRetirement: adequacyAge - anchorAge,
      },
    });
  }

  // ADR-0006 Phase 1c — the component target's EFFECTIVE scalar drift, for the few consumers that
  // genuinely need one number rather than a curve (`lever-impact`'s perturbable baseline, any
  // display of "how fast is my target rising"). It is the constant real rate that reproduces the
  // component schedule at the horizon the headline was actually SOLVED at:
  //     (targetReal(T) / targetReal(0))^(1/T) − 1
  // Anchoring it on the STORED target age instead of the solved horizon put the Monte Carlo p50
  // ~5 years behind the headline (measured, Phase 1b) — the horizon must be the one the number
  // being reproduced was computed over. Falls back to the pure basket drift when no horizon is
  // solvable, where the two coincide anyway.
  const effectiveDriftHorizon = Number.isFinite(yearsToRegular)
    ? yearsToRegular
    : Math.max(0, targetRetirementAge - anchorAge);
  const effectiveTargetDriftRate =
    effectiveDriftHorizon > 0 && fireNumber > 0
      ? Math.pow(
          // The solver's bar, so that the scalar consumers cross where the headline does.
          regularTargetSchedule(effectiveDriftHorizon) /
            Math.pow(1 + generalInflation, effectiveDriftHorizon) /
            fireNumber,
          1 / effectiveDriftHorizon,
        ) - 1
      : realTargetDriftRate;
  /** The same effective drift quoted in the NOMINAL frame, for nominal-triple callers. */
  const effectiveTargetGrowthNominal = (1 + effectiveTargetDriftRate) * (1 + generalInflation) - 1;

  /**
   * ADR-0007 / gh #185 — the INFLOW's effective REAL growth rate over the solved horizon.
   *
   * The income-path inflow is no longer a scalar × a single step-up: income grows and tapers per
   * earner while creep-adjusted expenses eat into the residual, so the real inflow's own growth rate
   * is a curve. The acceleration card / lever bands (`lever-impact.FireBaseline`) take a SCALAR
   * step-up, so they get the constant real rate that REPRODUCES this kernel's inflow at the horizon
   * the headline was actually solved at — the exact same technique, and the exact same reason, as
   * `effectiveTargetDriftRate` above. Handing those surfaces the retired
   * `householdSavingsStepUpPercent` left the card's baseline ~0.7 years OPTIMISTIC against the
   * headline printed beside it (measured on the Sharmas + Mehtas seeds, this change).
   *
   * Clamped at 0 from below: a shrinking real inflow is representable in the kernel (the taper +
   * creep case) but `FireBaseline.savingsStepUpPercent` is a non-negative step-up, and a card that
   * claimed a NEGATIVE step-up would read as advice to save less. 0 is the conservative floor for
   * that surface; the kernel's own headline keeps the true falling curve.
   */
  const inflowAt = (t: number): number =>
    typeof householdContributionSchedule === "function"
      ? householdContributionSchedule(t)
      : householdContributionSchedule;
  const effectiveInflowRealGrowthPercent = (() => {
    const T = effectiveDriftHorizon;
    const c0 = inflowAt(0);
    if (!(T > 0) || !(c0 > 0)) return 0;
    // Match the SUM of the inflow over the horizon, not its endpoint. A CAGR fitted to the
    // endpoint alone (`(c(T)/c(0))^(1/T)`) reproduces the last year's rupees and misses the ones
    // in between: on the Sharmas seed that left the card's baseline 0.83 years from the headline
    // beside it, because the income path is CONCAVE (it tapers) while a constant-rate curve is
    // convex. Fitting the total contributed is the right target — years-to-FIRE is driven by how
    // many rupees arrive, not by the final month's cheque. Solved by bisection on [0, 15]% because
    // the sum is monotone in the rate and there is no closed form once the taper is in play.
    let actualSum = 0;
    const years = Math.ceil(T);
    for (let y = 0; y < years; y++) actualSum += inflowAt(y);
    if (!(actualSum > 0)) return 0;
    const sumAtRate = (ratePct: number): number => {
      let total = 0;
      for (let y = 0; y < years; y++) total += c0 * Math.pow(1 + ratePct / 100, y);
      return total;
    };
    // Only a salary stopping makes the fall real enough to pass on; other dips stay at 0.
    const falls = householdScope.salaryStops.some((x) => x.inYears < years);
    if (sumAtRate(0) >= actualSum && !falls) return 0;
    let lo = falls ? -15 : 0;
    let hi = 15;
    if (sumAtRate(hi) <= actualSum) return hi;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (sumAtRate(mid) < actualSum) lo = mid;
      else hi = mid;
    }
    const rate = (lo + hi) / 2;
    return Number.isFinite(rate) ? (falls ? rate : Math.max(0, rate)) : 0;
  })();

  const yfat = Number.isFinite(yearsToFat) ? yearsToFat : 30;
  const projectionHorizonYears = Math.min(60, Math.max(20, Math.ceil(yfat) + 5));

  // A9.1 — Floor/Ceiling decumulation overlay (Constant → undefined → unchanged).
  const decumulation =
    assumptions.withdrawalRule === "FloorCeiling"
      ? {
          retirementAge: targetRetirementAge,
          config: { ...DEFAULT_FLOOR_CEILING, swr: tableSWR, inflation: householdInflation },
          retirementIncomeAnnual: npsAnnuityLevel,
        }
      : undefined;

  const grossProjection = projectCorpus({
    currentCorpus: fireWithdrawableCorpus,
    // ADR-0006: the chart runs the SAME nominal frame as the headline — nominal inflow (real ×
    // CPI), nominal returns, and the expense/target line grown at the household BASKET. Before
    // ADR-0006 this line grew at general CPI to make the two frames agree by collapsing both;
    // now they agree because they are the same frame.
    monthlyContribution: chartContributionSchedule,
    expectedReturns: expectedReturnSchedule,
    inflation: householdInflation,
    // The chart's REGULAR target must be the headline FIRE number (base + family layer +
    // healthcare reservation), not expenses ÷ SWR — otherwise the crossover sits 4–8 years
    // earlier than the headline (measured on all four seeds before ADR-0006).
    regularTargetToday: fireNumber,
    // ADR-0006 Phase 1c: and its per-year COMPONENT curve, so the chart's target line kinks
    // where the goal legs stop rising instead of riding one basket rate forever.
    regularTargetSchedule,
    leanTargetSchedule: leanTargetSchedule,
    fatTargetSchedule: fatTargetSchedule,
    annualExpensesToday: annualExpensesToday,
    startAge: anchorAge,
    swr: tableSWR,
    horizonYears: projectionHorizonYears,
    decumulation,
  });

  // ADR-0010: the chart shows the savings after the goals already paid, against the FIRE number.
  const projection = grossProjection.map((point, year) => {
    const paid = goalsPaidNominalAt(year);
    if (paid === 0) return point;
    return {
      ...point,
      corpus: Math.max(0, Math.round(point.corpus - paid)),
      targetForRegular: Math.round(point.targetForRegular - paid),
      targetForLean: Math.round(point.targetForLean - paid),
      targetForFat: Math.round(point.targetForFat - paid),
    };
  });

  /**
   * Goals the savings cannot pay in full on their date, before the FIRE date. The headline treats
   * the rest as borrowed at the plan's return and repaid from later savings, so the screen says so.
   * Goals due in one year are tested together: they are paid from the same savings. The savings are
   * walked with saving only, never drawing down: these all fall before work stops.
   */
  const goalShortfalls: Array<{ label: string; year: number; shortToday: number }> = [];
  const goalYears = [...new Set(plannedGoalComponents.map((g) => g.dueYears))]
    .filter((due) => due < yearsToRegular)
    .sort((x, y) => x - y);
  let saved = fireWithdrawableCorpus;
  let walked = 0;
  for (const due of goalYears) {
    for (; walked < due * 12; walked++) {
      const year = Math.floor(walked / 12);
      const inflow =
        typeof nominalContributionSchedule === "function"
          ? nominalContributionSchedule(year)
          : nominalContributionSchedule;
      saved = Math.max(0, saved * Math.pow(1 + returnInYear(year), 1 / 12) + inflow);
    }
    const these = plannedGoalComponents.flatMap((g, i) => (g.dueYears === due ? [i] : []));
    const price = these.reduce((sum, i) => sum + goalPriceAt(plannedGoalComponents[i]!, due), 0);
    const short = Math.min(price, goalsPaidNominalAt(due) + price - saved);
    if (short > 1) {
      const first = familyLayer.allPlannedGoals[these[0]!]!;
      goalShortfalls.push({
        label: these.length > 1 ? `${first.label} and ${these.length - 1} more` : first.label,
        year: first.targetYear,
        shortToday: Math.round(short / Math.pow(1 + generalInflation, due)),
      });
    }
  }

  // gh #39: with no FIRE target (zero expenses) the projection corpus 0 "crosses"
  // target 0 at year 0, so the Lean/Fat labels falsely show "achieved now". No target
  // → no crossovers (findCrossovers([]) yields all-null years → "not within horizon").
  const crossovers = hasFireTarget ? findCrossovers(projection) : findCrossovers([]);

  const progressPercent = progressTowards(fireWithdrawableCorpus, fireNumber);

  // #81 Phase 2: the canonical HOUSEHOLD FIRE age (anchor + ceil(years-to-FIRE)) — the SINGLE
  // source every surface displays, so FireHero, the individual-FIRE card, and any future consumer
  // never disagree (the round-vs-ceil 56/57 drift the rule-33 verifier caught). null when FIRE is
  // unreachable within the horizon.
  const householdFireAge = Number.isFinite(yearsToRegular)
    ? anchorAge + Math.ceil(yearsToRegular)
    : null;

  // ADR-0007 / gh #185 — the EXPECTED FIRE age (the second number). Same ceil convention as the
  // headline so the two never disagree by a rounding step. `expectedFireAgeBasis` is the highest
  // typed nominal hike% among this household's earners, and is null when nobody typed one that
  // beats the conservative default — in which case `expectedFireAge` equals the headline and the UI
  // must show ONE number, not two identical ones.
  const expectedFireAge = Number.isFinite(expectedYearsToRegular)
    ? anchorAge + Math.ceil(expectedYearsToRegular)
    : null;
  // The basis is non-null ONLY when the expected run is genuinely BETTER than the headline and the
  // user actually typed a hike. Deciding it from the SOLVED result rather than by comparing rates is
  // what lets `expectedRealGrowthPercent` stay honest arithmetic (FinTech H2): a user whose hike is
  // below inflation now gets a truthful `expectedYearsToRegular` that is no better than the
  // headline, and a null basis tells the UI to show ONE number instead of a second, worse one
  // labelled as their own expectation.
  const expectedFireAgeBasis =
    householdScope.expectedBasisPercent > 0 &&
    Number.isFinite(expectedYearsToRegular) &&
    expectedYearsToRegular < corpusOnlyYearsToRegular - 1e-9
      ? householdScope.expectedBasisPercent
      : null;

  // #81 Phase 2: standalone individual FIRE per ADULT — a clearly-caveated SECONDARY view. The
  // household fireNumber/yearsToRegular above stay the PRIMARY, decision-driving figures and are
  // INVARIANT to member selection (this block only ADDS; it never feeds the household path). The
  // gap = household annual expenses − Σ(adults' attributable expenses) = the dependents' costs
  // (ring 3) + any unsplit remainder — surfaced so the individual numbers are never misread as
  // "the family can stop". computeIndividualFire owns the attribution (single canonical helper).
  /** One lookup per exit year: the solver asks for the share in every month it steps through. */
  const npsLockedShareAt = (years: number) => {
    const known = new Map<string, number>();
    return (ownerId: string): number => {
      let share = known.get(ownerId);
      if (share === undefined) {
        const split = npsSplitAt(years, ownerId);
        share =
          split.totalCorpus > 0
            ? (split.annuityCorpus + npsLumpSumTax(split.taxableLumpSum, householdMarginalRate)) /
              split.totalCorpus
            : 0;
        known.set(ownerId, share);
      }
      return share;
    };
  };
  const memberFireAt = (memberId: string, profile: WithdrawalTaxProfile, exitYears: number) =>
    computeIndividualFire(household, assumptions, memberId, lens.currentFY, overrides, pinnedAsOf, {
      // #232: the members' surpluses are conserved to THIS household surplus, year by year.
      // The person looked at works until the date being solved; the others stop as in the household.
      householdRealMonthlySurplusAt: (t) =>
        householdScope.realMonthlySurplusAt(
          t,
          householdScope.conservativePaths.map((p) => (p.ownerId === memberId ? { ...p, stopAge: undefined } : p)),
        ),
      salaryStopAges: new Map(
        householdScope.conservativePaths
          .filter((p) => p.ownerId !== memberId && p.stopAge !== undefined)
          .map((p) => [p.ownerId!, p.stopAge!]),
      ),
      householdAnnualSavings: householdScope.annualSavings,
      householdAnnualEps: householdScope.scopeEarners.reduce((s, m) => s + epsShareAnnualFor(m), 0),
      taxProfile: profile,
      premiumReserveNominalAt,
      nps: {
        fundedShare: npsFunded,
        // The exit rules and limits apply to each account holder's own balance.
        lockedShareOf: npsLockedShareAt(exitYears),
      },
    });
  /** The adult's own date can differ from the household's, and with it the NPS exit rule. The rule
   *  is then worked out again for their date, and the later of the two answers is kept. */
  const memberFire = (memberId: string, profile: WithdrawalTaxProfile) => {
    const planned = memberFireAt(memberId, profile, npsYears);
    if (!planned || !npsHoldings.length || !Number.isFinite(planned.yearsToIndividualFire)) return planned;
    const ownYears = Math.max(0, Math.floor(planned.yearsToIndividualFire));
    if (ownYears === npsYears) return planned;
    const own = memberFireAt(memberId, profile, ownYears);
    return own && own.yearsToIndividualFire > planned.yearsToIndividualFire ? own : planned;
  };
  // Worked out on first use: the solver's many runs read it only under a member lens.
  const individualFire = once(() => members
    .filter((m) => isAdultRole(m.role))
    .map((m) => {
      const result = memberFire(m.id, taxProfile);
      const stopsBefore60 =
        result != null && result.anchorAge + Math.floor(result.yearsToIndividualFire) < 60;
      return stopsBefore60 && taxProfile.mixes.length === 1 ? memberFire(m.id, lockedTaxProfile) : result;
    })
    .filter((r): r is NonNullable<ReturnType<typeof computeIndividualFire>> => r != null));
  const individualFireExpenseGap = () =>
    Math.max(
      0,
      Math.round(
        householdScope.annualExpensesToday -
          individualFire().reduce((s, r) => s + r.attributableAnnualExpenses, 0),
      ),
    );

  return {
    applyMemberLens,
    lensedMembers,
    lensedEarners,
    lensedInvestments,
    lensedLiabilities,
    lensedInsurance,
    lensedBusinesses,
    lensedOtherIncome,
    // #81 Phase 1 — member-attributable expense DISPLAY (display-only; FIRE total unchanged).
    lensedRecurringExpenses,
    lensedPlannedExpenses,
    lensedMonthlyExpenses,
    anchorAge,
    targetRetirementAge,
    annualExpensesToday,
    // #176: the retirement expense base (accumulation total minus recurring lines that end
    // before `targetRetirementAge`) — exposed so callers/tests can reconstruct `baseFireNumber`
    // without re-deriving the horizon split themselves.
    retirementAnnualExpensesToday,
    annualIncome,
    annualTax,
    annualSavings,
    monthlyContribution,
    monthlyShortfall: cashShortfallMonthly,
    monthlyTakeHome,
    salaryStops: salaryStopsThatMatter(householdScope.salaryStops, yearsToRegular),
    /** Two or more salaries are all counted to the FIRE date, which the screen has to say. */
    quotedAgeShift,
    /** What `derive()` assumed for unanswered properties; null where nothing was open. */
    propertyAssumed: null as SellOrKeep | null,
    olderAgeShift: earnerAgeGaps.older,
    assumesAllKeepWorking:
      householdScope.salaryStops.length === 0 &&
      members.filter((m) => isPartnerAdult(m) && (m.salary?.annualCTC ?? 0) > 0).length > 1,
    /** Each salaried partner of a couple with no chosen earlier stop. */
    salariedPartners,
    /** Who the date needs to be still earning after 60, and to what age. */
    earnsPast60: earnsPast60For(salariedPartners, yearsToRegular, planToAge, householdScope.anchorAge, earnerAgeGaps.older),
    savingsRate,
    effectiveSWR,
    tableSWR,
    planToAge,
    fireNumber,
    baseFireNumber,
    withdrawalTaxAnnual,
    taxProfile,
    familyLayer,
    familyLayerCorpus,
    /** The yearly family buffer the target is sized for, after payments that end by the stop. */
    extendedContingencyAnnual,
    healthcareReservation,
    healthcareReservationPercent,
    variants: {
      leanFIRE: variants.leanFIRE + leanPremiumReserveAt(0),
      regularFIRE: variants.regularFIRE + healthPremiumReserve,
      fatFIRE: variants.fatFIRE + healthPremiumReserve,
    },
    /** F10: the part of the FIRE number that pays health premiums after the job ends. */
    healthPremiumReserve,
    /** F10: the same money if work stops `t` years from now. */
    healthPremiumReserveAt,
    /** F10: yearly premium beyond what spending already holds, `t` years from now. */
    extraHealthPremiumAt: (t: number, heldFrom?: number) => extraPremiumAt(premiumInput, t, heldFrom),
    /** Each holding with its value (future rupees) and tax treatment when work stops. */
    /** Part of the shares the glide path has moved into deposits by then, 0 to 1. */
    equityShiftedAtStop: glideShift,
    /** Part of today's holdings a fall in shares would hit, 0 to 1. */
    sharesShare: partInShares(taxedHoldings),
    /** Income less tax and spending, ₹ a year in today's money, `year` years from now; can be negative. */
    annualSurplusAt: (year: number) => householdScope.signedAnnualSurplusAt(year, householdScope.conservativePaths),
    /** Years each earner's salary still runs; the first earner's is open-ended. */
    earnerYearsLeft: householdEarners.map((m) => salaryYearsLeft(m.id)),
    holdingsAtStop: taxedHoldings.map((asset, i) => ({ asset, ...retirementHoldings[i]! })),
    blendedReturn,
    // ADR-0006: the glide-tapered NOMINAL per-year return the headline solver + the projection
    // both compound at. Exposed so the QN-2 solver's "what you'll have by N" grows the corpus on
    // the SAME schedule the FIRE age was solved with, in the same frame.
    expectedReturnSchedule: expectedReturnSchedule as ReturnSchedule,
    realBlendedReturn,
    retirementReturn,
    realLivingReturn,
    // The glide-tapered REAL per-year return the deterministic corpusOnlyYearsToRegular
    // uses — exposed so the #18 Monte Carlo band can taper its per-year MEAN identically
    // and the MC p50 converges to the headline for glide-ON households (#24 Part 1).
    realReturnSchedule,
    realDrawdownSchedule,
    planYear: currentCalendarYear,
    // T-377: the ACTUAL corpus-inflow schedule the headline was solved with (scalar by default,
    // step-up-resolved when householdSavingsStepUpPercent > 0). Exposed so the solver projects
    // "what you will have" with the SAME inflow the kernel used, never a parallel schedule.
    householdContributionSchedule,
    haveContributionSchedule,
    // ADR-0006: the REAL drift of the FIRE target, (1+basket)/(1+CPI) − 1. Exposed so the Monte
    // Carlo band (which stays in the CPI-real frame) can drift its target at the same rate the
    // headline does, and so the solver quotes a today's-₹ need for the RIGHT year. 0 exactly when
    // all four inflation buckets equal general CPI.
    realTargetDriftRate,
    // ADR-0006 Phase 1c: the REGULAR target as a per-year NOMINAL schedule (perpetual legs at the
    // basket, each dated goal at its own bucket rate, held flat after its due year), the same
    // curve split into today's-₹ components, and the effective scalar drift that reproduces it
    // over the SOLVED horizon. Every consumer of "the target over time" reads one of these —
    // never a re-derived single rate.
    regularTargetSchedule,
    regularTargetComponentsRealAt,
    goalsPaidNominalAt,
    goalsDueBeforeReal,
    goalShortfalls,
    effectiveTargetDriftRate,
    effectiveTargetGrowthNominal,
    effectiveInflowRealGrowthPercent,
    // With no date, every year of the plan counts.
    drawsDownBeforeDate: Array.from({
      length: Math.max(0, Math.ceil(yearsToRegular <= planToAge - anchorAge ? effectiveDriftHorizon : planToAge - anchorAge)),
    }).some((_, y) => inflowAt(y) < 0),
    // ADR-0006: the NOMINAL corpus inflow the headline was actually solved with (the real
    // schedule above grown at general CPI). Exposed so no consumer rebuilds it.
    nominalContributionSchedule,
    // ADR-0006 Phase 1b: the same inflow for CPI-REAL-frame engines (the Monte Carlo band), with
    // the within-year CPI step the nominal frame imposes already applied. Never rebuild it.
    bandContributionSchedule,
    portfolioVolatility,
    // The canonical per-bucket corpus weights (₹, from fireCorpusInvestments — whole-household,
    // primary-residence excluded) that back blendedReturn + portfolioVolatility. Exposed so the
    // obj-2 acceleration composable computes the risk-notch's current-equity headroom + perturbed
    // volatility off the SAME basis as the headline (gh-48 coherence; do not re-aggregate from a
    // lensed/residence-inclusive set, which silently diverges).
    returnWeights: pots.heldNow,
    householdInflation,
    annualEpfVpfContribution,
    householdMarginalRate,
    epfAfterTaxReturn,
    yearsToRegular,
    corpusOnlyYearsToRegular,
    bridgeCoverage: bridge,
    yearsToLean,
    yearsToFat,
    projection,
    crossovers,
    progressPercent,
    fyTax,
    householdTaxRecommendation,
    // #87 — per-assessee tax returns behind `annualTax` (one derivation, shared with /tax-planning).
    perAssesseeTax,
    estimatedDeductionsForOld,
    totalCorpus,
    totalLiabilitiesValue,
    // Member-scoped corpus / liabilities for the DASHBOARD section-card headlines (gh member-lens
    // fix). The household `totalCorpus`/`totalLiabilitiesValue` above stay whole-household for the
    // FIRE-adequacy math (#22/#23 guardrail — the FIRE number must never lens). These lensed twins
    // exist ONLY so the Investments/Liabilities summary cards show a VALUE that matches their
    // already-lensed instrument/loan COUNT (the bug: household value + lensed count = frozen value
    // under "Viewing as <member>"). On the default (no-lens) view lensedScope spans the whole
    // household, so these are byte-identical to the household totals.
    //
    // #160: under an EXPLICIT member lens, `lensedScope.totalCorpus`/`totalLiabilitiesValue` counted
    // the member's own holdings/loans + 100% of every "Joint"/shared one — while the tile's SUBLINE
    // count (lensedInvestments.length / lensedLiabilities.length) is the same "which rows are
    // visible" set, so value and count agreed on WHICH ROWS but not on HOW MUCH of a shared row is
    // this member's. That is still a scope mismatch: the value read 100% of Joint, the count implied
    // "this member's slice". Route through the SAME attribution `individual-fire.ts` already uses
    // for this member's own FIRE math (own 100% + Joint/shared × householdSplitPercent) so the tile
    // value is the member's ATTRIBUTABLE slice, never a second attribution rule. On the default
    // (no-lens) view `effectiveLensMemberId` is null → falls through to `lensedScope`, byte-identical
    // to today.
    get lensedTotalCorpus() {
      return (
        (effectiveLensMemberId
          ? individualFire().find((r) => r.memberId === effectiveLensMemberId)?.attributableCorpus
          : undefined) ?? lensedScope.totalCorpus
      );
    },
    get lensedTotalLiabilitiesValue() {
      return (
        (effectiveLensMemberId
          ? individualFire().find((r) => r.memberId === effectiveLensMemberId)?.attributableLiabilitiesValue
          : undefined) ?? lensedScope.totalLiabilitiesValue
      );
    },
    npsAnnuityIncome,
    fireWithdrawableCorpus,
    // Whole-household income/tax — the coherent denominator for the cashflow / financial-health
    // charts (#23 HIGH follow-up). The 4 DISPLAY fields (annualIncome/annualTax) lens to the
    // selected member, but cashflow mixes income with HOUSEHOLD expenses/savings/tax — so a lensed
    // income over a household expense base renders a spurious negative surplus ("this member spends
    // more than they earn"). Charts read THESE instead: householdScope.annualIncome.total /
    // .annualTax. On the default lens householdScope === lensedScope, so these EQUAL the lensed
    // annualIncome.total / annualTax and nothing changes.
    householdAnnualIncome: householdScope.annualIncome.total,
    householdAnnualTax: householdScope.annualTax,
    // #81 Phase 2 — standalone individual FIRE per adult + the household−Σ(adults) gap (display-only).
    get individualFireByMember() {
      return individualFire();
    },
    get individualFireExpenseGapAnnual() {
      return individualFireExpenseGap();
    },
    // Canonical household FIRE age (anchor + ceil(years)); null if unreachable. One source for
    // every surface (FireHero, the individual-FIRE card) so the displayed age never diverges.
    householdFireAge,
    expectedFireAge,
    expectedFireAgeBasis,
    expectedYearsToRegular,
    /** The date was moved later because stopping that early takes more than the planned age does. */
    dateHeld: false as boolean,
    waitsForAge: false as boolean,
    soonerPlan: null as DatePlanFields | null,
    /** Set when the date falls after the planned age: the plan whose smaller need it was solved with. */
    latePlan: null as DatePlanFields | null,
    /** The stop age the chart's target lines and markers are priced for. */
    chartStopAge: targetRetirementAge,
  };
}

export type DerivedFinancials = ReturnType<typeof derive>;
