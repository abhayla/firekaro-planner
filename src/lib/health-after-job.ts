/**
 * F10: the family health premium someone starts paying once the employer's cover ends.
 * Pure; every rupee figure is in today's money (deflated at general inflation).
 */
import type { Household } from "@/types/household";
import { toMonthly } from "@/lib/cashflow";

/**
 * Yearly premium by age: New India Floater, ₹10 lakh, zone 1, per member (the insurer's own
 * chart, newindia.co.in). Summed person by person: the starting estimate, and how a typed premium ages.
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

/** A "never reached" plan passes an endless wait; no one is insured longer than this. */
const LONGEST_WAIT_YEARS = 120;

/** Whole-year factors per (rise, inflation): the plan asks for these many thousands of times. */
const factorTables = new Map<string, number[]>();

/** The premium's price rise over prices, compounded over `years`. */
export function premiumPriceFactor(rise: number, inflation: number, years: number): number {
  const floor = Math.min(rise, inflation + PREMIUM_RISE_LONG_RUN_EXCESS);
  const rateIn = (y: number) => {
    const eased = (y - PREMIUM_RISE_HOLD_YEARS + 1) / (PREMIUM_RISE_EASED_BY - PREMIUM_RISE_HOLD_YEARS);
    return rise + (floor - rise) * Math.min(1, Math.max(0, eased));
  };
  const span = Math.min(years, LONGEST_WAIT_YEARS);
  // A rate that is not a number must not reach the user: the premium then stays in today's money.
  if (!(span > 0) || !Number.isFinite(rise) || !Number.isFinite(inflation)) return 1;
  const key = `${rise}|${inflation}`;
  let table = factorTables.get(key);
  if (!table) {
    if (factorTables.size >= 64) factorTables.clear();
    factorTables.set(key, (table = [1]));
  }
  const whole = Math.floor(span);
  for (let y = table.length - 1; y < whole; y++) {
    table.push(table[y]! * ((1 + rateIn(y)) / (1 + inflation)));
  }
  const part = span - whole;
  const factor = table[whole]!;
  return part > 0 ? factor * Math.pow((1 + rateIn(whole)) / (1 + inflation), part) : factor;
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

/**
 * A typed line is taken off only when every word in it is one a family premium line would use.
 * Anything else (parents, bills, another kind of insurance, an unknown name) stays in: counting a
 * premium twice makes the date late, taking off the wrong money would make it early.
 */
const PREMIUM_WORDS = new Set(
  ("health medical insurance premium premiums policy cover plan mediclaim family floater my our self " +
    "spouse wife husband children kids yearly annual monthly super top up topup star niva bupa hdfc " +
    "ergo icici lombard care new india tata aig bajaj allianz sbi aditya birla the and for of").split(" "),
);

function isFamilyPremiumLine(label: string, names: Set<string>): boolean {
  const words = label.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const has = (...any: string[]) => any.some((w) => words.includes(w));
  return (
    (has("mediclaim") || (has("health", "medical") && has("insurance", "premium", "premiums", "policy", "cover"))) &&
    words.every((w) => PREMIUM_WORDS.has(w) || names.has(w))
  );
}

/**
 * Health premiums for the covered family that already sit in yearly spending: recorded policies,
 * plus premium lines the user typed as spending. A line with an end year stops, so it is left in.
 */
export function ownHealthPremiums(household: Household): number {
  const family = covered(household);
  const ids = new Set(family.map((m) => m.id));
  const names = new Set(family.flatMap((m) => m.name.toLowerCase().split(/[^a-z]+/).filter(Boolean)));
  const policies = household.insurance
    .filter((p) => p.type === "Health" && ids.has(p.insuredPersonId))
    .reduce((sum, p) => sum + Math.max(0, p.annualPremium || 0), 0);
  // With someone in the home who is not on this policy, a plain "Health insurance" line may be
  // theirs, so no typed line is taken off.
  const othersPresent = family.length < household.members.length;
  const typed = (othersPresent ? [] : household.expenses.recurring)
    .filter(
      (r) =>
        (r.source ?? "manual") === "manual" &&
        r.endYear === undefined &&
        r.kind !== "parents" &&
        isFamilyPremiumLine(r.label, names),
    )
    .reduce((sum, r) => sum + Math.max(0, toMonthly({ amount: r.amount, period: r.frequency }) * 12), 0);
  return policies + typed;
}

/** A child leaves the family policy at this age and buys their own (our assumption). */
export const CHILD_COVER_ENDS_AT = 25;
const CHILD = /\b(child|children|son|daughter)\b/i;
const IN_LAW = /in-law/i;

export interface Insured {
  name: string;
  age: number;
  /** Age from which this person is no longer on the family policy. */
  until?: number;
}

/** The people on the family policy today, with their ages. */
export function insuredPeople(household: Household, year: number): Insured[] {
  const first = household.members.find((m) => m.role === "ADULT");
  return covered(household)
    .map((m): Insured => {
      const age = year - Number(m.dateOfBirth.slice(0, 4));
      const relation = m.relation ?? "";
      // "Son" or "Daughter-in-law" can describe the user or their partner, who stay on the policy.
      const child =
        m !== first &&
        !IN_LAW.test(relation) &&
        (CHILD.test(relation) || (!relation && m.role !== "ADULT" && age < CHILD_COVER_ENDS_AT));
      return child ? { name: m.name, age, until: CHILD_COVER_ENDS_AT } : { name: m.name, age };
    })
    .filter((p) => Number.isFinite(p.age) && p.age >= 0 && p.age < (p.until ?? Infinity));
}

/** The insurer's chart value for everyone still on the policy `years` from now. */
function chartTotal(people: Insured[], years: number): number {
  return people
    .filter((p) => p.age + years < (p.until ?? Infinity))
    .reduce((sum, p) => sum + premiumAgeFactor(p.age + years), 0);
}

/** A starting figure for a family that has not typed one: the chart, person by person. */
export function estimatedFamilyPremium(household: Household, year: number): number {
  const { expenses } = household;
  // Nothing to plan for yet: an estimate alone must not create a FIRE number.
  if (!(expenses.avgMonthly > 0) && !expenses.recurring.length) return 0;
  return Math.round(chartTotal(insuredPeople(household, year), 0));
}

export interface PremiumInput {
  /** Family premium if bought today, per year. */
  premiumToday: number;
  ownPremiums: number;
  insured: Insured[];
  premiumRise: number;
  generalInflation: number;
  /** The household's price rise, which premiums already in spending follow. */
  householdInflation: number;
}

/** Answers already worked out for one input. An input is never changed after it is built. */
const extraCache = new WeakMap<PremiumInput, Map<number, number>>();

/** What the premium costs beyond what spending already holds, `t` years from now. */
export function extraPremiumAt(input: PremiumInput, t: number, heldFrom: number = t): number {
  let seen = extraCache.get(input);
  if (!seen) extraCache.set(input, (seen = new Map()));
  let gross = seen.get(t);
  if (gross === undefined) seen.set(t, (gross = familyPremiumAt(input, t)));
  if (!(gross > 0)) return 0;
  // `heldFrom` is when the premiums already in spending stop growing: after the day work stops,
  // the FIRE number holds them level in today's money, so no more of them can be taken off.
  const years = Math.min(LONGEST_WAIT_YEARS, Math.max(0, heldFrom));
  const ownRise = (1 + input.householdInflation) / (1 + input.generalInflation);
  const own = input.ownPremiums * (Number.isFinite(ownRise) ? Math.pow(ownRise, years) : 1);
  return Math.max(0, gross - own);
}

/** The whole family premium `t` years from now, before taking off what spending holds. */
function familyPremiumAt(input: PremiumInput, t: number): number {
  const { premiumToday, insured } = input;
  const startingTotal = chartTotal(insured, 0);
  if (!(premiumToday > 0) || !(startingTotal > 0)) return 0;
  const years = Math.min(LONGEST_WAIT_YEARS, Math.max(0, t));
  const excess = premiumPriceFactor(input.premiumRise, input.generalInflation, years);
  return premiumToday * excess * (chartTotal(insured, years) / startingTotal);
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
    total += (part * extraPremiumAt(input, stopIn + k, stopIn)) / Math.pow(1 + rate, k);
  }
  return total;
}
