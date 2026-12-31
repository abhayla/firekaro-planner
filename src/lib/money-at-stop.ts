/**
 * The household's own figures, as they stand in the year work stops, for `howLongMoneyLasts`.
 * The total is what today's saving reaches by the stop age; the holdings only say how it is split.
 * Household view, today's rupees. PURE.
 */
import type { Assumptions } from "@/types/assumptions";
import { isAdultRole, type Household, type Investment } from "@/types/household";
import { accessibleAtAge } from "@/lib/accessibility";
import { derive, type DeriveLens } from "@/lib/derive";
import { plannedGoalRise } from "@/lib/derived-records";
import type { MoneyLastsInput, MoneyPot } from "@/lib/money-lasts";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";
import { JOINT_DEDUCTION_OWNER } from "@/lib/tax-deductions";
import { saleTaxGrossUp } from "@/lib/withdrawal-tax";

/** Holdings a fall in the share market hits. */
const SHARE_TYPES = new Set(["Stocks", "MutualFunds", "ESOP", "RSU", "International", "Crypto", "REIT"]);

export interface MoneyAtStopInput {
  snapshot: Household;
  assumptions: Assumptions;
  lens: DeriveLens;
  stopAge: number;
  currentYear: number;
}

export function moneyAtStop(input: MoneyAtStopInput): MoneyLastsInput {
  const { snapshot, assumptions, currentYear } = input;
  const lens: DeriveLens = { ...input.lens, isFamilyView: false, viewingMemberId: null };
  const asOf = lens.asOfDate ? new Date(lens.asOfDate) : new Date();
  const solved = requiredMonthlyContributionFor({
    snapshot,
    assumptions,
    lens,
    targetAge: input.stopAge,
    currentYear,
    solve: false,
  });
  const anchorAge = solved.anchorAgeUsed;
  const stopYear = Math.max(0, Math.round(input.stopAge) - anchorAge);
  const stopAge = anchorAge + stopYear;
  const k = derive(snapshot, assumptions, lens, {
    currentYear,
    targetRetirementAge: stopAge,
    npsExitYears: stopYear,
  });

  const deflator = Math.pow(1 + assumptions.inflation, stopYear);
  const youngestAdult = snapshot.members
    .filter((m) => isAdultRole(m.role))
    .sort((a, b) => (a.dateOfBirth < b.dateOfBirth ? 1 : -1))[0];
  const dobOf = (asset: Investment) =>
    (asset.ownerId === JOINT_DEDUCTION_OWNER
      ? youngestAdult
      : (snapshot.members.find((m) => m.id === asset.ownerId) ?? youngestAdult)
    )?.dateOfBirth;

  const held = k.holdingsAtStop.map((h) => {
    const pf = h.asset.type === "PPF" || h.asset.type === "EPF_VPF";
    // EPF waits for its owner to be 60, like a PPF of unknown age; a dated PPF for its maturity.
    const access =
      pf || h.asset.type === "RealEstate"
        ? accessibleAtAge(
            h.asset.type === "EPF_VPF" ? { ...h.asset, type: "PPF", openingYear: undefined } : h.asset,
            stopAge,
            dobOf(h.asset),
            asOf,
            "private",
            stopYear,
          )
        : null;
    const reachable =
      access && h.asset.type === "RealEstate" && h.asset.value > 0
        ? access.accessibleLumpGross / h.asset.value
        : 1;
    return {
      value: Math.max(0, h.value) / deflator,
      /** Part of that value left after selling: less than all only for a property. */
      reachable,
      opensYear: access ? Math.max(stopYear, access.unlockAge - anchorAge) : stopYear,
      taxAs: h.bucket,
      untaxedWhileLocked: h.untaxedWhileLocked,
      sharesShare: SHARE_TYPES.has(h.asset.type) ? 1 : 0,
    };
  });

  // Money locked or tied up keeps its own value; saving over and above the holdings is open.
  const total = solved.haveAtTargetReal;
  const tiedValue = held.filter((h) => h.opensYear > stopYear).reduce((s, h) => s + h.value, 0);
  const tiedScale = tiedValue > total ? total / tiedValue : 1;
  const tied: MoneyPot[] = held
    .filter((h) => h.opensYear > stopYear)
    .map(({ value, reachable, ...h }) => ({ ...h, valueAtStop: value * reachable * tiedScale }));
  const free = Math.max(0, total - tiedValue * tiedScale);
  const openRows = held.filter((h) => h.opensYear <= stopYear && h.value > 0);
  const openValue = openRows.reduce((s, h) => s + h.value, 0);
  const open: MoneyPot[] =
    openValue > 0
      ? openRows.map(({ value, reachable, ...h }) => {
          const portion = (free * value) / openValue;
          // The cost of selling comes off the property only, not off savings added since.
          return { ...h, valueAtStop: portion - Math.min(value, portion) * (1 - reachable) };
        })
      : [{ opensYear: stopYear, valueAtStop: free, taxAs: "deposits", sharesShare: 0 }];

  // The glide path has moved this part of the shares into deposits by the stop.
  const shifted = k.equityShiftedAtStop;
  const pots = [...open, ...tied].flatMap((p): MoneyPot[] =>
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
  const realReturn = (year: number) => {
    const schedule = k.realReturnSchedule;
    return typeof schedule === "function" ? schedule(year) : schedule;
  };

  const goalGrossUp = saleTaxGrossUp(k.taxProfile.mixes[k.taxProfile.mixes.length - 1]!);
  const goals = k.familyLayer.allPlannedGoals.map((g) => {
    const due = Math.max(0, g.targetYear - currentYear);
    const rise = (1 + plannedGoalRise(g, assumptions)) / (1 + assumptions.inflation);
    // One paid before work stops has also lost what that money would have earned until then.
    let lostGrowth = 1;
    for (let year = due; year < stopYear; year++) lostGrowth *= 1 + realReturn(year);
    const price = Math.max(0, g.todayAmount ?? 0) * Math.pow(rise, due) * goalGrossUp;
    return { year: due, amount: price * lostGrowth };
  });

  const atStop = k.regularTargetComponentsRealAt(stopYear);
  const percent = k.healthcareReservationPercent;
  const { mixes: _mixes, ...taxProfile } = k.taxProfile;

  return {
    anchorAge,
    stopYear,
    endYear: k.planToAge - anchorAge,
    pots,
    spendAt: (year) => spendingNow * basketAt(year) + k.extraHealthPremiumAt(year, stopYear),
    goals,
    heldBack: Math.max(0, atStop.healthcareReservation - atStop.healthPremium),
    heldBackMaxShare: percent / (1 + percent),
    taxProfile,
    realReturn,
  };
}
