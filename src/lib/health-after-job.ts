/**
 * F10: the family health premium someone starts paying once the employer's cover ends.
 * Pure; every rupee figure is in today's money (deflated at general inflation).
 */
import type { Household } from "@/types/household";
import { toMonthly } from "@/lib/cashflow";

/**
 * Yearly premium per member: New India Floater Mediclaim, zone 1 (Maharashtra and Gujarat), no
 * GST, from the insurer's own chart (UIN NIAHLIP25039V092425, newindia.co.in, read 31 December
 * 2026). Each row is [age, ₹5 lakh cover, ₹10 lakh cover]; straight lines between rows.
 */
const AGE_CURVE: ReadonlyArray<readonly [number, number, number]> = [
  [0, 3026, 3656], [9, 3185, 3849], [25, 5739, 7530], [33, 6307, 7700], [38, 8393, 10273],
  [43, 10174, 12471], [48, 13551, 18263], [53, 19191, 27159], [58, 22695, 29996],
  [63, 29733, 38468], [66, 30476, 39429], [100, 55749, 72127],
];

/** The chart's floater discount, by the number of members on the policy. */
export function memberDiscount(members: number): number {
  return members >= 4 ? 0.15 : members === 3 ? 0.1 : members === 2 ? 0.05 : 0;
}

export type CoverLakh = 5 | 10;
/** Below this yearly spending the estimate prices ₹5 lakh of cover, not ₹10 lakh (our choice). */
export const SMALLER_COVER_BELOW = 500_000;

export function estimateCoverLakh(household: Household): CoverLakh {
  const { expenses } = household;
  const lines = expenses.recurring.reduce(
    (sum, r) => sum + toMonthly({ amount: r.amount, period: r.frequency }) * 12,
    0,
  );
  const yearly = expenses.avgMonthly * 12 + lines;
  // No spending typed says nothing about the family, so the dearer cover is kept.
  return yearly > 0 && yearly < SMALLER_COVER_BELOW ? 5 : 10;
}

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

export function premiumAgeFactor(age: number, lakh: CoverLakh = 10): number {
  const col = lakh === 5 ? 1 : 2;
  const first = AGE_CURVE[0]!;
  if (!(age > first[0])) return first[col];
  for (let i = 1; i < AGE_CURVE.length; i++) {
    const row = AGE_CURVE[i]!;
    if (age <= row[0]) {
      const prev = AGE_CURVE[i - 1]!;
      return Math.round(prev[col] + ((row[col] - prev[col]) * (age - prev[0])) / (row[0] - prev[0]));
    }
  }
  return AGE_CURVE[AGE_CURVE.length - 1]![col];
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
 * A typed line is taken off only when it says it is for this family and holds no unknown word.
 * Anything else (parents, bills, another kind of insurance, an unknown name) stays in: counting a
 * premium twice makes the date late, taking off the wrong money would make it early.
 */
const PREMIUM_WORDS = new Set(
  ("health medical insurance premium premiums policy cover plan mediclaim super top up topup star niva " +
    "bupa hdfc ergo icici lombard care new india tata aig bajaj allianz sbi aditya birla yearly annual " +
    "monthly the and for of").split(" "),
);
/** A line has to say it is for this family: one of these, or a covered member's name. */
const FAMILY_WORDS = new Set("my our self spouse wife husband children kids family floater".split(" "));

const wordsOf = (label: string) => label.toLowerCase().split(/[^a-z]+/).filter(Boolean);

function isPremiumLine(words: string[]): boolean {
  const has = (...any: string[]) => any.some((w) => words.includes(w));
  return has("mediclaim") || (has("health", "medical") && has("insurance", "premium", "premiums", "policy", "cover"));
}

/** Typed spending lines that look like a health premium, split by whether they are surely ours. */
function typedPremiumLines(household: Household) {
  const family = covered(household);
  const names = new Set(family.flatMap((m) => wordsOf(m.name)));
  // With someone at home who is not on this policy, "our" or "family" may include them too.
  const othersPresent = family.length < household.members.length;
  const ours: Household["expenses"]["recurring"] = [];
  const unclear: Household["expenses"]["recurring"] = [];
  for (const r of household.expenses.recurring) {
    const words = wordsOf(r.label);
    const manual = (r.source ?? "manual") === "manual" && r.endYear === undefined && r.kind !== "parents";
    if (!manual || !isPremiumLine(words)) continue;
    const onlyKnown = words.every((w) => PREMIUM_WORDS.has(w) || FAMILY_WORDS.has(w) || names.has(w));
    if (!onlyKnown) continue;
    if (!othersPresent && words.some((w) => FAMILY_WORDS.has(w) || names.has(w))) ours.push(r);
    else unclear.push(r);
  }
  return { ours, unclear };
}

/** Premium lines left in spending because they do not say who they cover. */
export function unclearPremiumLines(household: Household): string[] {
  return typedPremiumLines(household).unclear.map((r) => r.label);
}

/** The same lines by id, and whether naming this family would settle them: not with others at home. */
export function unclearPremiumRows(household: Household) {
  return {
    ids: typedPremiumLines(household).unclear.map((r) => r.id),
    canBeFamily: covered(household).length === household.members.length,
  };
}

/**
 * Health premiums for the covered family that already sit in yearly spending: recorded policies,
 * plus premium lines the user typed as spending. A line with an end year stops, so it is left in.
 */
export function ownHealthPremiums(household: Household, year = new Date().getFullYear()): number {
  // Only people the estimate prices: a grown child's own policy does not reduce the family's.
  const ids = new Set(
    covered(household)
      .filter((m) => !isChild(household, m, year) || year - Number(m.dateOfBirth.slice(0, 4)) < CHILD_COVER_ENDS_AT)
      .map((m) => m.id),
  );
  const policies = household.insurance
    .filter((p) => p.type === "Health" && ids.has(p.insuredPersonId))
    .reduce((sum, p) => sum + Math.max(0, p.annualPremium || 0), 0);
  const typed = typedPremiumLines(household).ours.reduce(
    (sum, r) => sum + Math.max(0, toMonthly({ amount: r.amount, period: r.frequency }) * 12),
    0,
  );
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
  /** Cover the chart is read at; ₹10 lakh when absent. */
  lakh?: CoverLakh;
}

function isChild(household: Household, m: Household["members"][number], year: number): boolean {
  const first = household.members.find((x) => x.role === "ADULT");
  const age = year - Number(m.dateOfBirth.slice(0, 4));
  const relation = m.relation ?? "";
  // "Son" or "Daughter-in-law" can describe the user or their partner, who stay on the policy.
  return (
    m !== first &&
    !IN_LAW.test(relation) &&
    (CHILD.test(relation) || (!relation && m.role !== "ADULT" && age < CHILD_COVER_ENDS_AT))
  );
}

/** The people on the family policy today, with their ages. */
export function insuredPeople(household: Household, year: number): Insured[] {
  const lakh = estimateCoverLakh(household);
  return covered(household)
    .map((m): Insured => {
      const age = year - Number(m.dateOfBirth.slice(0, 4));
      const child = isChild(household, m, year);
      return child ? { name: m.name, age, lakh, until: CHILD_COVER_ENDS_AT } : { name: m.name, age, lakh };
    })
    .filter((p) => Number.isFinite(p.age) && p.age >= 0 && p.age < (p.until ?? Infinity));
}

/** The insurer's chart value for everyone still on the policy `years` from now. */
function chartTotal(people: Insured[], years: number): number {
  const on = people.filter((p) => p.age + years < (p.until ?? Infinity));
  const gross = on.reduce((sum, p) => sum + premiumAgeFactor(p.age + years, p.lakh), 0);
  return gross * (1 - memberDiscount(on.length));
}

/** What the chart alone gives for the family today, per year. */
export function chartFamilyPremium(household: Household, year: number): number {
  return Math.round(chartTotal(insuredPeople(household, year), 0));
}

/** A starting figure for a family that has not typed one: the chart, person by person. */
export function estimatedFamilyPremium(household: Household, year: number): number {
  const { expenses } = household;
  // Nothing to plan for yet: an estimate alone must not create a FIRE number.
  if (!(expenses.avgMonthly > 0) && !expenses.recurring.length) return 0;
  // A family already paying more than the chart starts from what it pays.
  return Math.round(Math.max(chartFamilyPremium(household, year), ownHealthPremiums(household, year)));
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
