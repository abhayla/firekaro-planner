/**
 * NPS withdrawal modeling — PFRDA exit splits (normal + premature).
 *
 * Source: PFRDA (Exits and Withdrawals under the NPS) (Amendment) Regulations,
 * 2025, notified 16 Dec 2025, as summarised in PIB release 2206763 (19 Dec 2025):
 * https://www.pib.gov.in/PressReleasePage.aspx?PRID=2206763
 *
 *   NORMAL exit, non-government (All Citizen + Corporate):
 *   - Corpus ≤ ₹8L: 100% lump sum.
 *   - Corpus > ₹8L: up to 80% lump sum, at least 20% annuity. (₹8–12L also has a
 *     "₹6L + unit redemption" option, not modelled.)
 *   NORMAL exit, government: ≤ ₹8L 100%; above that 60% lump / 40% annuity.
 *   PREMATURE exit (both sectors): ≤ ₹5L 100%; above that 20% lump / 80% annuity.
 *
 * TAX: only up to 60% of the total is exempt on closure — Income-tax Act, 2025,
 * Schedule II, Sl. No. 6 (https://www.incometaxindia.gov.in/w/schedule-ii-10).
 * Any lump sum above 60% is taxable in the year of exit.
 *
 * Before the amendment the rules were 60/40 (normal, full lump ≤ ₹5L) and 20/80
 * (premature, full lump ≤ ₹2.5L).
 */
import { calculateSlabTax, getTaxConfigForFY } from "@/lib/tax";
import { getCurrentFinancialYear } from "@/lib/expense-history";

export type NpsSector = "private" | "government";

export const NPS_FULL_WITHDRAWAL_THRESHOLD = 800_000;
export const NPS_EARLY_EXIT_THRESHOLD = 500_000;
export const NPS_SUPERANNUATION_AGE = 60;
/** Non-government subscribers get the normal exit after this many years, at any age. */
export const NPS_MIN_SUBSCRIPTION_YEARS = 15;
export const NPS_TAX_FREE_LUMPSUM_PERCENT = 0.6;
export const NPS_PRIVATE_LUMPSUM_PERCENT = 0.8;
export const NPS_GOVERNMENT_LUMPSUM_PERCENT = 0.6;
export const NPS_EARLY_LUMPSUM_PERCENT = 0.2;

export interface NpsWithdrawalSplit {
  totalCorpus: number;
  /** Lump sum at exit, BEFORE tax. */
  lumpSum: number;
  /** The part of `lumpSum` above the 60% exemption — taxable in the exit year. */
  taxableLumpSum: number;
  /** Corpus that MUST convert to annuity. */
  annuityCorpus: number;
  /**
   * Estimated annual annuity income (GROSS, at the assumed annuity rate).
   * A2 (#7): this is slab-taxable each year — see `annuityIncomeTaxable`.
   */
  annuityIncomeAnnual: number;
  /**
   * A2 (#7): the annuity income is taxed at the retiree's income-tax slab each
   * year. Consumers MUST NOT present `annuityIncomeAnnual` as net / tax-free income
   * (e.g. offsetting expenses by the gross figure over-credits the pension and
   * under-states the required FIRE corpus — an optimistic error). Apply
   * {@link postTaxAnnuityIncome} with the retiree's marginal rate first. True
   * whenever `annuityIncomeAnnual > 0`.
   */
  annuityIncomeTaxable: boolean;
  /** True when the corpus is within the full-withdrawal threshold. */
  isBelowThreshold: boolean;
}

export interface NpsWithdrawalInput {
  totalCorpus: number;
  /** Annuity rate as decimal (e.g. 0.06 = 6% annual annuity payout). */
  annuityRate?: number;
  /** "normal" = exit at/after 60 (default). "early" = premature exit before 60. */
  exitType?: "normal" | "early";
  /** Subscriber's sector. Absent ⇒ "private" (non-government). */
  sector?: NpsSector;
}

/**
 * Which exit rule applies when work stops (PFRDA 2025 reg 4(1)(a): 15 years of subscription,
 * age 60 or superannuation; government resignation before 60 is reg 3(1)(b)).
 *
 * `yearsToExit` is years from today. The subscriber already holds NPS, so their subscription
 * is at least that long; past years are not recorded, which errs towards "early".
 */
export function npsExitType(
  sector: NpsSector | undefined,
  ageAtExit: number,
  yearsToExit: number,
): "normal" | "early" {
  if (ageAtExit >= NPS_SUPERANNUATION_AGE) return "normal";
  return sector !== "government" && yearsToExit >= NPS_MIN_SUBSCRIPTION_YEARS ? "normal" : "early";
}

/**
 * Compute the lump-sum / annuity split for ONE subscriber (the corpus thresholds
 * are per subscriber, so never pool two people's balances).
 *
 * Annuity uses the assumed annuity rate (default 0.06 — research Ch 03 §3.7
 * cites Indian annuity rates typically 5.5-6.5%).
 */
export function calculateNpsWithdrawal(input: NpsWithdrawalInput): NpsWithdrawalSplit {
  const { totalCorpus } = input;
  const annuityRate = input.annuityRate ?? 0.06;
  const isEarly = input.exitType === "early";
  const threshold = isEarly ? NPS_EARLY_EXIT_THRESHOLD : NPS_FULL_WITHDRAWAL_THRESHOLD;
  const isBelowThreshold = totalCorpus <= threshold;
  const lumpSumPercent = isBelowThreshold
    ? 1
    : isEarly
      ? NPS_EARLY_LUMPSUM_PERCENT
      : input.sector === "government"
        ? NPS_GOVERNMENT_LUMPSUM_PERCENT
        : NPS_PRIVATE_LUMPSUM_PERCENT;

  const lumpSum = Math.round(totalCorpus * lumpSumPercent);
  const annuityCorpus = Math.round(totalCorpus - lumpSum);
  const annuityIncomeAnnual = Math.round(annuityCorpus * annuityRate);
  const taxableLumpSum = Math.max(
    0,
    lumpSum - Math.round(totalCorpus * NPS_TAX_FREE_LUMPSUM_PERCENT),
  );

  return {
    totalCorpus,
    lumpSum,
    taxableLumpSum,
    annuityCorpus,
    annuityIncomeAnnual,
    // Derive the marker so the documented invariant literally holds even at a
    // 0% annuity rate (above-threshold but annuityIncomeAnnual rounds to 0).
    annuityIncomeTaxable: annuityIncomeAnnual > 0,
    isBelowThreshold,
  };
}

/**
 * Split a household's NPS balances owner by owner (thresholds and sector rules
 * are per subscriber) and add the results. `sectorOf` returns the owner's sector.
 */
export function calculateHouseholdNps(
  holdings: readonly { ownerId: string; value: number }[],
  sectorOf: (ownerId: string) => NpsSector | undefined,
  exitTypeOf: (ownerId: string) => "normal" | "early" = () => "normal",
): NpsWithdrawalSplit {
  const byOwner = new Map<string, number>();
  for (const h of holdings) byOwner.set(h.ownerId, (byOwner.get(h.ownerId) ?? 0) + h.value);
  const splits = [...byOwner].map(([ownerId, totalCorpus]) =>
    calculateNpsWithdrawal({
      totalCorpus,
      exitType: exitTypeOf(ownerId),
      sector: sectorOf(ownerId),
    }),
  );
  const sum = (pick: (s: NpsWithdrawalSplit) => number) =>
    splits.reduce((total, s) => total + pick(s), 0);
  return {
    totalCorpus: sum((s) => s.totalCorpus),
    lumpSum: sum((s) => s.lumpSum),
    taxableLumpSum: sum((s) => s.taxableLumpSum),
    annuityCorpus: sum((s) => s.annuityCorpus),
    annuityIncomeAnnual: sum((s) => s.annuityIncomeAnnual),
    annuityIncomeTaxable: splits.some((s) => s.annuityIncomeTaxable),
    isBelowThreshold: splits.every((s) => s.isBelowThreshold),
  };
}

/**
 * Estimated tax on the taxable part of the lump sum. A planning estimate: the
 * larger of (a) the new-regime slab tax on that amount and (b) that
 * amount at the household's marginal rate, plus cess. No rebate or surcharge.
 */
export function npsLumpSumTax(
  taxableLumpSum: number,
  marginalRate: number,
  fy: string = getCurrentFinancialYear(),
): number {
  const amount = Math.max(0, taxableLumpSum);
  const r = Math.min(Math.max(marginalRate, 0), 1);
  const { cessRate, newRegime } = getTaxConfigForFY(fy);
  return Math.round(Math.max(calculateSlabTax(amount, newRegime.slabs), amount * r) * (1 + cessRate));
}

/**
 * Average purchasing power, over `years` of retirement, of a pension that stays the same in
 * rupees: the mean of 1/(1+inflation)^t. Multiply a level pension by this to state it in the
 * money of its first year.
 */
export function levelPensionRealFactor(inflation: number, years: number): number {
  const n = Math.max(1, Math.round(Number.isFinite(years) ? years : 1));
  const i = Number.isFinite(inflation) ? Math.max(0, inflation) : 0;
  let sum = 0;
  for (let t = 0; t < n; t++) sum += Math.pow(1 + i, -t);
  return sum / n;
}

/**
 * Post-tax annual annuity income — the NPS annuity is slab-taxable
 * (see {@link NpsWithdrawalSplit.annuityIncomeTaxable}). Returns the gross
 * annuity net of the retiree's marginal slab rate and cess on it, so consumers that offset
 * retirement expenses with the pension use the honest (smaller) figure rather
 * than the gross amount. `marginalRate` is a decimal (e.g. 0.3) and is clamped
 * into [0, 1] defensively.
 */
export function postTaxAnnuityIncome(
  grossAnnuityIncome: number,
  marginalRate: number,
  fy: string = getCurrentFinancialYear(),
): number {
  const r = Math.min(Math.max(marginalRate, 0) * (1 + getTaxConfigForFY(fy).cessRate), 1);
  return Math.round(grossAnnuityIncome * (1 - r));
}

/**
 * Suggested NPS contribution cap — audit Entry #14 A14.3. When the
 * projected NPS corpus at retirement exceeds the "sweet spot" (where
 * the mandatory annuity becomes a yield-drag relative to alternative
 * instruments), Dashboard surfaces a "consider capping NPS at X" nudge.
 *
 * Sweet spot heuristic per research Ch 03 §3.9:
 *   - Annuity yield (~6%) < typical equity expected return (~10%)
 *   - 20% (government: 40%) of corpus locked at lower yield = opportunity cost
 *   - Cap at the corpus level where lump-sum portion alone funds 5 years
 *     of expenses (industry guidance for retiree liquidity).
 */
export interface NpsCapSuggestion {
  /** True when user should consider redirecting future NPS contributions. */
  suggestCap: boolean;
  /** The corpus level above which the suggestion fires. */
  suggestedCap: number;
  /** Short reason copy for tooltip. */
  reason: string;
}

export function suggestNpsCap(
  projectedNpsCorpus: number,
  annualExpenses: number,
): NpsCapSuggestion {
  // Rule of thumb: cap NPS where the tax-free 60% covers 5 years of
  // expenses. Above that, the mandatory annuity becomes deadweight.
  const suggestedCap = (annualExpenses * 5) / NPS_TAX_FREE_LUMPSUM_PERCENT;
  const suggestCap = projectedNpsCorpus > suggestedCap;
  return {
    suggestCap,
    suggestedCap: Math.round(suggestedCap),
    reason: suggestCap
      ? `Your projected NPS corpus exceeds the point where the mandatory annuity (~6% yield) becomes a drag versus equity (~10%). Consider redirecting new contributions to ELSS / VPF.`
      : "NPS corpus is within the sweet spot — the lump sum and annuity split remains efficient.",
  };
}
