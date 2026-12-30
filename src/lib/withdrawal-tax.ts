/**
 * Tax on living off a corpus (ADR-0009). The corpus must be large enough that the yearly draw,
 * after the tax it causes, still pays the household's spending:
 *
 *   draw = spending − pension + tax(draw)      corpus = draw ÷ withdrawal rate
 *
 * New regime, per owner, in today's rupees: the limits are assumed to rise with prices. PURE.
 */
import { calculateSlabTax, computeTax, getTaxConfigForFY } from "@/lib/tax";
import { CESS_RATE, LTCG_NONEQUITY_RATE, VDA_FLAT_RATE } from "@/lib/liquidation-tax";
import { LTCG_LISTED_EXEMPTION, LTCG_LISTED_RATE } from "@/lib/esop-tax";
import { liquidationTaxTreatment } from "@/lib/investment-traits";
import type { Investment } from "@/types/household";

/** Share of a sale that is taxable gain over a whole retirement (higher than a one-off sale). */
export const WITHDRAWAL_GAIN_FRACTION = 0.8;
/** Surcharge on capital gains never exceeds this. */
const GAINS_SURCHARGE_CAP = 0.15;
/** Taxed deposit interest is at most this many times the yearly draw (see `drawFor`). */
const MAX_INTEREST_PER_DRAW = 2.4;
const MAX_STEPS = 400;
const JUMP = 0.005;
const MAX_JUMPS = 2000;

/** How the money is held, as shares that add up to 1. */
export interface WithdrawalMix {
  /** Shares and equity funds: 12.5% on the gain over ₹1.25L. */
  equity: number;
  /** Deposits and debt: all interest earned is taxed at slab rates. */
  deposits: number;
  /** Gold, property, foreign funds: 12.5% on the gain. */
  otherGains: number;
  /** 30% on the gain, no exemption. */
  crypto: number;
  /** PPF. */
  taxFree: number;
}

export const EMPTY_MIX: WithdrawalMix = { equity: 0, deposits: 0, otherGains: 0, crypto: 0, taxFree: 0 };

export interface WithdrawalTaxProfile {
  /** One mix, or one for before 60 and one for after; the one needing more money wins. */
  mixes: WithdrawalMix[];
  /** Each taxpayer's share of the money; adds up to 1. */
  ownerShares: number[];
  /** Taxable pension that is netted from spending, today's ₹ a year. */
  pensionAnnual: number;
  /** Rent after the 30% deduction and EPS pension: they only fill slabs. */
  otherTaxableAnnual: number;
  depositReturn: number;
  fy: string;
}

const clean = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0);

export function mixFromValues(values: Partial<WithdrawalMix>): WithdrawalMix {
  const keys = Object.keys(EMPTY_MIX) as (keyof WithdrawalMix)[];
  const total = keys.reduce((s, k) => s + clean(values[k] ?? 0), 0);
  if (total <= 0) return { ...EMPTY_MIX, equity: 0.5, deposits: 0.5 };
  const mix = { ...EMPTY_MIX };
  for (const k of keys) mix[k] = clean(values[k] ?? 0) / total;
  return mix;
}

interface OwnerIncome {
  slab: number;
  equityGain: number;
  otherGain: number;
  cryptoGain: number;
}

function ownerTax(i: OwnerIncome, fy: string): number {
  const config = getTaxConfigForFY(fy);
  const regime = config.newRegime;
  const total = i.slab + i.equityGain + i.otherGain + i.cryptoGain;
  // Past the rebate limit (gains counted) the slab rebate is gone.
  const hasGain = total > i.slab;
  const onSlabIncome = computeTax({ grossIncome: i.slab, regime: "NEW", fy, isSalaried: false }).totalTax;
  let slabTax = onSlabIncome;
  if (hasGain && total > regime.rebateLimit) {
    // Marginal relief: just past the limit the tax is at most the income above it, plus cess.
    const relieved = Math.min(calculateSlabTax(i.slab, regime.slabs), total - regime.rebateLimit);
    slabTax = Math.max(onSlabIncome, relieved * (1 + CESS_RATE));
  }

  let spareExemption = Math.max(0, regime.slabs[0].max - i.slab);
  const offset = (gain: number): number => {
    const used = Math.min(gain, spareExemption);
    spareExemption -= used;
    return gain - used;
  };
  const equity = offset(Math.max(0, i.equityGain - LTCG_LISTED_EXEMPTION)) * LTCG_LISTED_RATE;
  const other = offset(i.otherGain) * LTCG_NONEQUITY_RATE;
  const surchargeRate = Math.min(
    GAINS_SURCHARGE_CAP,
    config.surchargeSlabs.reduce((r, s) => (total > s.min ? s.rate : r), 0),
  );
  const gainsTax = (equity + other + i.cryptoGain * VDA_FLAT_RATE) * (1 + surchargeRate) * (1 + CESS_RATE);
  return slabTax + gainsTax;
}

/** Extra tax the household pays in a year because of drawing `draw` from `corpus` held as `mix`. */
export function taxOnDraw(
  draw: number,
  corpus: number,
  mix: WithdrawalMix,
  profile: WithdrawalTaxProfile,
): number {
  const shares = profile.ownerShares.length > 0 ? profile.ownerShares : [1];
  // Pension, rent and EPS go on the return of the owner with the most money.
  const largest = shares.indexOf(Math.max(...shares));
  let tax = 0;
  shares.forEach((share, index) => {
    const other = index === largest ? clean(profile.otherTaxableAnnual) : 0;
    const pension = index === largest ? clean(profile.pensionAnnual) : 0;
    const sale = clean(draw) * share * WITHDRAWAL_GAIN_FRACTION;
    tax += ownerTax(
      {
        slab: clean(corpus) * share * mix.deposits * clean(profile.depositReturn) + pension + other,
        equityGain: sale * mix.equity,
        otherGain: sale * mix.otherGains,
        cryptoGain: sale * mix.crypto,
      },
      profile.fy,
    );
    // Rent and EPS are not netted from spending, so their own tax is not the draw's.
    if (other > 0) tax -= ownerTax({ slab: other, equityGain: 0, otherGain: 0, cryptoGain: 0 }, profile.fy);
  });
  return Math.max(0, Math.round(tax));
}

export interface Draw {
  /** Yearly amount taken from the corpus, before tax. Infinity when no amount is enough. */
  draw: number;
  tax: number;
}

function solve(need: number, rate: number, mix: WithdrawalMix, profile: WithdrawalTaxProfile): Draw {
  let draw = Math.max(0, need);
  // Tax never falls as the draw rises, so climbing from `need` reaches the smallest covering draw.
  for (let step = 0; step < MAX_STEPS; step++) {
    const tax = taxOnDraw(draw, draw / rate, mix, profile);
    const next = Math.max(0, need + tax);
    if (next - draw < 1) return { draw: next, tax };
    draw = next;
  }
  return searchAbove(draw, need, rate, mix, profile);
}

/**
 * Just past a surcharge threshold, marginal relief takes the whole of each extra rupee of interest,
 * so the climb in `solve` crawls and runs out of steps although an amount exists. Look further up in
 * small jumps for a draw that covers need and tax, then halve back to the smallest one.
 */
function searchAbove(from: number, need: number, rate: number, mix: WithdrawalMix, profile: WithdrawalTaxProfile): Draw {
  const covers = (draw: number) => draw - need - taxOnDraw(draw, draw / rate, mix, profile) >= 0;
  let low = from;
  let high = Math.max(from, 1);
  for (let jump = 0; !covers(high); jump++) {
    if (jump >= MAX_JUMPS) return { draw: Infinity, tax: Infinity };
    low = high;
    high *= 1 + JUMP;
  }
  while (high - low > 1) {
    const mid = (low + high) / 2;
    if (covers(mid)) high = mid;
    else low = mid;
  }
  return { draw: high, tax: taxOnDraw(high, high / rate, mix, profile) };
}

export function drawFor(spending: number, rate: number, profile: WithdrawalTaxProfile): Draw {
  // At a very low rate the tax on the interest of the whole corpus would outgrow the draw, and no
  // corpus would ever be enough. Taxed interest is limited to a multiple of the draw, so there is
  // always a (very large) number. It does not bite at the usual rates and returns.
  const depositReturn = Math.min(clean(profile.depositReturn), MAX_INTEREST_PER_DRAW * rate);
  const limited = { ...profile, depositReturn };
  // Below zero when the pension is larger than the spending: the surplus pays its own tax first.
  const need = clean(spending) - clean(profile.pensionAnnual);
  if (!(rate > 0)) return { draw: Infinity, tax: Infinity };
  return limited.mixes
    .map((mix) => solve(need, rate, mix, limited))
    .reduce((worst, d) => (d.draw > worst.draw ? d : worst), { draw: 0, tax: 0 });
}

export function corpusFor(spending: number, rate: number, profile: WithdrawalTaxProfile): number {
  const { draw } = drawFor(spending, rate, profile);
  return Number.isFinite(draw) ? draw / rate : Infinity;
}

/**
 * The yearly spend that `total` supports: the corpus for the spend and its family buffer, plus the
 * medical buffer, add up to the money. Tax does not rise in a straight line, so it is found by
 * halving. Zero when there is no money or no rate.
 */
export function spendSupportedBy(
  total: number,
  plan: {
    rate: number;
    profile: WithdrawalTaxProfile;
    /** Family buffer as a share of spending. */
    contingency: number;
    /** Medical buffer as a share of the corpus for the spend. */
    healthcarePercent: number;
  },
): number {
  if (!(total > 0) || !(plan.rate > 0)) return 0;
  const corpusAt = (yearly: number) => corpusFor(yearly, plan.rate, plan.profile);
  const needFor = (yearly: number) =>
    corpusAt(yearly * (1 + plan.contingency)) + plan.healthcarePercent * corpusAt(yearly);
  let low = 0;
  let high = total * plan.rate;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (needFor(mid) > total) high = mid;
    else low = mid;
  }
  return low;
}

/** How much to hold for each rupee of a one-off purchase that is paid for by selling. */
export function saleTaxGrossUp(mix: WithdrawalMix): number {
  const taxShare =
    WITHDRAWAL_GAIN_FRACTION *
    (1 + CESS_RATE) *
    (mix.equity * LTCG_LISTED_RATE + mix.otherGains * LTCG_NONEQUITY_RATE + mix.crypto * VDA_FLAT_RATE);
  return 1 / (1 - taxShare);
}

/** One holding as it will stand when work stops. `ownerIds` carry their share of it. */
export interface RetirementHolding {
  bucket: keyof WithdrawalMix;
  value: number;
  /** PPF, EPF and NPS money cannot be counted on before 60. */
  lockedTo60: boolean;
  /** Its growth is not taxed until it unlocks (NPS). */
  untaxedWhileLocked?: boolean;
  owners: { id: string; share: number }[];
}

/** The mixes and owners for a household's holdings at the retirement date. */
export function profileMoney(args: {
  holdings: RetirementHolding[];
  retirementAge: number;
  /** Fraction of equity moved into deposits by the glide path, 0 to 1. */
  equityShiftedToDeposits: number;
}): { mixes: WithdrawalMix[]; ownerShares: number[] } {
  const shift = Math.min(1, Math.max(0, args.equityShiftedToDeposits || 0));
  const valuesOf = (rows: RetirementHolding[]): WithdrawalMix => {
    const values = { ...EMPTY_MIX };
    for (const h of rows) values[h.bucket] += clean(h.value);
    const moved = values.equity * shift;
    values.equity -= moved;
    values.deposits += moved;
    return values;
  };
  const all = valuesOf(args.holdings);
  const after = mixFromValues(all);
  const reachable = valuesOf(args.holdings.filter((h) => !h.lockedTo60));
  const sum = (m: WithdrawalMix) => m.equity + m.deposits + m.otherGains + m.crypto + m.taxFree;
  const mixes = [after];
  if (args.retirementAge < 60 && sum(reachable) > 0) {
    // Before 60 the sales come only from the reachable money, so it decides which gains are taxed.
    // Interest is earned on the deposits that exist, not as if the locked money were a deposit too.
    const sold = mixFromValues(reachable);
    // EPF and NPS money is locked from sale here, but what it earns is still taxed every year.
    // NPS is the exception: it is not taxed while it stays inside NPS.
    const untaxed = valuesOf(args.holdings.filter((h) => h.lockedTo60 && h.untaxedWhileLocked));
    const deposits = (all.deposits - untaxed.deposits) / sum(all);
    const taxFree = Math.max(0, 1 - sold.equity - sold.otherGains - sold.crypto - deposits);
    mixes.unshift({ ...sold, deposits, taxFree });
  }
  const byOwner = new Map<string, number>();
  for (const h of args.holdings) {
    for (const o of h.owners) byOwner.set(o.id, (byOwner.get(o.id) ?? 0) + clean(h.value) * o.share);
  }
  const total = [...byOwner.values()].reduce((a, b) => a + b, 0);
  const ownerShares = total > 0 ? [...byOwner.values()].filter((v) => v > 0).map((v) => v / total) : [1];
  return { mixes, ownerShares };
}

/** Which tax a holding's money meets once the household lives off it. */
export function withdrawalBucket(inv: Investment): keyof WithdrawalMix {
  // EPF is paid out tax-free, but what it earns after the job ends is taxed like a deposit.
  if (inv.type === "EPF_VPF" || inv.type === "NPS") return "deposits";
  switch (liquidationTaxTreatment(inv)) {
    case "equity-ltcg":
      return "equity";
    case "ltcg-no-exemption":
      return "otherGains";
    case "vda-flat":
      return "crypto";
    case "pass-through":
      return "deposits";
    case "tax-free":
      return "taxFree";
  }
}
