import { SHARE_TYPES } from "./money-lasts";
/**
 * The household's own figures, as they stand in the year work stops, for `howLongMoneyLasts`.
 * The total is what today's saving reaches by the stop age; the holdings only say how it is split.
 * Household view, today's rupees. PURE.
 */
import type { Assumptions } from "@/types/assumptions";
import { isAdultRole, type Household, type Investment } from "@/types/household";
import { accessibleAtAge } from "@/lib/accessibility";
import { withoutEpsShare } from "@/lib/eps-pension";
import { derive, type DeriveLens } from "@/lib/derive";
import { plannedGoalRise } from "@/lib/derived-records";
import { SMALL_GAP_A_YEAR, type MoneyLastsInput, type MoneyPot } from "@/lib/money-lasts";
import type { DeriveOverrides } from "@/lib/derive-overrides";
import { householdAtStop } from "@/lib/required-contribution";
import { pfFromRows, PROFESSIONAL_TAX_ANNUAL_PER_EARNER } from "@/lib/salary-cash";
import { JOINT_DEDUCTION_OWNER } from "@/lib/tax-deductions";
import { saleTaxGrossUp } from "@/lib/withdrawal-tax";

export interface MoneyAtStopInput {
  snapshot: Household;
  assumptions: Assumptions;
  lens: DeriveLens;
  stopAge: number;
  currentYear: number;
  /** What is being tried in the plan this money is for (a saving amount, a lever). */
  overrides?: DeriveOverrides;
  /** The primary earner's age, when the caller has it: saves a kernel run. */
  anchorAge?: number;
  /** Spending after the stop as a share of today's, for Lean and Fat. */
  spendScale?: number;
}

/**
 * Usually the money as it stands at the stop (`stopYear` is the year work stops). Where income
 * will not cover spending in some year before then, it is the money held now (`stopYear` 0), and
 * the years until work stops are lived through: a shortfall is drawn from it, a surplus added.
 */
export interface MoneyAtStop extends MoneyLastsInput {
  workStopsYear: number;
  /** Goals paid before work stops: already out of the money, so listed and never taken again. */
  paidGoals: { year: number; label: string; todayAmount: number }[];
  /** What today's saving reaches by the stop, today's rupees. */
  haveAtStop: number;
  /** ₹ a year that spending and tax exceed take-home pay today; 0 when something is left over. */
  gapNow: number;
  /** The part of `spendAt` that is health premiums, which cutting back does not reduce. */
  premiumAt: (year: number) => number;
  /** True when a salary counted today ends before the stop year. */
  salaryEndsBeforeStop: boolean;
}

export function moneyAtStop(input: MoneyAtStopInput): MoneyAtStop {
  const { snapshot, assumptions, currentYear } = input;
  const lens: DeriveLens = { ...input.lens, isFamilyView: false, viewingMemberId: null };
  const asOf = lens.asOfDate ? new Date(lens.asOfDate) : new Date();
  const tried: DeriveOverrides = { ...input.overrides, amountOnly: true, currentYear };
  const solved = householdAtStop({
    snapshot,
    assumptions,
    lens,
    stopAge: input.stopAge,
    overrides: tried,
    anchorAge: input.anchorAge,
  });
  const { anchorAge, stopYear, atStop: k } = solved;
  const stopAge = anchorAge + stopYear;

  // The kernel counts PF and the employer's NPS share as income left over, but neither can pay a
  // bill. Professional tax leaves the pay too. Its surplus has already taken off the pension (EPS)
  // share of the PF, so that part is not taken off again.
  const pfAnnual = pfFromRows(withoutEpsShare(snapshot.investments, snapshot.members));
  const salaried = snapshot.members.filter((m) => (m.salary?.annualCTC ?? 0) > 0);
  const neverInHand =
    pfAnnual +
    salaried.reduce((s, m) => s + (m.salary?.employerNpsAnnual ?? 0) + PROFESSIONAL_TAX_ANNUAL_PER_EARNER, 0);
  const cashAt = (year: number) =>
    k.annualSurplusAt(year) - (k.earnerYearsLeft.some((y) => year < y) ? neverInHand : 0);
  // The kernel's one total lets locked money pay an earlier bill, so a gap in any year means the
  // years before the stop have to be lived through here, starting from what is held today.
  let drawsBeforeStop = false;
  for (let year = 0; year < stopYear && !drawsBeforeStop; year++) drawsBeforeStop = cashAt(year) < -SMALL_GAP_A_YEAR;
  const rows = drawsBeforeStop
    ? derive(snapshot, assumptions, lens, { ...tried, targetRetirementAge: anchorAge, npsExitYears: undefined, plannedOnly: true })
        .holdingsAtStop
    : k.holdingsAtStop;
  const fromYear = drawsBeforeStop ? 0 : stopYear;
  const gapAt = (year: number) => Math.max(0, -cashAt(year));
  // Saving more than today while the years before the stop are lived through is put by as well:
  // the surplus path alone would leave a tried amount out of the money.
  const trying = tried.monthlyContributionReal;
  // A smaller amount than today's puts by less, too.
  const extraSaved =
    drawsBeforeStop && trying != null
      ? (trying -
          derive(snapshot, assumptions, lens, { ...tried, monthlyContributionReal: undefined, plannedOnly: true })
            .monthlyContribution) *
        12
      : 0;

  const deflator = Math.pow(1 + assumptions.inflation, fromYear);
  const youngestAdult = snapshot.members
    .filter((m) => isAdultRole(m.role))
    .sort((a, b) => (a.dateOfBirth < b.dateOfBirth ? 1 : -1))[0];
  const dobOf = (asset: Investment) =>
    (asset.ownerId === JOINT_DEDUCTION_OWNER
      ? youngestAdult
      : (snapshot.members.find((m) => m.id === asset.ownerId) ?? youngestAdult)
    )?.dateOfBirth;

  const held = rows.flatMap((h) => {
    const pf = h.asset.type === "PPF" || h.asset.type === "EPF_VPF";
    // EPF opens on stopping work (a quarter a year later below 55); a dated PPF at its maturity.
    const access =
      pf || h.asset.type === "RealEstate"
        ? accessibleAtAge(h.asset, stopAge, dobOf(h.asset), asOf, "private", stopYear)
        : null;
    const reachable =
      access && h.asset.type === "RealEstate" && h.asset.value > 0
        ? access.accessibleLumpGross / h.asset.value
        : 1;
    const row = {
      value: Math.max(0, h.value) / deflator,
      /** Part of that value left after selling: less than all only for a property. */
      reachable,
      // NPS cannot be taken to live on while still working.
      opensYear: access
        ? Math.max(stopYear, access.unlockAge - anchorAge)
        : h.asset.type === "NPS"
          ? stopYear
          : fromYear,
      taxAs: h.bucket,
      property: h.asset.type === "RealEstate",
      untaxedWhileLocked: h.untaxedWhileLocked,
      sharesShare: SHARE_TYPES.has(h.asset.type) ? 1 : 0,
    };
    const later = access?.heldBack;
    if (!later) return [row];
    return [
      { ...row, value: row.value * (1 - later.share) },
      { ...row, value: row.value * later.share, opensYear: Math.max(stopYear, later.unlockAge - anchorAge) },
    ];
  });

  const realReturn = (year: number) => {
    const schedule = k.realDrawdownSchedule;
    return typeof schedule === "function" ? schedule(year) : schedule;
  };

  let split: MoneyPot[];
  if (drawsBeforeStop) {
    split = held.map(({ value, reachable, ...h }) => ({ ...h, valueAtStop: value * reachable }));
  } else {
    // Money locked or tied up keeps its own value; saving over and above the holdings is open.
    const total = solved.haveReal;
    const tiedRows = held.filter((h) => h.opensYear > stopYear);
    const tiedValue = tiedRows.reduce((s, h) => s + h.value, 0);
    const tiedScale = tiedValue > total ? total / tiedValue : 1;
    const tied: MoneyPot[] = tiedRows.map(({ value, reachable, ...h }) => ({
      ...h,
      valueAtStop: value * reachable * tiedScale,
    }));
    const free = Math.max(0, total - tiedValue * tiedScale);
    const openRows = held.filter((h) => h.opensYear <= stopYear && h.value > 0);
    const openValue = openRows.reduce((s, h) => s + h.value, 0);
    // Holdings keep what they will be worth; money over and above them goes where new money is
    // assumed to go, half to share funds and half to deposits (release 22).
    const kept = openValue > 0 ? Math.min(1, free / openValue) : 0;
    const open: MoneyPot[] = openRows.map(({ value, reachable, ...h }) => ({
      ...h,
      // The cost of selling comes off the property only.
      valueAtStop: value * kept * reachable,
    }));
    const added = free - openValue * kept;
    if (added > 0) {
      for (const taxAs of ["equity", "deposits"] as const) {
        open.push({ opensYear: stopYear, valueAtStop: added / 2, taxAs, sharesShare: taxAs === "equity" ? 1 : 0 });
      }
    }
    split = [...open, ...tied];
  }

  // The glide path has moved this part of the shares into deposits by the stop.
  const shifted = k.equityShiftedAtStop;
  const pots = split.flatMap((p): MoneyPot[] =>
    p.taxAs === "equity" && shifted > 0
      ? [
          { ...p, valueAtStop: p.valueAtStop * (1 - shifted) },
          { ...p, valueAtStop: p.valueAtStop * shifted, taxAs: "deposits", sharesShare: 0 },
        ]
      : [p],
  );

  const spendingNow =
    k.retirementAnnualExpensesToday + (k.familyLayer.extendedContingency?.amount ?? 0) * 12;
  const basketAt = (year: number) => Math.pow(1 + k.realTargetDriftRate, year);

  const goalGrossUp = saleTaxGrossUp(k.taxProfile.mixes[k.taxProfile.mixes.length - 1]!);
  // A goal paid before work stops is already out of what will be had then (ADR-0010). Drawing from
  // today's holdings, every goal still has to be paid.
  const goals = k.familyLayer.allPlannedGoals.flatMap((g) => {
    const due = Math.max(0, g.targetYear - k.planYear);
    if (due < fromYear) return [];
    const rise = (1 + plannedGoalRise(g, assumptions)) / (1 + assumptions.inflation);
    const amount = Math.max(0, g.todayAmount ?? 0) * Math.pow(rise, due) * goalGrossUp;
    return [{ year: due, amount, label: g.label, todayAmount: g.todayAmount }];
  });

  const atStop = k.regularTargetComponentsRealAt(stopYear);
  const percent = k.healthcareReservationPercent;
  // The pots here are what is really held at the stop, so no money is assumed beyond them.
  const { mixes: _mixes, unsaved: _unsaved, ...taxProfile } = k.taxProfile;

  return {
    anchorAge,
    stopYear: fromYear,
    workStopsYear: stopYear,
    paidGoals: k.familyLayer.allPlannedGoals
      .map((g) => ({ year: Math.max(0, g.targetYear - k.planYear), label: g.label, todayAmount: g.todayAmount ?? 0 }))
      .filter((g) => g.year < fromYear),
    haveAtStop: solved.haveReal,
    endYear: k.planToAge - anchorAge,
    pots,
    spendAt: (year) =>
      year < stopYear
        ? gapAt(year)
        : spendingNow * (input.spendScale ?? 1) * basketAt(year) + k.extraHealthPremiumAt(year, stopYear),
    premiumAt: (year) => (year < stopYear ? 0 : k.extraHealthPremiumAt(year, stopYear)),
    savedAt: drawsBeforeStop ? (year) => Math.max(0, Math.max(0, cashAt(year)) + (year < stopYear ? extraSaved : 0)) : undefined,
    gapNow: gapAt(0),
    salaryEndsBeforeStop: k.earnerYearsLeft.some((years) => years < stopYear),
    goals,
    heldBack: Math.max(0, atStop.healthcareReservation - atStop.healthPremium),
    // The buffer stays whole. Where the amount needed is smaller than usual (few years left) it is
    // a bigger share of that amount; money short of the amount holds back in proportion.
    heldBackMaxShare: Math.min(
      1,
      Math.max(
        percent / (1 + percent),
        atStop.total > 0 ? Math.max(0, atStop.healthcareReservation - atStop.healthPremium) / atStop.total : 0,
      ),
    ),
    taxProfile,
    realReturn,
  };
}

/**
 * A year's living costs from the stop. Health cover bought after the job is left out: it has its
 * own money set aside, which the withdrawal range does not draw on.
 */
export function yearlyLivingNeed(
  money: Pick<MoneyAtStop, "spendAt" | "premiumAt" | "stopYear"> & Partial<Pick<MoneyAtStop, "taxProfile">>,
): number {
  const rent = money.taxProfile?.rentNetAnnual ?? 0;
  return Math.max(0, money.spendAt(money.stopYear) - money.premiumAt(money.stopYear) - rent);
}
