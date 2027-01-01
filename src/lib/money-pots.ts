/**
 * Where money sits, year by year, and what it earns there (release 22). One rule: what is held stays
 * where it is, a monthly amount typed against a holding goes into it (never more than is saved), and
 * saving beyond those amounts goes half to share funds, half to deposits. PURE.
 */
import { blendPortfolioReturn, type PortfolioReturnWeights } from "@/lib/assumption-math";
import { returnBucketKey } from "@/lib/investment-traits";
import { CESS_RATE } from "@/lib/liquidation-tax";
import type { Assumptions } from "@/types/assumptions";
import type { Investment } from "@/types/household";

/** Deposit interest is taxed at the slab rate every year, so it compounds after tax. */
export function afterInterestTax(assumptions: Assumptions, marginalSlabRate: number): Assumptions {
  const rate = Math.min(1, Math.max(0, marginalSlabRate) * (1 + CESS_RATE));
  return { ...assumptions, debtReturn: assumptions.debtReturn * (1 - rate) };
}

/** Share of the typed monthly amounts that the saving can pay for, 0 to 1. */
export function fundedShare(typedMonthly: number, savedMonthly: number): number {
  return typedMonthly > 0 ? Math.min(1, Math.max(0, savedMonthly) / typedMonthly) : 0;
}

export function emptyWeights(): PortfolioReturnWeights {
  return {
    equity: 0, debt: 0, realEstate: 0, gold: 0, nps: 0, ppf: 0, epf: 0,
    international: 0, reit: 0, crypto: 0, other: 0,
  };
}

/** Longest the pots are followed; nobody saves for longer. */
const LAST_YEAR = 100;

export interface PotsInput {
  /** After interest tax (`afterInterestTax`). */
  saving: Assumptions;
  epfReturn: number;
  /** `share` is how much of the holding belongs here (joint money in a member's view). */
  holdings: { investment: Investment; share: number; yearsLeft: number }[];
  /** ₹ a month saved today, today's money. */
  savedMonthly: number;
  /** Who the saving beyond typed amounts belongs to, and how long each goes on earning. */
  owners: { share: number; yearsLeft: number }[];
}

/** What is where at a future date, in that date's rupees. */
export interface HeldLater {
  /** By holding id: today's money plus what its typed monthly amount adds. */
  byHolding: Map<string, number>;
  /** Saving beyond typed amounts. */
  savedShares: number;
  savedDeposits: number;
}

export interface MoneyPots {
  /** The one yearly return that grows today's money and saving to what the pots reach by `years`. */
  returnOver: (years: number) => number;
  /** The mix by bucket at `years` from today. */
  mixAt: (years: number) => PortfolioReturnWeights;
  /**
   * The return each year, for a plan that saves `savedAt(y)` a month in year `y`: the rate at which
   * one corpus, paid in monthly, ends the year holding exactly what the separate pots hold. So more
   * money in any holding never lowers what the rest earns.
   */
  yearlyReturns: (savedAt: (year: number) => number) => (year: number) => number;
  /** The same pots, holding by holding, after `years`. */
  heldAt: (savedAt: (year: number) => number, years: number) => HeldLater;
}

/** Money saved during a year earns half that year, on average. */
const yearOn = (held: number, saved: number, rate: number) => held * (1 + rate) + saved * (1 + rate / 2);

export function moneyPots(input: PotsInput): MoneyPots {
  const { saving, holdings, savedMonthly, owners, epfReturn } = input;
  const typed = holdings.reduce((s, h) => s + (h.investment.monthlyContribution ?? 0) * h.share, 0);
  const funded = fundedShare(typed, savedMonthly);
  const unassigned = Math.max(0, savedMonthly - typed * funded);
  const priceGrowth = 1 + saving.inflation;
  const buckets = Object.keys(emptyWeights()) as (keyof PortfolioReturnWeights)[];
  const bucketReturn = emptyWeights();
  for (const k of buckets) {
    bucketReturn[k] = blendPortfolioReturn(saving, { ...emptyWeights(), [k]: 1 }, epfReturn);
  }
  /** What goes into each bucket in year `y`, in that year's rupees. */
  const savedIn = (y: number) => {
    const into = emptyWeights();
    const price = 12 * priceGrowth ** y;
    for (const h of holdings) {
      if (y >= h.yearsLeft) continue;
      into[returnBucketKey(h.investment)] += (h.investment.monthlyContribution ?? 0) * h.share * funded * price;
    }
    for (const o of owners) {
      if (y >= o.yearsLeft) continue;
      into.equity += (unassigned * o.share * price) / 2;
      into.debt += (unassigned * o.share * price) / 2;
    }
    return into;
  };
  const held = emptyWeights();
  for (const h of holdings) held[returnBucketKey(h.investment)] += h.investment.value * h.share;
  const total = (w: PortfolioReturnWeights) => buckets.reduce((s, k) => s + w[k], 0);

  const run = (years: number) => {
    const whole = Math.min(LAST_YEAR, Math.max(0, Math.floor(years) || 0));
    const pots = { ...held };
    const saved: number[] = [];
    for (let y = 0; y < whole; y++) {
      const into = savedIn(y);
      saved.push(total(into));
      for (const k of buckets) pots[k] = yearOn(pots[k], into[k], bucketReturn[k]);
    }
    return { whole, pots, saved };
  };

  const mixAt = (years: number): PortfolioReturnWeights => {
    const { whole, pots } = run(years);
    // Half of that year's saving counts, so a rupee already held cannot swing the whole mix.
    const into = savedIn(whole);
    for (const k of buckets) pots[k] += into[k] / 2;
    return pots;
  };

  const returnOver = (years: number): number => {
    const { whole, pots, saved } = run(years);
    const reached = total(pots);
    if (whole < 1 || !(reached > 0)) return blendPortfolioReturn(saving, mixAt(years), epfReturn);
    const start = total(held);
    const grown = (rate: number) => saved.reduce((v, c) => yearOn(v, c, rate), start);
    // The answer lies between the lowest and the highest bucket return.
    let low = Math.min(...buckets.map((k) => bucketReturn[k]));
    let high = Math.max(...buckets.map((k) => bucketReturn[k]));
    for (let i = 0; i < 50; i++) {
      const mid = (low + high) / 2;
      if (grown(mid) < reached) low = mid;
      else high = mid;
    }
    return (low + high) / 2;
  };

  const yearlyReturns = (savedAt: (year: number) => number) => {
    const pots = { ...held };
    const rates: number[] = [];
    const monthly = emptyWeights();
    for (const k of buckets) monthly[k] = Math.pow(1 + bucketReturn[k], 1 / 12) - 1;
    /** One year of monthly paying-in at `m` a month: growth of ₹1 held, and of ₹1 a month. */
    const factors = (m: number): [number, number] => {
      let grown = 1;
      let paid = 0;
      for (let i = 0; i < 12; i++) {
        grown *= 1 + m;
        paid = paid * (1 + m) + 1;
      }
      return [grown, paid];
    };
    const byBucket = buckets.map((k) => factors(monthly[k]));
    const lowest = Math.min(...buckets.map((k) => monthly[k]));
    const highest = Math.max(...buckets.map((k) => monthly[k]));

    const nextYear = (y: number): void => {
      const saved = Math.max(0, savedAt(y) || 0);
      const price = priceGrowth ** y;
      const rows = holdings.filter((h) => y < h.yearsLeft && (h.investment.monthlyContribution ?? 0) > 0);
      const typedNow = rows.reduce((s, h) => s + (h.investment.monthlyContribution ?? 0) * h.share * price, 0);
      const paidShare = fundedShare(typedNow, saved);
      const into = emptyWeights();
      for (const h of rows) {
        into[returnBucketKey(h.investment)] += (h.investment.monthlyContribution ?? 0) * h.share * price * paidShare;
      }
      const rest = Math.max(0, saved - typedNow * paidShare);
      into.equity += rest / 2;
      into.debt += rest / 2;

      const before = total(pots);
      buckets.forEach((k, i) => {
        pots[k] = pots[k] * byBucket[i]![0] + into[k] * byBucket[i]![1];
      });
      const after = total(pots);
      if (!(before > 0 || saved > 0)) {
        rates[y] = (bucketReturn.equity + bucketReturn.debt) / 2;
        return;
      }
      let low = lowest;
      let high = highest;
      for (let i = 0; i < 40; i++) {
        const mid = (low + high) / 2;
        const [grown, paid] = factors(mid);
        if (before * grown + saved * paid < after) low = mid;
        else high = mid;
      }
      rates[y] = Math.pow(1 + (low + high) / 2, 12) - 1;
    };

    return (year: number): number => {
      const y = Math.min(LAST_YEAR, Math.max(0, Math.floor(year) || 0));
      while (rates.length <= y) nextYear(rates.length);
      return rates[y]!;
    };
  };

  const heldAt = (savedAt: (year: number) => number, years: number): HeldLater => {
    const whole = Math.min(LAST_YEAR, Math.max(0, Math.floor(years) || 0));
    const rows = holdings.map((h) => ({ h, value: h.investment.value * h.share }));
    let savedShares = 0;
    let savedDeposits = 0;
    /** A year at `bucket`'s return with `paid` put in through it, a month at a time. */
    const grow = (value: number, paid: number, bucket: keyof PortfolioReturnWeights) => {
      const m = Math.pow(1 + bucketReturn[bucket], 1 / 12) - 1;
      for (let i = 0; i < 12; i++) value = value * (1 + m) + paid / 12;
      return value;
    };
    for (let y = 0; y < whole; y++) {
      const saved = savedAt(y) || 0;
      const price = priceGrowth ** y;
      const typedOf = (h: PotsInput["holdings"][number]) =>
        y < h.yearsLeft ? (h.investment.monthlyContribution ?? 0) * h.share * price : 0;
      const typedNow = rows.reduce((s, r) => s + typedOf(r.h), 0);
      const paidShare = fundedShare(typedNow, saved);
      // A year that spends more than comes in draws on every pot alike.
      const held = savedShares + savedDeposits + rows.reduce((s, r) => s + r.value, 0);
      const kept = saved < 0 && held > 0 ? Math.max(0, 1 + (saved * 12) / held) : 1;
      for (const r of rows) {
        r.value = grow(r.value * kept, typedOf(r.h) * paidShare * 12, returnBucketKey(r.h.investment));
      }
      const rest = Math.max(0, saved - typedNow * paidShare) * 12;
      savedShares = grow(savedShares * kept, rest / 2, "equity");
      savedDeposits = grow(savedDeposits * kept, rest / 2, "debt");
    }
    return { byHolding: new Map(rows.map((r) => [r.h.investment.id, r.value])), savedShares, savedDeposits };
  };

  return { returnOver, mixAt, yearlyReturns, heldAt };
}
