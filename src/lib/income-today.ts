/**
 * F4: what the money held today would pay each month after tax if work stopped now.
 *
 * Only money that can be drawn today is counted: no property, no NPS, and no PPF or EPF while its
 * owner is under 60.
 * Loans, planned goals and six months of spending are set aside first. What is left goes through the
 * same method as the public withdrawal page. PURE.
 */
import type { Assumptions } from "@/types/assumptions";
import type { Household, Investment } from "@/types/household";
import { derive } from "@/lib/derive";
import { ageFromDOB } from "@/lib/age";
import { isAdultRole } from "@/types/household";
import { saleTaxGrossUp, spendSupportedBy } from "@/lib/withdrawal-tax";

export interface IncomeTodayClock {
  today: string;
  year: number;
  fy: string;
}

export interface IncomeToday {
  status: "ok" | "no-money" | "all-set-aside" | "past-plan";
  monthlyAfterTax: number;
  /** Age (of the main earner) the money is planned to last to. */
  lastsToAge: number;
  /** Money drawn on, after the amounts set aside. */
  moneyUsed: number;
  setAside: { loans: number; goals: number; emergency: number };
  /** The figure if the planned goals were given up; 0 when there are none. */
  monthlyWithoutGoals: number;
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
  const drawable = household.investments.filter(
    (i) => i.type !== "RealEstate" && i.type !== "NPS" && !locked(i) && i.value > 0,
  );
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
    household.expenses.plannedFuture.reduce((s, g) => s + Math.max(0, g.todayAmount || 0), 0) *
    saleTaxGrossUp(k.taxProfile.mixes[k.taxProfile.mixes.length - 1]!);
  const setAside = {
    loans: household.liabilities.reduce((s, l) => s + Math.max(0, l.outstandingBalance || 0), 0),
    goals,
    emergency: (actual.annualExpensesToday / 12) * EMERGENCY_MONTHS,
  };
  const spare = held - setAside.loans - setAside.emergency;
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

  return {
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
