/**
 * F4: what the money held today would pay each month after tax if work stopped now.
 *
 * Only money that can be drawn today is counted: no property, no NPS, no ESOP without an entered
 * vested value, and no PPF or EPF while its owner is under 60.
 * Loans, planned goals and six months of spending are set aside first. The card's monthly figure is
 * the most that `howLongItLasts` carries to the plan-to age; `monthlyAfterTax` is the rate-based
 * figure that decides the status. PURE.
 */
import { REAL_ESTATE_ILLIQUIDITY_HAIRCUT } from "@/lib/accessibility";
import {
  askedProperties,
  hasOpenPropertyQuestion,
  isAskedProperty,
  isSpendable,
  NOT_A_LISTED_PROPERTY,
  propertyNames,
  rentContinues,
  type SellOrKeep,
} from "@/lib/let-property";
import { EPF_FULL_WITHDRAWAL_AGE, EPF_HELD_SHARE } from "@/lib/accessibility";
import { esopCountedValue } from "@/lib/esop-tax";
import type { Assumptions } from "@/types/assumptions";
import type { Household, Investment } from "@/types/household";
import { derive } from "@/lib/derive";
import { ageFromDOB } from "@/lib/age";
import { isAdultRole } from "@/types/household";
import {
  corpusFor,
  saleTaxGrossUp,
  spendSupportedBy,
  taxOnDraw,
  type WithdrawalTaxProfile,
} from "@/lib/withdrawal-tax";
import {
  DECUMULATION_EARLY_SHOCK,
  DECUMULATION_SHOCK_YEARS,
  simulateDrawdown,
} from "@/lib/decumulation";
import { resolveHouseholdBasket } from "@/lib/assumption-math";
import { foreignRise, withPricedForeignGoals } from "@/lib/study-abroad";
import { estimatedFamilyPremium } from "@/lib/health-after-job";
import { isEarningMember } from "@/lib/member-earning";

export interface IncomeTodayClock {
  today: string;
  year: number;
  fy: string;
}

export interface RunwayBasis {
  age: number;
  planToAge: number;
  money: number;
  rate: number;
  /** The rate the medical buffer is sized at; `rate` where left out. */
  healthRate?: number;
  contingency: number;
  healthcarePercent: number;
  profile: WithdrawalTaxProfile;
  /** Share of the money that falls with the share market. */
  sharesShare: number;
  /** Real return in year `y`, against the household's own price rise. */
  realReturn: (year: number) => number;
}

export interface IncomeToday {
  status: "ok" | "no-money" | "all-set-aside" | "past-plan";
  monthlyAfterTax: number;
  /** Age (of the main earner) the money is planned to last to. */
  lastsToAge: number;
  /** Money drawn on, after the amounts set aside. */
  moneyUsed: number;
  setAside: { loans: number; goals: number; emergency: number; health: number };
  /** The figure if the planned goals were given up; 0 when there are none. */
  monthlyWithoutGoals: number;
  /** Today's monthly spending, the starting figure for `howLongItLasts`. */
  monthlySpendToday: number;
  /** What `howLongItLasts` runs on: the same money, tax and returns as the figure above. */
  basis: RunwayBasis;
  /** The same basis with the planned goals given up, for when keeping them leaves nothing. */
  basisWithoutGoals: RunwayBasis;
  /** Only the loans paid off, for when no income for life is possible. */
  basisAfterLoans: RunwayBasis;
  /** Whose age `lastsToAge` is in a household of several; null means the person themselves. */
  ageOwner: string | null;
  /** Money that can be drawn today, before anything is set aside. */
  reachable: number;
  /** False when no health premium after the job is in the figures. */
  healthCounted: boolean;
  /** Held but not counted. */
  /** What was assumed for properties the user has not answered. */
  propertyAssumed?: SellOrKeep;
  /** The properties whose sale the figure counts, by name; null when it counts none. */
  soldNames?: string | null;
  leftOut: {
    property: number;
    nps: number;
    lockedPf: number;
    /** The part of `lockedPf` that is EPF, so the label names only what the household has. */
    heldEpf: number;
    /** The quick form's one figure for EPF, PPF, NPS and deposits; it cannot be told apart. */
    lockedMixed: number;
    /** ESOP with no vested value entered. */
    unvestedEsop: number;
  };
}

/** Only used to read the rate, buffers and tax profile off the planner. */
const REFERENCE_MONTHLY_SPEND = 100_000;
const EMERGENCY_MONTHS = 6;

const sum = (rows: Investment[]) => rows.reduce((s, i) => s + Math.max(0, i.value || 0), 0);

export function incomeIfYouStopToday(
  household: Household,
  assumptions: Assumptions,
  clock: IncomeTodayClock,
  /** The plan's own assumption, for a caller that sets this money against the plan's need. */
  planAssumes?: SellOrKeep | null,
): IncomeToday {
  if (planAssumes) return { ...incomeWith(household, assumptions, clock, planAssumes), propertyAssumed: planAssumes };
  if (!hasOpenPropertyQuestion(household)) return incomeWith(household, assumptions, clock, "Sell");
  // Unanswered: the lower of the two monthly figures.
  const sell = incomeWith(household, assumptions, clock, "Sell");
  const keep = incomeWith(household, assumptions, clock, "Keep");
  const lower = keep.monthlyAfterTax < sell.monthlyAfterTax ? "Keep" : "Sell";
  return { ...(lower === "Keep" ? keep : sell), propertyAssumed: lower };
}

/** What selling a property leaves: less the cost of the sale, then gains tax on 70% of it as gain. */
const saleProceeds = (value: number) =>
  value * (1 - REAL_ESTATE_ILLIQUIDITY_HAIRCUT) * (1 - 0.7 * 0.125 * 1.04);

function incomeWith(
  household: Household,
  assumptions: Assumptions,
  clock: IncomeTodayClock,
  assumed: SellOrKeep,
): IncomeToday {
  const lens = {
    isFamilyView: false,
    viewingMemberId: null,
    currentFY: clock.fy,
    asOfDate: clock.today,
  };
  const actual = derive(household, assumptions, lens, { currentYear: clock.year, propertyAssumption: assumed });
  const age = actual.anchorAge;

  // PPF waits for 60. EPF opens on leaving work, a quarter of it held back below 55. A joint or
  // unowned row goes by the youngest adult.
  const ageOf = new Map(
    household.members.map((m) => [m.id, ageFromDOB(m.dateOfBirth, new Date(clock.today))]),
  );
  const youngestAdult = Math.min(
    ...household.members.filter((m) => isAdultRole(m.role)).map((m) => ageOf.get(m.id)!),
  );
  const ownerAge = (i: Investment) => ageOf.get(i.ownerId) ?? youngestAdult;
  const locked = (i: Investment) => i.type === "PPF" && !(ownerAge(i) >= 60);
  const heldShare = (i: Investment) =>
    i.type === "EPF_VPF" && !(ownerAge(i) >= EPF_FULL_WITHDRAWAL_AGE) ? EPF_HELD_SHARE : 0;
  const mixed = (i: Investment) => i.type === "PPF" && i.quickSource === true;
  // Unvested ESOP is lost when the job ends, so only an entered vested figure counts: the vested
  // value itself, or a grant with its vested percent, counted the way the store counts it.
  const vested = (i: Investment) =>
    i.vestedValueINR ??
    (i.totalGrantValue != null && i.vestedPercent != null
      ? esopCountedValue(i)
      : 0);
  const unentered = (i: Investment) =>
    i.type === "ESOP" && i.vestedValueINR == null &&
    (i.totalGrantValue == null || i.vestedPercent == null);
  const drawable = household.investments
    .map((i) => (i.type === "ESOP" ? { ...i, value: vested(i) } : { ...i, value: i.value * (1 - heldShare(i)) }))
    // A property to be sold is money, as a deposit; its rent then stops.
    .map((i) =>
      isAskedProperty(i) && isSpendable(i, assumed)
        ? { ...i, type: "FD" as const, value: saleProceeds(i.value) }
        : i,
    )
    .filter((i) => i.type !== "RealEstate" && i.type !== "NPS" && !locked(i) && i.value > 0);
  const rentAndOther = household.otherIncome
    .filter((o) => o.type !== "Rental" || rentContinues(o, household.investments, assumed))
    .map((o) => (o.type === "Rental" ? { ...o, sourceEntityId: NOT_A_LISTED_PROPERTY } : o));
  const leftOut = {
    property: sum(household.investments.filter((i) => i.type === "RealEstate" && !(isAskedProperty(i) && isSpendable(i, assumed)))),
    nps: sum(household.investments.filter((i) => i.type === "NPS")),
    lockedPf:
      sum(household.investments.filter((i) => locked(i) && !mixed(i))) +
      household.investments.reduce((s, i) => s + i.value * heldShare(i), 0),
    heldEpf: household.investments.reduce((s, i) => s + i.value * heldShare(i), 0),
    lockedMixed: sum(household.investments.filter((i) => locked(i) && mixed(i))),
    unvestedEsop: sum(household.investments.filter(unentered)),
  };

  // The same household with only that money, nothing more going in and work stopping now.
  const stopNow = (investments: Investment[]) =>
    derive(
      {
        ...household,
        investments,
        otherIncome: rentAndOther,
        expenses: { avgMonthly: REFERENCE_MONTHLY_SPEND, recurring: [], plannedFuture: [] },
        liabilities: [],
      },
      assumptions,
      lens,
      {
        currentYear: clock.year,
        targetRetirementAge: age,
        monthlyContributionReal: 0,
        npsExitYears: 0,
      },
    );
  const held = sum(drawable);
  // The quick form's one figure may be mostly deposits, so from 60 it is taxed as a deposit and
  // not as tax-free PPF.
  const k = stopNow(
    drawable.map((i) => ({ ...i, type: mixed(i) ? ("FD" as const) : i.type, monthlyContribution: 0 })),
  );

  // Selling to pay a lump sum is taxed.
  const saleTax = saleTaxGrossUp(k.taxProfile.mixes[k.taxProfile.mixes.length - 1]!);
  const goals =
    withPricedForeignGoals(household, clock.year).expenses.plannedFuture.reduce((s, g) => {
      // A goal abroad, or an education goal, can rise faster than the money held for it earns:
      // hold back the difference.
      const rise = g.foreign
        ? foreignRise(g.foreign)
        : g.kind === "education" || g.inflationBucket === "education"
          ? assumptions.educationInflation
          : null;
      const behind =
        rise == null
          ? 1
          : Math.max(1, (1 + rise) / (1 + assumptions.debtReturn)) **
            Math.max(0, g.targetYear - k.planYear);
      return s + Math.max(0, g.todayAmount || 0) * behind;
    }, 0) * saleTax;
  const setAside = {
    loans:
      household.liabilities.reduce((s, l) => s + Math.max(0, l.outstandingBalance || 0), 0) *
      saleTax,
    goals,
    emergency: (actual.annualExpensesToday / 12) * EMERGENCY_MONTHS,
    // F10: premiums that start now that the employer's cover has ended.
    health: actual.healthPremiumReserveAt(0),
  };
  const spare = held - setAside.loans - setAside.emergency - setAside.health;
  const money = Math.max(0, spare - setAside.goals);

  const contingency =
    ((k.familyLayer.extendedContingency?.amount ?? 0) * 12) / (REFERENCE_MONTHLY_SPEND * 12);
  // Rent is income to live on only when the money covers the loans and goals: until then it has
  // them to pay, as a figure of nothing already says.
  const noRent = { ...k.taxProfile, rentNetAnnual: 0 };
  const rentOnceCovered = (left: number, owed: number) => (left > 0 || owed <= 0 ? k.taxProfile : noRent);
  // Health premiums and emergency money the savings cannot set aside come out of the rent, spread
  // over the years of the plan.
  const unfunded = Math.max(0, setAside.emergency + setAside.health - Math.max(0, held - setAside.loans));
  const shortAYear = unfunded / Math.max(1, k.planToAge - age);
  const lessShort = (p: typeof k.taxProfile) => ({
    ...p,
    rentNetAnnual: Math.max(0, (p.rentNetAnnual ?? 0) - shortAYear),
  });
  const profile = lessShort(rentOnceCovered(spare - setAside.goals, setAside.loans + setAside.goals));
  const monthlyFrom = (amount: number, taxed = profile) =>
    spendSupportedBy(amount, {
      rate: k.effectiveSWR,
      healthRate: k.tableSWR,
      profile: taxed,
      contingency,
      healthcarePercent: k.healthcareReservationPercent,
    }) / 12;
  const monthly = monthlyFrom(money);

  const SHARE_TYPES = new Set(["Stocks", "MutualFunds", "ESOP", "RSU", "International", "Crypto", "REIT"]);
  // The kernel's real return is against general prices; spending here rises with the household's.
  const priceGap =
    (1 + assumptions.inflation) / (1 + resolveHouseholdBasket(assumptions));
  const basis: RunwayBasis = {
    age,
    planToAge: k.planToAge,
    money,
    rate: k.effectiveSWR,
    healthRate: k.tableSWR,
    contingency,
    healthcarePercent: k.healthcareReservationPercent,
    profile,
    sharesShare: held > 0 ? sum(drawable.filter((i) => SHARE_TYPES.has(i.type))) / held : 0,
    realReturn: (year) => {
      const s = k.realDrawdownSchedule;
      return (1 + (typeof s === "function" ? s(year) : s)) * priceGap - 1;
    },
  };

  // The member whose age the plan runs on: the first earner, else the youngest adult.
  const anchor =
    household.members.find((m) => isEarningMember(m, household.businesses)) ??
    household.members.find((m) => isAdultRole(m.role) && ageOf.get(m.id) === youngestAdult);
  const ageOwner =
    household.members.length > 1 && anchor && anchor.name.toLowerCase() !== "you"
      ? anchor.name
      : null;

  return {
    ageOwner,
    soldNames: propertyNames(askedProperties(household.investments).filter((p) => isSpendable(p, assumed))) || null,
    basisAfterLoans: {
      ...basis,
      money: Math.max(0, held - setAside.loans),
      profile: lessShort(rentOnceCovered(held - setAside.loans, setAside.loans)),
    },
    monthlySpendToday: actual.annualExpensesToday / 12,
    basis,
    basisWithoutGoals: { ...basis, money: Math.max(0, spare), profile: lessShort(rentOnceCovered(spare, setAside.loans)) },
    reachable: held,
    healthCounted:
      (household.healthPremiumAfterJob ?? estimatedFamilyPremium(household, clock.year)) > 0,
    status:
      k.planToAge <= age
        ? "past-plan"
        : held <= 0 && monthly < 1
          ? "no-money"
          : monthly < 1
            ? "all-set-aside"
            : "ok",
    monthlyAfterTax: monthly,
    monthlyWithoutGoals:
      goals > 0 ? monthlyFrom(Math.max(0, spare), lessShort(rentOnceCovered(spare, setAside.loans))) : 0,
    lastsToAge: k.planToAge,
    moneyUsed: money,
    setAside,
    leftOut,
  };
}

export interface Runway {
  /** Age the money runs out, or null when it lasts to the plan-to age. */
  steadyUntil: number | null;
  badStartUntil: number | null;
}

/** F2: how long the money lasts if this much is spent each month, in today's rupees. */
export function howLongItLasts(basis: RunwayBasis, monthlySpend: number): Runway {
  const spend = Math.max(0, Number.isFinite(monthlySpend) ? monthlySpend : 0) * 12;
  const { money, profile } = basis;
  const years = Math.max(0, Math.round(basis.planToAge - basis.age));

  // The medical buffer is held back as the card above holds it, and never more than its share.
  const share = basis.healthcarePercent / (1 + basis.healthcarePercent);
  const most = (profile.rentNetAnnual ?? 0) > 0 ? money * share : money;
  const buffer = Math.min(most, basis.healthcarePercent * corpusFor(spend, basis.healthRate ?? basis.rate, { ...profile, rentNetAnnual: 0 }));
  const pot = money - (Number.isFinite(buffer) ? buffer : money * share);

  // The draw pays what rent does not of the spending and family buffer, and its own tax, worked out
  // on the full money. Rent left over after the spending pays that tax before the money does.
  const need = spend * (1 + basis.contingency) - (profile.rentNetAnnual ?? 0);
  let draw = Math.max(0, need);
  for (let i = 0; i < 30; i++) {
    draw = Math.max(0, need + Math.max(0, ...profile.mixes.map((mix) => taxOnDraw(draw, pot, mix, profile))));
  }

  const until = (returnFor: (year: number) => number): number | null => {
    if (!(draw > 0)) return null;
    const { depletionYear } = simulateDrawdown(pot, draw, years, returnFor);
    return depletionYear == null ? null : basis.age + depletionYear;
  };
  const fall = DECUMULATION_EARLY_SHOCK * basis.sharesShare;
  const steadyUntil = until(basis.realReturn);
  const badStartUntil = until((y) =>
    y === 0
      ? Math.min(-fall, basis.realReturn(y))
      : y < DECUMULATION_SHOCK_YEARS
        ? Math.min(0, basis.realReturn(y))
        : basis.realReturn(y),
  );
  return { steadyUntil, badStartUntil };
}


/**
 * The most that can be spent each month with the money still lasting to the plan-to age, in today's
 * rupees: after a bad start, and if markets behave. Solved with `howLongItLasts`, so typing the
 * figure into the spending box gives the promised answer.
 */
export function largestMonthlySpend(basis: RunwayBasis): { badStart: number; steady: number } {
  const solve = (lasts: (monthly: number) => boolean) => {
    let low = 0;
    let high = Math.max(1, basis.money / 12);
    for (let i = 0; i < 40 && lasts(high); i++) high *= 2;
    for (let i = 0; i < 50; i++) {
      const mid = (low + high) / 2;
      if (lasts(mid)) low = mid;
      else high = mid;
    }
    // Down to the step the screens show (₹1.70 L, ₹1.01 Cr): a figure rounded up would not last.
    const step = low >= 10_000_000 ? 100_000 : low >= 100_000 ? 1_000 : 100;
    return Math.floor(low / step) * step;
  };
  const rent = basis.profile.rentNetAnnual ?? 0;
  if (!(basis.money > 0 || rent > 0) || !(basis.planToAge > basis.age)) return { badStart: 0, steady: 0 };
  return {
    badStart: solve((m) => howLongItLasts(basis, m).badStartUntil == null),
    steady: solve((m) => howLongItLasts(basis, m).steadyUntil == null),
  };
}
