/**
 * F8: what renting or buying a home does to the FIRE number and date. Pure, no verdict.
 * The planner is run without the current rent; each choice's housing costs are then laid on
 * top of its savings and its target, so both sides are treated the same way.
 */
import { isAnswerAge } from "@/lib/latest-stop-age";
import type { Household, Investment } from "@/types/household";
import type { Assumptions } from "@/types/assumptions";
import { derive } from "@/lib/derive";
import { impliedRealRate } from "@/lib/health-after-job";
import { corpusFor, withdrawalBucket, WITHDRAWAL_GAIN_FRACTION } from "@/lib/withdrawal-tax";
import { toMonthly } from "@/lib/cashflow";
import { formatINRCompact } from "@/lib/formatters";

export interface OwnOrRentInput {
  monthlyRent: number;
  /** Yearly rent rise, fraction. */
  rentRise: number;
  /** True when today's spending figures already hold this rent. */
  rentInSpending: boolean;
  price: number;
  downPayment: number;
  loanRate: number;
  loanYears: number;
  stayYears: number;
  buyingCost: number;
  upkeep: number;
  sellingCost: number;
  /** Yearly house price rise, fraction; the plan's property return when absent. */
  priceRise?: number;
}

export const OWN_OR_RENT_DEFAULTS = {
  rentRise: 0.06,
  buyingCost: 0.07,
  upkeep: 0.01,
  sellingCost: 0.02,
  loanRate: 0.085,
  loanYears: 20,
} as const;

export interface HousingOutcome {
  /** Today's rupees. */
  fireNumber: number;
  /** Null when not reached before the plan-to age, or the money runs out on the way. */
  fireAge: number | null;
}

export interface OwnOrRentResult {
  rent: HousingOutcome;
  /** Null when savings that can be spent do not cover the down payment and buying costs. */
  buy: HousingOutcome | null;
  upfront: number;
  /** Tax on selling investments to pay it, inside `upfront`. */
  saleTax: number;
  spendable: number;
  /** Six months of spending, kept back and not counted in `spendable`. */
  reserve: number;
  /** The down payment used: the typed one, or the least a bank allows if that is more. */
  downPayment: number;
  /** True when no rent is paid or tried: "as you are now" is the main screen's age. */
  anchored: boolean;
  /**
   * True when the rent tried is the family's own and this card's age for renting is not the main
   * screen's. Only the gap between the two choices should then be shown, never a second age.
   */
  gapOnly: boolean;
  /** What the planner counts as saved each month today, PF included and no What-If move applied. */
  saving: number;
  /** The FIRE age the main screen shows for the plan as it is, or null. */
  mainAge: number | null;
}

const LTCG_RATE = 0.125 * 1.04;
const LTCG_EXEMPT = 125_000;
const CRYPTO_RATE = 0.3 * 1.04;

const saleable = (i: Investment) =>
  Math.max(0, i.value || 0) * (i.type === "ESOP" && !i.totalGrantValue ? (i.vestedPercent ?? 100) / 100 : 1);

/**
 * Tax on raising `needed` from the holdings that can be sold: deposits go first (what is kept back
 * stays in them), then shares, then gold and the like, crypto last. Four fifths of a sale is gain,
 * as the planner assumes for money drawn later.
 */
export function taxOnRaising(investments: Investment[], needed: number, keptBack: number): number {
  const held = { deposits: 0, equity: 0, otherGains: 0, crypto: 0, taxFree: 0 };
  for (const i of investments) if (!LOCKED.has(i.type)) held[withdrawalBucket(i)] += saleable(i);
  let left = needed - Math.max(0, held.deposits + held.taxFree - keptBack);
  let tax = 0;
  const sell = (worth: number, rate: number, exempt: number) => {
    if (!(left > 0) || !(worth > 0)) return;
    const gainPart = WITHDRAWAL_GAIN_FRACTION;
    // The sale that leaves `left` after its own tax.
    const grossed = left * gainPart > exempt ? (left - exempt * rate) / (1 - gainPart * rate) : left;
    const sold = Math.min(worth, grossed);
    const due = Math.max(0, sold * gainPart - exempt) * rate;
    tax += due;
    left -= sold - due;
  };
  sell(held.equity, LTCG_RATE, LTCG_EXEMPT);
  sell(held.otherGains, LTCG_RATE, 0);
  sell(held.crypto, CRYPTO_RATE, 0);
  return Math.round(tax);
}

const RENT_LINE = /\brent\b/i;
/** Rent that is not for this family's home: it stays in spending whatever is compared. */
const OTHER_RENT = /\b(parents?'?s?|father'?s?|mother'?s?|shop|office|godown|clinic|car|bike|furniture|appliance|locker|received|income)\b/i;

/** A typed spending line that is the rent of the home the family lives in. */
export function isHomeRent(r: { label: string; source?: string; kind?: string }): boolean {
  return (r.source ?? "manual") === "manual" && r.kind !== "parents" && RENT_LINE.test(r.label) && !OTHER_RENT.test(r.label);
}
/** Money that cannot pay a down payment today. */
const LOCKED = new Set<Investment["type"]>(["PPF", "EPF_VPF", "NPS", "RealEstate"]);

/** The household with today's rent taken out of its spending. */
export function withoutRent(household: Household, input: OwnOrRentInput): Household {
  const { expenses } = household;
  const recurring = expenses.recurring.filter((r) => !isHomeRent(r));
  const removed = expenses.recurring
    .filter((r) => !recurring.includes(r))
    .reduce((s, r) => s + toMonthly({ amount: r.amount, period: r.frequency }), 0);
  // A rent line says what is paid today, whatever rent is being tried. Without one, the typed
  // rent is taken to be inside the monthly figure.
  const stillInLump = input.rentInSpending && removed === 0 ? input.monthlyRent : 0;
  return {
    ...household,
    expenses: {
      ...expenses,
      avgMonthly: Math.max(0, expenses.avgMonthly - stillInLump),
      recurring,
    },
  };
}

/** One line on how buying differs from renting; no verdict. */
export function buyVersusRent(rent: HousingOutcome, buy: HousingOutcome, dates = true): string {
  const extra = buy.fireNumber - rent.fireNumber;
  const need =
    Math.abs(extra) < 1e5
      ? "Buying needs about the same"
      : `Buying needs ${formatINRCompact(Math.abs(extra))} ${extra > 0 ? "more" : "less"} than renting`;
  if (!dates) return `${need}.`;
  if (rent.fireAge == null && buy.fireAge == null) return `${need}. Neither reaches FIRE in your plan.`;
  if (buy.fireAge == null) return `${need}, and FIRE is not reached if you buy.`;
  if (rent.fireAge == null) return `${need}, and FIRE is reached only if you buy.`;
  const years = buy.fireAge - rent.fireAge;
  if (years === 0) return `${need}; FIRE age is the same.`;
  const gap = `${Math.abs(years)} ${Math.abs(years) === 1 ? "year" : "years"}`;
  return `${need}; FIRE comes ${gap} ${years > 0 ? "later" : "earlier"}.`;
}

/** The same line for an owner who pays no rent: buying set against today's plan. */
export function buyVersusStaying(now: HousingOutcome, buy: HousingOutcome): string {
  const extra = buy.fireNumber - now.fireNumber;
  const need =
    Math.abs(extra) < 1e5
      ? "Buying another home needs about the same as staying as you are"
      : `Buying another home needs ${formatINRCompact(Math.abs(extra))} ${extra > 0 ? "more" : "less"} than staying as you are`;
  if (buy.fireAge == null) {
    return now.fireAge == null ? `${need}. Neither reaches FIRE in your plan.` : `${need}, and FIRE is not reached if you buy.`;
  }
  if (now.fireAge == null) return `${need}, and FIRE is reached only if you buy.`;
  const years = buy.fireAge - now.fireAge;
  if (years === 0) return `${need}; FIRE age is the same.`;
  const gap = `${Math.abs(years)} ${Math.abs(years) === 1 ? "year" : "years"}`;
  return `${need}; FIRE comes ${gap} ${years > 0 ? "later" : "earlier"}.`;
}

/** The most an Indian bank lends against a home (RBI loan-to-value caps), by price. */
export function minDownPayment(price: number): number {
  if (!(price > 0)) return 0;
  const cap = price <= 3e6 ? 0.9 : price <= 7.5e6 ? 0.8 : 0.75;
  return price * (1 - cap);
}

export function emiFor(loan: number, annualRate: number, years: number): number {
  const n = Math.max(1, Math.round(years * 12));
  const r = annualRate / 12;
  if (!(loan > 0)) return 0;
  return r > 0 ? (loan * r) / (1 - Math.pow(1 + r, -n)) : loan / n;
}

function balanceAfter(loan: number, annualRate: number, years: number, paidYears: number): number {
  if (paidYears >= years) return 0;
  const emi = emiFor(loan, annualRate, years);
  const r = annualRate / 12;
  const k = Math.round(paidYears * 12);
  return r > 0
    ? Math.max(0, loan * Math.pow(1 + r, k) - (emi * (Math.pow(1 + r, k) - 1)) / r)
    : Math.max(0, loan - emi * k);
}

/** Cash from selling after `years`, after selling costs, the loan and tax on the gain. */
export function saleProceeds(input: OwnOrRentInput, years: number, priceRise: number): number {
  const sale = input.price * Math.pow(1 + priceRise, years) * (1 - input.sellingCost);
  const gain = Math.max(0, sale - input.price * (1 + input.buyingCost));
  // Long term after two years: 12.5% with cess, plus surcharge on large gains. Sooner: top slab.
  const surcharge = gain > 1e7 ? 1.15 : gain > 5e6 ? 1.1 : 1;
  const rate = years >= 2 ? 0.125 * 1.04 * surcharge : 0.312 * surcharge;
  const loan = balanceAfter(
    input.price - input.downPayment,
    input.loanRate,
    input.loanYears,
    years,
  );
  return sale - loan - gain * rate;
}

export function ownOrRent(
  household: Household,
  assumptions: Assumptions,
  typed: OwnOrRentInput,
  clock: { today: string; year: number; fy: string },
): OwnOrRentResult {
  const input = { ...typed, downPayment: Math.max(typed.downPayment, minDownPayment(typed.price)) };
  const lens = {
    isFamilyView: false,
    viewingMemberId: null,
    currentFY: clock.fy,
    asOfDate: clock.today,
  };
  const run = (h: Household) => derive(h, assumptions, lens, { currentYear: clock.year });
  const actual = run(household);
  const base = run(withoutRent(household, input));

  const horizon = Math.max(0, base.planToAge - base.anchorAge);
  const rate = impliedRealRate(base.tableSWR, base.planToAge - base.targetRetirementAge);
  const discount = (1 + rate) * (1 + assumptions.inflation);
  // The medical buffer stays sized on today's full spending, rent included.
  const buffer = Math.max(
    0,
    actual.healthcareReservation -
      actual.healthPremiumReserve -
      (base.healthcareReservation - base.healthPremiumReserve),
  );

  const rentIn = (year: number) =>
    Math.max(0, input.monthlyRent) * 12 * Math.pow(1 + input.rentRise, year);
  const priceRise = input.priceRise ?? assumptions.realEstateReturn;
  const loan = Math.max(0, input.price - input.downPayment);
  const emi = emiFor(loan, input.loanRate, input.loanYears) * 12;
  const sold = input.stayYears < horizon ? Math.max(1, Math.round(input.stayYears)) : null;
  const proceeds = sold == null ? 0 : saleProceeds(input, sold, priceRise);
  const buyIn = (year: number) =>
    sold != null && year >= sold
      ? rentIn(year)
      : (year < input.loanYears ? emi : 0) +
        input.price * input.upkeep * Math.pow(1 + priceRise, year);

  // The need of the age work stops: more than the planned age's if sooner, less if later.
  const needAtStop = new Map<number, ReturnType<typeof run>>();
  const earlyStopFactor = (stopAge: number, year: number): number => {
    if (stopAge === base.targetRetirementAge || stopAge <= base.anchorAge) return 1;
    let at = needAtStop.get(stopAge);
    if (!at) {
      at = derive(withoutRent(household, input), assumptions, lens, {
        currentYear: clock.year,
        targetRetirementAge: stopAge,
        npsExitYears: stopAge - base.anchorAge,
      });
      needAtStop.set(stopAge, at);
    }
    const planned = base.regularTargetSchedule(year);
    const factor = planned > 0 ? at.regularTargetSchedule(year) / planned : 1;
    return stopAge < base.targetRetirementAge ? Math.max(1, factor) : factor;
  };

  const solve = (
    costIn: (year: number) => number,
    saleYear: number | null,
    saleCash: number,
    upfront: number,
  ): HousingOutcome => {
    const first = costIn(0);
    // Tax on drawing the housing cost, at the margin above other spending.
    const grossUp =
      first > 0
        ? Math.max(
            1,
            (corpusFor(base.retirementAnnualExpensesToday + first, base.tableSWR, base.taxProfile) -
              corpusFor(base.retirementAnnualExpensesToday, base.tableSWR, base.taxProfile)) /
              (first / base.tableSWR),
          )
        : 1;
    const presentValue = (from: number, to: number, at: number) => {
      let total = 0;
      for (let y = Math.floor(from); y < to; y++) {
        const part = Math.min(y + 1, to) - Math.max(y, from);
        if (part > 0) total += (part * costIn(y)) / Math.pow(discount, Math.max(0, y - at));
      }
      return total;
    };
    /** Nominal money needed at year `t` for the housing still to be paid. */
    const reserve = (t: number) => {
      if (saleYear == null || t >= saleYear) return grossUp * presentValue(t, horizon, t);
      // The sale only pays for the rent that follows it, never for other spending.
      const after = grossUp * presentValue(saleYear, horizon, t);
      const cash = saleCash / Math.pow(discount, saleYear - t);
      return grossUp * presentValue(t, saleYear, t) + Math.max(0, after - cash);
    };
    const target = (t: number) =>
      base.regularTargetSchedule(t) +
      buffer * Math.pow(1 + assumptions.healthcareInflation, t) +
      reserve(t);
    const fireNumber = target(0);

    const contributions = base.nominalContributionSchedule;
    const returns = base.expectedReturnSchedule;
    let corpus = base.fireWithdrawableCorpus - upfront;
    for (let month = 0; month < horizon * 12; month++) {
      const year = Math.floor(month / 12);
      if (saleYear != null && month === saleYear * 12) corpus += saleCash;
      if (corpus < 0) break;
      const stopAge = base.anchorAge + Math.ceil(month / 12);
      if (corpus >= target(month / 12) * earlyStopFactor(stopAge, month / 12))
        return { fireNumber, fireAge: isAnswerAge(stopAge, actual.planToAge, actual.anchorAge, actual.olderAgeShift) ? stopAge : null };
      const annual = typeof returns === "function" ? returns(year) : returns;
      // The planner reads a flat nothing-left-over as never reached (the overspend is not drawn
      // anywhere), so no age is given here either.
      if (typeof contributions === "number" && contributions <= 0) break;
      const saving = typeof contributions === "function" ? contributions(year) : contributions;
      corpus = corpus * Math.pow(1 + annual, 1 / 12) + saving - costIn(year) / 12;
    }
    return { fireNumber, fireAge: null };
  };

  const cashNeeded = input.downPayment + input.price * input.buyingCost;
  const paid = household.expenses.recurring
    .filter(isHomeRent)
    .reduce((s, r) => s + toMonthly({ amount: r.amount, period: r.frequency }), 0);
  const monthlySpending =
    household.expenses.avgMonthly +
    // A rent that spending does not hold still has to be in the reserve.
    (paid > 0 || input.rentInSpending ? 0 : Math.max(0, input.monthlyRent)) +
    household.expenses.recurring.reduce((s, r) => s + toMonthly({ amount: r.amount, period: r.frequency }), 0);
  const reserve = Math.max(0, monthlySpending * 6);
  // Unvested shares cannot be sold; a grant row's value already leaves them out.
  const free = household.investments
    .filter((i) => !LOCKED.has(i.type))
    .reduce((s, i) => s + Math.max(0, i.value || 0) * (i.type === "ESOP" && !i.totalGrantValue ? (i.vestedPercent ?? 100) / 100 : 1), 0);
  const spendable = Math.max(0, free - reserve);
  const saleTax = taxOnRaising(household.investments, cashNeeded, reserve);
  const upfront = cashNeeded + saleTax;

  const rent = solve(rentIn, null, 0, 0);
  const buy = upfront <= spendable ? solve(buyIn, sold, proceeds, upfront) : null;
  const mainAge =
    isAnswerAge(actual.householdFireAge, actual.planToAge, actual.anchorAge, actual.olderAgeShift)
      ? actual.householdFireAge
      : null;
  // With no rent to lay on top, that column IS today's plan: it takes the main screen's age, and
  // buying keeps its distance from it. This card steps month by month, so left alone the two can
  // round to different years.
  const anchored = !(input.monthlyRent > 0) && !input.rentInSpending;
  // The rent the family pays is the plan too, but this card counts rent its own way. Moving its
  // ages onto the main screen's would date buying years before the card itself does.
  const ownRent =
    input.monthlyRent > 0 &&
    Math.abs(input.rentRise - OWN_OR_RENT_DEFAULTS.rentRise) < 1e-9 &&
    (paid > 0 ? Math.abs(input.monthlyRent - paid) < 1 : input.rentInSpending);
  const gapOnly = ownRent && rent.fireAge !== mainAge;
  if (anchored) {
    // Without both ages there is nothing to count from: an age for buying alone would claim that
    // taking on a house reaches a date today's plan does not.
    if (buy?.fireAge != null) {
      buy.fireAge =
        rent.fireAge != null && mainAge != null
          ? Math.max(actual.anchorAge, mainAge + buy.fireAge - rent.fireAge)
          : null;
    }
    rent.fireAge = mainAge;
    if (buy && !isAnswerAge(buy.fireAge, actual.planToAge, actual.anchorAge, actual.olderAgeShift)) buy.fireAge = null;
  }

  return {
    rent,
    buy,
    upfront,
    saleTax,
    spendable,
    reserve,
    downPayment: input.downPayment,
    anchored,
    gapOnly,
    saving: actual.monthlyContribution,
    mainAge,
  };
}
