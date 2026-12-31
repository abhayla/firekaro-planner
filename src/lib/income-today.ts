/**
 * F4: what the money held today would pay each month after tax if work stopped now.
 *
 * Only money that can be drawn today is counted: no property, no NPS, no unvested ESOP, and no PPF
 * or EPF while its owner is under 60.
 * Loans, planned goals and six months of spending are set aside first. What is left goes through the
 * same method as the public withdrawal page. PURE.
 */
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
  /** Money that can be drawn today, before anything is set aside. */
  reachable: number;
  /** False when no health premium after the job is in the figures. */
  healthCounted: boolean;
  /** Held but not counted. */
  leftOut: {
    property: number;
    nps: number;
    lockedPf: number;
    /** The quick form's one figure for EPF, PPF, NPS and deposits; it cannot be told apart. */
    lockedMixed: number;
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
): IncomeToday {
  const lens = {
    isFamilyView: false,
    viewingMemberId: null,
    currentFY: clock.fy,
    asOfDate: clock.today,
  };
  const actual = derive(household, assumptions, lens, { currentYear: clock.year });
  const age = actual.anchorAge;

  // PF unlocks on its owner's age. A joint or unowned row waits for the youngest adult.
  const ageOf = new Map(
    household.members.map((m) => [m.id, ageFromDOB(m.dateOfBirth, new Date(clock.today))]),
  );
  const youngestAdult = Math.min(
    ...household.members.filter((m) => isAdultRole(m.role)).map((m) => ageOf.get(m.id)!),
  );
  const isPf = (i: Investment) => i.type === "PPF" || i.type === "EPF_VPF";
  const locked = (i: Investment) => isPf(i) && !((ageOf.get(i.ownerId) ?? youngestAdult) >= 60);
  const mixed = (i: Investment) => i.type === "PPF" && i.quickSource === true;
  const drawable = household.investments
    // Unvested ESOP is lost when the job ends.
    .map((i) => (i.type === "ESOP" ? { ...i, value: i.vestedValueINR ?? i.value } : i))
    .filter((i) => i.type !== "RealEstate" && i.type !== "NPS" && !locked(i) && i.value > 0);
  const leftOut = {
    property: sum(household.investments.filter((i) => i.type === "RealEstate")),
    nps: sum(household.investments.filter((i) => i.type === "NPS")),
    lockedPf: sum(household.investments.filter((i) => locked(i) && !mixed(i))),
    lockedMixed: sum(household.investments.filter((i) => locked(i) && mixed(i))),
  };

  // The same household with only that money, nothing more going in and work stopping now.
  const stopNow = (investments: Investment[]) =>
    derive(
      {
        ...household,
        investments,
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

  const goals =
    withPricedForeignGoals(household, clock.year).expenses.plannedFuture.reduce((s, g) => {
      // A goal abroad can rise faster than the money held for it earns: hold back the difference.
      const behind = g.foreign
        ? Math.max(1, (1 + foreignRise(g.foreign)) / (1 + assumptions.debtReturn)) **
          Math.max(0, g.targetYear - clock.year)
        : 1;
      return s + Math.max(0, g.todayAmount || 0) * behind;
    }, 0) *
    saleTaxGrossUp(k.taxProfile.mixes[k.taxProfile.mixes.length - 1]!);
  const setAside = {
    loans: household.liabilities.reduce((s, l) => s + Math.max(0, l.outstandingBalance || 0), 0),
    goals,
    emergency: (actual.annualExpensesToday / 12) * EMERGENCY_MONTHS,
    // F10: premiums that start now that the employer's cover has ended.
    health: actual.healthPremiumReserveAt(0),
  };
  const spare = held - setAside.loans - setAside.emergency - setAside.health;
  const money = Math.max(0, spare - setAside.goals);

  const contingency =
    ((k.familyLayer.extendedContingency?.amount ?? 0) * 12) / (REFERENCE_MONTHLY_SPEND * 12);
  const monthlyFrom = (amount: number) =>
    spendSupportedBy(amount, {
      rate: k.effectiveSWR,
      profile: k.taxProfile,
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
    contingency,
    healthcarePercent: k.healthcareReservationPercent,
    profile: k.taxProfile,
    sharesShare: held > 0 ? sum(drawable.filter((i) => SHARE_TYPES.has(i.type))) / held : 0,
    realReturn: (year) => {
      const s = k.realReturnSchedule;
      return (1 + (typeof s === "function" ? s(year) : s)) * priceGap - 1;
    },
  };

  return {
    monthlySpendToday: actual.annualExpensesToday / 12,
    basis,
    basisWithoutGoals: { ...basis, money: Math.max(0, spare) },
    reachable: held,
    healthCounted:
      (household.healthPremiumAfterJob ?? estimatedFamilyPremium(household, clock.year)) > 0,
    status:
      k.planToAge <= age
        ? "past-plan"
        : held <= 0
          ? "no-money"
          : monthly < 1
            ? "all-set-aside"
            : "ok",
    monthlyAfterTax: monthly,
    monthlyWithoutGoals: goals > 0 ? monthlyFrom(Math.max(0, spare)) : 0,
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
  const buffer = Math.min(money * share, basis.healthcarePercent * corpusFor(spend, basis.rate, profile));
  const pot = money - (Number.isFinite(buffer) ? buffer : money * share);

  // The draw pays the spending, the family buffer and its own tax, worked out on the full money.
  const need = spend * (1 + basis.contingency);
  let draw = need;
  for (let i = 0; i < 30; i++) {
    draw = need + Math.max(0, ...profile.mixes.map((mix) => taxOnDraw(draw, pot, mix, profile)));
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

