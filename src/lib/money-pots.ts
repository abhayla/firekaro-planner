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

export interface MoneyPots {
  /** The one yearly return that grows today's money and saving to what the pots reach by `years`. */
  returnOver: (years: number) => number;
  /** The mix by bucket at `years` from today. */
  mixAt: (years: number) => PortfolioReturnWeights;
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

  return { returnOver, mixAt };
}
