/**
 * EPF / VPF threshold modeling — the ₹2.5L tax-on-excess-interest rule.
 *
 * Phase 2 Stage D per docs/goals/build-firekaro-mvp-v5.md §5.
 * Audit Entry #15 A15.1-3 — replaces v4's missing threshold model.
 *
 * Rules (per CBDT Notification + Budget 2021 onwards):
 *   - EPF + VPF contributions up to ₹2.5L / year are EEE (Exempt at
 *     contribution, accumulation, withdrawal).
 *   - Contributions ABOVE ₹2.5L are still allowed, but the INTEREST
 *     earned on the excess is taxed annually at the contributor's slab.
 *   - For "exempt from employer contribution" cases (govt employees
 *     without employer EPF), the threshold is ₹5L instead of ₹2.5L.
 *
 * This module computes the post-tax after-tax yield breakdown so the
 * /investments surface can warn high-basic earners that their VPF
 * top-up may be earning less effective yield than expected.
 */

import { ownPfAnnual } from "@/lib/salary-cash";
import type { Investment, Member } from "@/types/household";

export const EPF_VPF_TAX_FREE_THRESHOLD = 250_000;
export const EPF_VPF_TAX_FREE_THRESHOLD_NO_EMPLOYER = 500_000;

export interface EpfVpfYearInput {
  /** Annual EPF + VPF contribution from the employee (gross). */
  annualContribution: number;
  /** EPF interest rate as decimal (default 0.0825 = 8.25%). */
  epfRate?: number;
  /** Employee's marginal slab rate as decimal (e.g. 0.30). */
  marginalSlabRate: number;
  /** True when the employer contributes EPF (~all private sector). */
  employerContributes?: boolean;
}

export interface EpfVpfYearResult {
  /** Tax-free portion of the contribution. */
  taxFreeContribution: number;
  /** Excess contribution whose interest is taxed. */
  taxableContribution: number;
  /** Gross interest earned (on tax-free portion). */
  taxFreeInterest: number;
  /** Gross interest earned on the excess (will be taxed). */
  taxableInterest: number;
  /** Tax paid on the excess interest. */
  taxOnExcessInterest: number;
  /** Net (post-tax) interest from the excess. */
  netExcessInterest: number;
  /**
   * Effective yield (decimal) after tax — useful for the VPF
   * "is the extra contribution worth it?" surfacing.
   */
  effectiveYield: number;
}

/**
 * Compute one year's EPF/VPF tax breakdown.
 * Used by the /investments EPF/VPF threshold breakdown card (Stage K).
 *
 * Assumes the interest accrues on the FULL contribution (which is true
 * in EPF — the excess portion is real interest, just taxed). The tax
 * applies only to the interest on the excess.
 */
export function calculateEpfVpfYear(input: EpfVpfYearInput): EpfVpfYearResult {
  const epfRate = input.epfRate ?? 0.0825;
  const employerContributes = input.employerContributes ?? true;
  const threshold = employerContributes
    ? EPF_VPF_TAX_FREE_THRESHOLD
    : EPF_VPF_TAX_FREE_THRESHOLD_NO_EMPLOYER;

  const taxFreeContribution = Math.min(threshold, input.annualContribution);
  const taxableContribution = Math.max(0, input.annualContribution - threshold);

  const taxFreeInterest = taxFreeContribution * epfRate;
  const taxableInterest = taxableContribution * epfRate;
  const taxOnExcessInterest = taxableInterest * input.marginalSlabRate;
  const netExcessInterest = taxableInterest - taxOnExcessInterest;

  // Effective yield = (total post-tax interest) / total contribution
  const effectiveYield =
    input.annualContribution > 0
      ? (taxFreeInterest + netExcessInterest) / input.annualContribution
      : 0;

  return {
    taxFreeContribution: Math.round(taxFreeContribution),
    taxableContribution: Math.round(taxableContribution),
    taxFreeInterest: Math.round(taxFreeInterest),
    taxableInterest: Math.round(taxableInterest),
    taxOnExcessInterest: Math.round(taxOnExcessInterest),
    netExcessInterest: Math.round(netExcessInterest),
    effectiveYield: Math.round(effectiveYield * 10000) / 10000,
  };
}

/**
 * The limit is per person and covers only the employee's own PF and VPF, never the employer's
 * share. Takes the saved rows as typed (before the pension share is taken out) and returns, added
 * up over people, how much of their own money is above the limit.
 *
 * With `ahead`, the contribution grows as the projection grows it while the limit stays fixed, and
 * the answer is restated on today's contribution: see {@link equivalentTaxedShare}.
 */
export function epfExcessOverLimit(
  rows: Investment[],
  members: Member[],
  ahead?: { years: (ownerId: string) => number; growth: number },
): number {
  const pf = rows.filter((r) => r.type === "EPF_VPF");
  const owners = [...new Set(pf.map((r) => r.ownerId))].map((owner) => {
    const theirs = pf.filter((r) => r.ownerId === owner);
    const total = theirs.reduce((s, r) => s + (r.monthlyContribution ?? 0) * 12, 0);
    return {
      own: ownPfAnnual(theirs, members),
      total,
      balance: theirs.reduce((s, r) => s + Math.max(0, r.value ?? 0), 0),
      years: ahead ? Math.max(1, Math.round(ahead.years(owner))) : 1,
    };
  });
  if (!ahead) return owners.reduce((s, o) => s + Math.max(0, o.own - EPF_VPF_TAX_FREE_THRESHOLD), 0);
  return equivalentTaxedShare(owners, ahead.growth) * owners.reduce((s, o) => s + o.total, 0);
}

/**
 * The one taxed share which, applied to the whole pot from today, ends with the same money as the
 * law's two parts: the balance today, the employer's money and own money up to the limit earn
 * untaxed; own money above it earns after tax. Money paid early compounds longest, so a plain
 * average of the contributions above the limit would overstate the tax. Today's balance is taken
 * as untaxed. The share hardly moves with the rate and slab, so typical ones are used.
 */
function equivalentTaxedShare(
  owners: { own: number; total: number; balance: number; years: number }[],
  growth: number,
): number {
  const rate = 0.0825;
  const slab = 0.3;
  const taxedRate = rate * (1 - slab);
  const horizon = Math.max(1, ...owners.map((o) => o.years));
  // Each year's money arrives through the year, so it earns half a year's interest in that year.
  const yearOn = (pot: number, paid: number, r: number) => pot * (1 + r) + paid * (1 + r / 2);
  const potAt = (share: number) => {
    const r = rate * (1 - slab * share);
    return owners.reduce((sum, o) => {
      let pot = o.balance;
      for (let y = 0; y < horizon; y++) pot = yearOn(pot, y < o.years ? o.total * (1 + growth) ** y : 0, r);
      return sum + pot;
    }, 0);
  };
  const lawful = owners.reduce((sum, o) => {
    let free = o.balance;
    let taxed = 0;
    for (let y = 0; y < horizon; y++) {
      const grown = y < o.years ? (1 + growth) ** y : 0;
      const excess = Math.max(0, o.own * grown - EPF_VPF_TAX_FREE_THRESHOLD);
      free = yearOn(free, o.total * grown - excess, rate);
      taxed = yearOn(taxed, excess, taxedRate);
    }
    return sum + free + taxed;
  }, 0);
  if (lawful >= potAt(0) - 1) return 0;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2;
    if (potAt(mid) > lawful) low = mid;
    else high = mid;
  }
  return low;
}

/**
 * After-tax effective yield (decimal) for the EPF bucket in a blended-return
 * weighting (audit A15.3). Below the ₹2.5L threshold there is no interest tax,
 * so this returns the raw `epfRate` exactly (a no-op for small contributors) —
 * callers can therefore invoke it unconditionally. Above the threshold the
 * excess interest is taxed at the marginal slab, dragging the effective yield
 * down (matches {@link calculateEpfVpfYear}.effectiveYield).
 */
export function epfBucketAfterTaxReturn(input: {
  /** Annual EPF + VPF contribution (employee gross). */
  annualContribution: number;
  /** Household top marginal slab rate as decimal (e.g. 0.30). */
  marginalSlabRate: number;
  /** EPF interest rate as decimal (default 0.0825). */
  epfRate?: number;
  /** True when the employer contributes EPF (private sector). */
  employerContributes?: boolean;
  /** What is above the limit, from {@link epfExcessOverLimit}. Absent ⇒ the whole bucket is one person's own money. */
  taxableContribution?: number;
}): number {
  const epfRate = input.epfRate ?? 0.0825;
  const employerContributes = input.employerContributes ?? true;
  const threshold = employerContributes
    ? EPF_VPF_TAX_FREE_THRESHOLD
    : EPF_VPF_TAX_FREE_THRESHOLD_NO_EMPLOYER;
  if (input.taxableContribution != null) {
    if (input.taxableContribution <= 0 || input.annualContribution <= 0) return epfRate;
    const taxedShare = Math.min(1, input.taxableContribution / input.annualContribution);
    return Math.round(epfRate * (1 - input.marginalSlabRate * taxedShare) * 10000) / 10000;
  }
  // Exact no-op below the threshold (avoids 4-dp rounding drift in effectiveYield).
  if (input.annualContribution <= threshold) return epfRate;
  return calculateEpfVpfYear({
    annualContribution: input.annualContribution,
    marginalSlabRate: input.marginalSlabRate,
    epfRate,
    employerContributes,
  }).effectiveYield;
}

/**
 * Project the long-run impact of staying above the threshold versus
 * capping at ₹2.5L. Used by the Dashboard nudge engine (Stage Q) when
 * a user's VPF top-up consistently exceeds the threshold but their
 * marginal slab makes the post-tax yield comparable to or worse than
 * equity alternatives.
 *
 * Returns the years until the after-tax yield gap (vs equity) sums to
 * ₹1L of foregone returns. A short payback period (<3 years) is the
 * trigger for the "cap your VPF" nudge.
 */
export function epfVpfOpportunityCostYears(
  excessAnnualContribution: number,
  marginalSlabRate: number,
  epfRate: number = 0.0825,
  alternativeEquityReturn: number = 0.12,
): number {
  if (excessAnnualContribution <= 0) return Infinity;
  const epfAfterTax = epfRate * (1 - marginalSlabRate);
  const gap = alternativeEquityReturn - epfAfterTax;
  if (gap <= 0) return Infinity;
  // Annual foregone return on the excess.
  const annualGap = excessAnnualContribution * gap;
  if (annualGap <= 0) return Infinity;
  return Math.round(100_000 / annualGap);
}
