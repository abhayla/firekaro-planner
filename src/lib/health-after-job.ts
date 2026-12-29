/**
 * F10: the family health premium someone starts paying once the employer's cover ends.
 * Pure; every rupee figure is in today's money (deflated at general inflation).
 */
import type { Household } from "@/types/household";

/**
 * Yearly premium by age: New India Floater, ₹10 lakh, zone 1, per member (the insurer's own
 * chart, newindia.co.in). Only the SHAPE is used, to age the premium the user types.
 */
const AGE_CURVE: ReadonlyArray<readonly [number, number]> = [
  [20, 6380], [25, 7530], [30, 7636], [35, 8729], [40, 11153], [45, 14788], [50, 21821],
  [55, 28294], [60, 33385], [65, 39109], [70, 43276], [75, 48084], [80, 52893], [85, 57701],
  [90, 62510], [95, 67318], [100, 72127],
];

/**
 * Default yearly premium rise for the first years, editable by the user. Aon's projected 2027
 * medical trend for India (Business Standard, 5 Nov 2026). It measures employer plan cost per
 * employee, so using it for a family policy is an assumption.
 */
export const DEFAULT_PREMIUM_RISE = 0.101;

/**
 * Our own assumption: the rise holds for `PREMIUM_RISE_HOLD_YEARS`, eases evenly until year
 * `PREMIUM_RISE_EASED_BY`, and from then stays this far above general inflation.
 */
export const PREMIUM_RISE_HOLD_YEARS = 5;
export const PREMIUM_RISE_EASED_BY = 20;
export const PREMIUM_RISE_LONG_RUN_EXCESS = 0.01;

/** The premium's price rise over prices, compounded over `years`. */
export function premiumPriceFactor(rise: number, inflation: number, years: number): number {
  const floor = Math.min(rise, inflation + PREMIUM_RISE_LONG_RUN_EXCESS);
  const rateIn = (y: number) => {
    const eased = (y - PREMIUM_RISE_HOLD_YEARS + 1) / (PREMIUM_RISE_EASED_BY - PREMIUM_RISE_HOLD_YEARS);
    return rise + (floor - rise) * Math.min(1, Math.max(0, eased));
  };
  let factor = 1;
  for (let y = 0; y < years; y++) {
    factor *= Math.pow((1 + rateIn(y)) / (1 + inflation), Math.min(1, years - y));
  }
  return factor;
}

export function premiumAgeFactor(age: number): number {
  const first = AGE_CURVE[0]!;
  if (!(age > first[0])) return first[1];
  for (let i = 1; i < AGE_CURVE.length; i++) {
    const [a1, p1] = AGE_CURVE[i]!;
    if (age <= a1) {
      const [a0, p0] = AGE_CURVE[i - 1]!;
      return p0 + ((p1 - p0) * (age - a0)) / (a1 - a0);
    }
  }
  return AGE_CURVE[AGE_CURVE.length - 1]![1];
}

const SIBLING = /\b(brother|sister|sibling)\b/i;
const PARENT = /\b(parent|father|mother|mom|mum|dad|grand\w*|in-law)\b/i;
/** A parent is this much older than the first adult; a user who calls themselves one is not. */
const PARENT_AGE_GAP = 15;

/** Members whose cover the premium buys: parents and siblings keep their own policies. */
function covered(household: Household) {
  const first = household.members.find((m) => m.role === "ADULT");
  const born = (m: { dateOfBirth: string }) => Number(m.dateOfBirth.slice(0, 4));
  return household.members.filter((m) => {
    if (m === first) return true;
    const relation = m.relation ?? "";
    if (SIBLING.test(relation)) return false;
    return !(PARENT.test(relation) && first && born(first) - born(m) >= PARENT_AGE_GAP);
  });
}

/** Health premiums for the covered family that already sit in yearly spending. */
export function ownHealthPremiums(household: Household): number {
  const ids = new Set(covered(household).map((m) => m.id));
  return household.insurance
    .filter((p) => p.type === "Health" && ids.has(p.insuredPersonId))
    .reduce((sum, p) => sum + Math.max(0, p.annualPremium || 0), 0);
}

export function eldestAdultAge(household: Household, year: number): number {
  const ages = covered(household)
    .filter((m) => m.role === "ADULT")
    .map((m) => year - Number(m.dateOfBirth.slice(0, 4)))
    .filter((a) => a > 0);
  return ages.length ? Math.max(...ages) : 0;
}

export interface PremiumInput {
  /** Family premium if bought today, per year. */
  premiumToday: number;
  ownPremiums: number;
  eldestAge: number;
  premiumRise: number;
  generalInflation: number;
  /** The household's price rise, which premiums already in spending follow. */
  householdInflation: number;
}

/** What the premium costs beyond what spending already holds, `t` years from now. */
export function extraPremiumAt(input: PremiumInput, t: number): number {
  const { premiumToday, ownPremiums, eldestAge } = input;
  if (!(premiumToday > 0) || !(eldestAge > 0)) return 0;
  const years = Math.max(0, t);
  const excess = premiumPriceFactor(input.premiumRise, input.generalInflation, years);
  const ageing = premiumAgeFactor(eldestAge + years) / premiumAgeFactor(eldestAge);
  const own =
    ownPremiums * Math.pow((1 + input.householdInflation) / (1 + input.generalInflation), years);
  return Math.max(0, premiumToday * excess * ageing - own);
}

/**
 * The real return at which `years` yearly payments are worth `1 / swr` times one payment, so a
 * flat premium costs exactly what any other spending of that size costs in the plan.
 */
export function impliedRealRate(swr: number, years: number): number {
  const n = Math.max(1, Math.round(years));
  const target = swr > 0 ? 1 / swr : n;
  if (target >= n) return 0;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 60; i++) {
    const r = (low + high) / 2;
    let value = 0;
    for (let k = 0; k < n; k++) value += Math.pow(1 + r, -k);
    if (value > target) low = r;
    else high = r;
  }
  return low;
}

/**
 * Money needed, if work stops `stopIn` years from now, to pay the extra premium for
 * `payYears` more years.
 */
export function premiumReserve(
  input: PremiumInput,
  stopIn: number,
  payYears: number,
  rate: number,
): number {
  let total = 0;
  const n = Math.max(0, payYears);
  for (let k = 0; k < Math.ceil(n); k++) {
    const part = Math.min(1, n - k);
    total += (part * extraPremiumAt(input, stopIn + k)) / Math.pow(1 + rate, k);
  }
  return total;
}
