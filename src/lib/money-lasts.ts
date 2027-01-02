/**
 * How long a given sum lasts once work stops. It starts from the money actually there at the stop
 * age, never from the FIRE target, so a household short of its target sees its own shortfall.
 * Today's rupees throughout; `year` counts from today (0 = now). PURE.
 */
import { DECUMULATION_EARLY_SHOCK, DECUMULATION_SHOCK_YEARS } from "@/lib/decumulation";
import { taxOnDraw, type WithdrawalMix, type WithdrawalTaxProfile } from "@/lib/withdrawal-tax";

export interface MoneyPot {
  /** First year the money can be spent. */
  opensYear: number;
  /** Value in the year work stops. */
  valueAtStop: number;
  /** Part that a fall in the market hits, 0 to 1. */
  sharesShare: number;
  /** How its gain is taxed when spent; "deposits" also pays tax on its interest every year. */
  taxAs: keyof WithdrawalMix;
  /** No tax on its interest while it cannot be spent: NPS only. EPF interest is taxed here. */
  untaxedWhileLocked?: boolean;
  /** A property, assumed sold in the year it opens. */
  property?: boolean;
}

export interface MoneyLastsInput {
  /** Age today of the person whose age the answer is given in. */
  anchorAge: number;
  stopYear: number;
  /** Year the plan ends (plan-to age less age today); that year itself needs no money. */
  endYear: number;
  pots: MoneyPot[];
  spendAt: (year: number) => number;
  /**
   * One-off goals paid after work stops, already including the tax of selling for them. One dated
   * before the stop year is paid in the stop year.
   */
  goals: { year: number; amount: number; label?: string; todayAmount?: number }[];
  /** Money set aside for a medical shock, never spent on living. */
  heldBack: number;
  /** The most of the money that may be set aside, 0 to 1: the buffer is sized off a larger target. */
  heldBackMaxShare: number;
  /**
   * For a run that starts while still working: the year work stops. The pension and the fall of the
   * bad start begin then. Left out, it is `stopYear`.
   */
  workStopsYear?: number;
  /** Cash added at the end of a year from what is left of income before work stops. */
  savedAt?: (year: number) => number;
  /** A pension is counted from the year work stops. Income that starts later is not counted at all. */
  taxProfile: Omit<WithdrawalTaxProfile, "mixes" | "unsaved">;
  realReturn: (year: number) => number;
}

export interface MoneyLasts {
  status: "ok" | "past-plan" | "no-spending" | "cannot-say";
  /** Age in the first year the money falls short, or null if it lasts to the end of the plan. */
  steadyRunsOutAge: number | null;
  /** The same with a fall in shares as work stops and no growth for the next years. */
  badStartRunsOutAge: number | null;
}

/** A shortfall under this is rounding, not running out. */
const TOLERANCE = 1;
const MAX_TAX_STEPS = 400;

const clean = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0);
/** ₹500 a month. */
export const SMALL_GAP_A_YEAR = 6_000;

const share = (v: number): number => Math.min(1, clean(v));

/** Holdings a fall in the share market hits. */
export const SHARE_TYPES: ReadonlySet<string> = new Set(["Stocks", "MutualFunds", "ESOP", "RSU", "International", "Crypto", "REIT"]);

interface Balance extends MoneyPot {
  /** What may be spent. */
  balance: number;
  /** Set aside: still owned and still taxed on its interest. */
  held: number;
}

/**
 * The tax mix of one year, from what is left. Gains come only from money that can be sold now;
 * interest is earned on every deposit still owned, locked and set aside included.
 */
function mixFor(pots: Balance[], year: number, corpus: number): WithdrawalMix {
  const open = pots.filter((p) => p.opensYear <= year);
  const sellable = open.reduce((s, p) => s + p.balance, 0);
  const sold = (bucket: keyof WithdrawalMix) =>
    sellable > 0 ? open.reduce((s, p) => (p.taxAs === bucket ? s + p.balance : s), 0) / sellable : 0;
  const interest = pots.reduce(
    (s, p) =>
      p.taxAs === "deposits" && !(p.untaxedWhileLocked && p.opensYear > year) ? s + p.balance + p.held : s,
    0,
  );
  return {
    equity: sold("equity"),
    otherGains: sold("otherGains"),
    crypto: sold("crypto"),
    deposits: corpus > 0 ? interest / corpus : 0,
    taxFree: 0,
  };
}

/** The yearly amount to take so that spending and the tax on taking it are both paid. */
function drawWithTax(spending: number, corpus: number, mix: WithdrawalMix, profile: WithdrawalTaxProfile): number {
  const need = spending - clean(profile.pensionAnnual) - clean(profile.rentNetAnnual ?? 0);
  let draw = Math.max(0, need);
  for (let step = 0; step < MAX_TAX_STEPS; step++) {
    const next = Math.max(0, need + taxOnDraw(draw, corpus, mix, profile));
    if (Math.abs(next - draw) < TOLERANCE) return next;
    draw = next;
  }
  return draw;
}

function setAside(pots: Balance[], input: MoneyLastsInput): void {
  const total = pots.reduce((s, p) => s + p.balance, 0);
  const holding = Math.min(clean(input.heldBack), total * share(input.heldBackMaxShare));
  const heldFraction = total > 0 ? holding / total : 0;
  for (const pot of pots) {
    pot.held = pot.balance * heldFraction;
    pot.balance -= pot.held;
  }
}

function runsOutAge(input: MoneyLastsInput, stopYear: number, badStart: boolean): number | null {
  const pots: Balance[] = input.pots.map((p) => ({ ...p, balance: clean(p.valueAtStop), held: 0 }));
  const profile: WithdrawalTaxProfile = { ...input.taxProfile, mixes: [] };
  // While working, the rent is already in what is left of the pay.
  const working: WithdrawalTaxProfile = { ...profile, pensionAnnual: 0, rentNetAnnual: 0 };
  const workStops = Math.max(stopYear, input.workStopsYear ?? stopYear);
  // Cash put by before work stops is held in a deposit.
  const saved: Balance = {
    opensYear: stopYear,
    valueAtStop: 0,
    sharesShare: 0,
    taxAs: "deposits",
    balance: 0,
    held: 0,
  };
  pots.push(saved);

  for (let year = stopYear; year < input.endYear; year++) {
    // The buffer is set aside when work stops, so what is spent while still working cannot lock it.
    if (year === workStops) setAside(pots, input);
    const corpus = pots.reduce((s, p) => s + p.balance + p.held, 0);
    const goals = input.goals.reduce((s, g) => (Math.max(stopYear, g.year) === year ? s + clean(g.amount) : s), 0);
    const spending = clean(input.spendAt(year));
    const mix = mixFor(pots, year, corpus);
    let drawn = drawWithTax(spending, corpus, mix, year < workStops ? working : profile);
    // While still working, what is left of the pay goes first, the tax on interest included.
    let putBy = 0;
    if (year < workStops) {
      const spare = clean(input.savedAt?.(year) ?? 0);
      putBy = Math.max(0, spare - drawn);
      drawn = Math.max(0, drawn - spare);
    }
    const due = drawn + goals;

    // Every open pot pays its share, so the order the pots are listed in cannot matter.
    const open = pots.filter((p) => p.opensYear <= year);
    const sellable = open.reduce((s, p) => s + p.balance, 0);
    // A few hundred rupees a month short while the pay still comes in is rounding, not running out.
    const allowed = year < workStops ? Math.max(TOLERANCE, SMALL_GAP_A_YEAR - goals) : TOLERANCE;
    if (due - sellable > allowed) return input.anchorAge + year;
    const kept = sellable > 0 ? Math.max(0, 1 - due / sellable) : 0;
    for (const pot of open) pot.balance *= kept;

    const planned = input.realReturn(year);
    const steady = Number.isFinite(planned) ? planned : 0;
    const since = year - workStops;
    for (const pot of pots) {
      let r = steady;
      if (badStart && since === 0) r = Math.min(steady, -DECUMULATION_EARLY_SHOCK * share(pot.sharesShare));
      else if (badStart && since > 0 && since < DECUMULATION_SHOCK_YEARS) r = Math.min(steady, 0);
      pot.balance *= 1 + r;
    }
    saved.balance += putBy;
  }
  return null;
}

export function howLongMoneyLasts(input: MoneyLastsInput): MoneyLasts {
  const none = { steadyRunsOutAge: null, badStartRunsOutAge: null };
  const stopYear = Math.max(0, Math.round(input.stopYear));
  if (!(stopYear < input.endYear)) return { status: "past-plan", ...none };

  // A figure that is not a number must not pass as zero: that would make the money look enough.
  if (!Number.isFinite(input.heldBack + input.heldBackMaxShare) || input.goals.some((g) => !Number.isFinite(g.amount + g.year))) {
    return { status: "cannot-say", ...none };
  }
  let spends = false;
  for (let year = stopYear; year < input.endYear; year++) {
    const spending = input.spendAt(year);
    if (!Number.isFinite(spending)) return { status: "cannot-say", ...none };
    spends ||= spending > 0;
  }
  if (!spends) return { status: "no-spending", ...none };

  return {
    status: "ok",
    steadyRunsOutAge: runsOutAge(input, stopYear, false),
    badStartRunsOutAge: runsOutAge(input, stopYear, true),
  };
}
