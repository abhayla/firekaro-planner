/**
 * gratuity.ts — Phase E of the accessible-money layer (#13).
 *
 * Gratuity is a lump the employer pays at job exit (≥5 years' service) — real
 * cash the FIRE plan currently MISSES. This is the OPPOSITE-direction error to
 * the rest of the bridge: modelling it ADDS to the reachable corpus at the FIRE
 * age. So the conservative direction here is to UNDER-state it (never inflate
 * the corpus) — when basic pay is unknown we assume a LOW basic fraction of CTC.
 *
 * Service counts from TODAY to the year work stops. The joining date at the current employer
 * is not recorded, and a whole career with one employer over-states the money (job changers).
 * The statutory amount is capped at ₹20L; anything above it is the employer's choice, so it is
 * not counted. The cap is a fixed rupee figure, so in today's money it shrinks with prices until
 * the stop; a future increase in the law is not assumed.
 *
 * Current formula (Payment of Gratuity Act):
 *   gratuity = 15/26 × last-drawn monthly basic (incl. DA) × completed years
 *     - at most ₹20,00,000 by law, which is also the lifetime tax-free limit, so none is taxed.
 *     - ≥ 5 years' continuous service required.
 * Leave encashment (also a tax-free-capped exit lump) is NOT modelled — the
 * schema has no field for accrued leave; noted as a future enhancement.
 *
 * Pure — no store/DOM access; an explicit `asOf` keeps the member-deriver testable.
 */
import type { Member } from "@/types/household";
import type { AssumptionNote } from "@/lib/accessibility";

export const GRATUITY_NUMERATOR = 15;
export const GRATUITY_DENOMINATOR = 26;
export const GRATUITY_STATUTORY_CAP = 2_000_000; // Payment of Gratuity Act maximum, and the lifetime tax-free limit
export const GRATUITY_MIN_SERVICE_YEARS = 5;
/**
 * Assumed basic+DA as a fraction of CTC when basic is not recorded. 0.35 is a
 * deliberately LOW estimate for the LOCKED persona — urban private-sector CTCs
 * commonly engineer basic down to 30-40% of CTC to minimise PF/gratuity. For a
 * corpus ADDITION the safe direction is to under-state (smaller basic ⇒ smaller
 * gratuity ⇒ no inflated reachable corpus), so we sit at the low end. Disclosed.
 */
export const ASSUMED_BASIC_FRACTION_OF_CTC = 0.35;

export interface GratuityInput {
  /** Last-drawn monthly basic + DA. */
  monthlyBasic: number;
  /** Completed years of continuous service. */
  yearsOfService: number;
  /** The ₹20L ceiling in the same rupees as `monthlyBasic`. Absent ⇒ ₹20L. */
  ceiling?: number;
}

export interface GratuityResult {
  /** Gross gratuity per the formula, at most the statutory ₹20L. */
  gross: number;
  /** In hand. Nothing above the tax-free ₹20L is counted, so no tax comes off. */
  net: number;
  /** Whether the member clears the 5-year eligibility bar. */
  eligible: boolean;
  assumptions: AssumptionNote[];
}

/** Pure gratuity formula. */
export function calculateGratuity(input: GratuityInput): GratuityResult {
  const assumptions: AssumptionNote[] = [];
  const monthlyBasic = Number.isFinite(input.monthlyBasic) ? Math.max(0, input.monthlyBasic) : 0;
  const yearsOfService = Number.isFinite(input.yearsOfService)
    ? Math.max(0, input.yearsOfService)
    : 0;

  if (yearsOfService < GRATUITY_MIN_SERVICE_YEARS) {
    assumptions.push({
      id: "gratuity-not-eligible",
      assumed: "No gratuity modelled",
      why: `gratuity needs ≥ ${GRATUITY_MIN_SERVICE_YEARS} years of continuous service`,
      impact: "completing 5 years of service unlocks a tax-free exit lump",
    });
    return {
      gross: 0,
      net: 0,
      eligible: false,
      assumptions,
    };
  }

  const formula = Math.round((GRATUITY_NUMERATOR / GRATUITY_DENOMINATOR) * monthlyBasic * yearsOfService);
  const gross = Math.min(formula, Math.round(input.ceiling ?? GRATUITY_STATUTORY_CAP));

  // The ₹20L exemption is a LIFETIME cumulative ceiling across employers — we
  // assume it is fully available (no prior gratuity claimed). If the user has,
  // their taxable portion is higher. Disclose rather than silently over-credit.
  if (gross > 0) {
    assumptions.push({
      id: "gratuity-lifetime-cap-assumed",
      assumed: `The full ₹${(GRATUITY_STATUTORY_CAP / 100_000).toFixed(0)}L gratuity exemption is assumed available`,
      why: "the ₹20L tax-free cap is a lifetime ceiling across all employers; prior gratuity claims are not recorded",
      impact: "if you already claimed a tax-free gratuity at a previous job, part of this amount would be taxed",
    });
  }

  return {
    gross,
    net: gross,
    eligible: true,
    assumptions,
  };
}

/**
 * Derive gratuity for a household member: service is the completed years from today until the
 * member's work stops, basic is estimated from CTC when unrecorded (both disclosed). Returns null
 * for members with no salaried employment (no salary / not an earner).
 */
export function deriveGratuityForMember(
  member: Member,
  yearsUntilWorkStops: number,
  inflationRate: number,
): GratuityResult | null {
  // gh #67: gratuity is a salaried-employment benefit — gate on adult + actual salary, not a flag.
  if (member.role !== "ADULT" || !member.salary) return null;

  const yearsAhead = Number.isFinite(yearsUntilWorkStops) ? Math.max(0, yearsUntilWorkStops) : 0;
  const yearsOfService = Math.floor(yearsAhead);
  // Basic is in today's money, and the ₹20L paid at the stop buys less by then.
  const ceiling = GRATUITY_STATUTORY_CAP / Math.pow(1 + Math.max(0, inflationRate || 0), yearsAhead);

  const basicAnnual = member.salary.basicAnnual;
  const basicKnown = basicAnnual != null && Number.isFinite(basicAnnual);
  const monthlyBasic = basicKnown
    ? (basicAnnual as number) / 12
    : (member.salary.annualCTC * ASSUMED_BASIC_FRACTION_OF_CTC) / 12;

  const result = calculateGratuity({ monthlyBasic, yearsOfService, ceiling });

  // Disclose the service-derivation assumption (principle 1).
  result.assumptions.unshift({
    id: `gratuity-service-derived:${member.id}`,
    assetId: member.id,
    assumed: `Gratuity counted for ${yearsOfService} years: from today until work stops`,
    why: "your joining date at your current employer is not recorded, and gratuity does not carry over when you change jobs",
    impact: "years already served with this employer would add to your gratuity",
  });
  if (!basicKnown) {
    result.assumptions.unshift({
      id: `gratuity-basic-estimated:${member.id}`,
      assetId: member.id,
      assumed: `Basic pay assumed at ${Math.round(ASSUMED_BASIC_FRACTION_OF_CTC * 100)}% of CTC (a deliberately low estimate)`,
      why: "your basic salary is not recorded; gratuity is computed on basic + DA, not total CTC",
      impact: "recording your basic pay gives an exact gratuity — this estimate errs low so it never inflates your corpus",
      fixField: "basicAnnual",
    });
  }
  // Conservative: we use TODAY's basic, not the (higher) last-drawn basic at
  // exit after future hikes — so the modelled gratuity is a floor. Disclosed for
  // parity with principle 1 (the real figure is likely higher).
  if (result.gross > 0 && result.gross < Math.round(ceiling)) {
    result.assumptions.push({
      id: `gratuity-basic-not-projected:${member.id}`,
      assetId: member.id,
      assumed: "Gratuity computed on your current basic, not the higher last-drawn basic at retirement",
      why: "we do not project salary hikes forward into the gratuity formula — it keeps the estimate a safe floor",
      impact: "your actual gratuity at exit will likely be larger after years of hikes",
      fixField: "basicAnnual",
    });
  }

  return result;
}
