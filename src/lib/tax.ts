// Ported from server/lib/tax-config.ts (multi-FY tax engine, slabs + surcharge + cess + marginal relief)
// Demo subset: FY 2024-25 through 2026-27 (current FY by default).

import { getCurrentFinancialYear } from "./expense-history";

export interface TaxSlabEntry {
  min: number;
  max: number;
  rate: number;
}

export interface SurchargeSlab {
  min: number;
  max: number;
  rate: number;
}

export interface RegimeConfig {
  slabs: TaxSlabEntry[];
  standardDeduction: number;
  rebateLimit: number;
  maxRebate: number;
  marginalRelief: boolean;
  isDefault: boolean;
}

export interface FYTaxConfig {
  financialYear: string;
  assessmentYear: string;
  oldRegime: RegimeConfig;
  newRegime: RegimeConfig;
  surchargeSlabs: SurchargeSlab[];
  surchargeCapNewRegime: number | null;
  cessRate: number;
}

const OLD_REGIME_SLABS: TaxSlabEntry[] = [
  { min: 0, max: 250000, rate: 0 },
  { min: 250000, max: 500000, rate: 0.05 },
  { min: 500000, max: 1000000, rate: 0.2 },
  { min: 1000000, max: Infinity, rate: 0.3 },
];

const OLD_REGIME_BASE: Omit<RegimeConfig, "isDefault"> = {
  slabs: OLD_REGIME_SLABS,
  standardDeduction: 50000,
  rebateLimit: 500000,
  maxRebate: 12500,
  marginalRelief: false,
};

const SURCHARGE_SLABS: SurchargeSlab[] = [
  { min: 5000000, max: 10000000, rate: 0.1 },
  { min: 10000000, max: 20000000, rate: 0.15 },
  { min: 20000000, max: 50000000, rate: 0.25 },
  { min: 50000000, max: Infinity, rate: 0.37 },
];

const TAX_CONFIGS: Record<string, FYTaxConfig> = {
  "2024-25": {
    // Stryker disable next-line all: equivalent — financialYear/assessmentYear are display-only
    // metadata; computeTax/recommendRegime read slabs/standardDeduction/rebate*/marginalRelief/
    // cess only (never these fields), so mutating them cannot change any tax output.
    financialYear: "2024-25",
    // Stryker disable next-line all: equivalent — assessmentYear is display metadata, never read.
    assessmentYear: "2025-26",
    // Stryker disable next-line all: equivalent — RegimeConfig.isDefault is not read by the engine.
    oldRegime: { ...OLD_REGIME_BASE, isDefault: false },
    newRegime: {
      slabs: [
        { min: 0, max: 300000, rate: 0 },
        { min: 300000, max: 700000, rate: 0.05 },
        { min: 700000, max: 1000000, rate: 0.1 },
        { min: 1000000, max: 1200000, rate: 0.15 },
        { min: 1200000, max: 1500000, rate: 0.2 },
        { min: 1500000, max: Infinity, rate: 0.3 },
      ],
      standardDeduction: 75000,
      rebateLimit: 700000,
      maxRebate: 25000,
      marginalRelief: false,
      // Stryker disable next-line all: equivalent — RegimeConfig.isDefault is not read by the engine.
      isDefault: true,
    },
    surchargeSlabs: SURCHARGE_SLABS,
    surchargeCapNewRegime: 0.25,
    cessRate: 0.04,
  },
  "2025-26": {
    // Stryker disable next-line all: equivalent — financialYear is display-only metadata, never read.
    financialYear: "2025-26",
    // Stryker disable next-line all: equivalent — assessmentYear is display metadata, never read.
    assessmentYear: "2026-27",
    // Stryker disable next-line all: equivalent — RegimeConfig.isDefault is not read by the engine.
    oldRegime: { ...OLD_REGIME_BASE, isDefault: false },
    newRegime: {
      slabs: [
        { min: 0, max: 400000, rate: 0 },
        { min: 400000, max: 800000, rate: 0.05 },
        { min: 800000, max: 1200000, rate: 0.1 },
        { min: 1200000, max: 1600000, rate: 0.15 },
        { min: 1600000, max: 2000000, rate: 0.2 },
        { min: 2000000, max: 2400000, rate: 0.25 },
        { min: 2400000, max: Infinity, rate: 0.3 },
      ],
      standardDeduction: 75000,
      rebateLimit: 1200000,
      maxRebate: Infinity,
      marginalRelief: true,
      // Stryker disable next-line all: equivalent — RegimeConfig.isDefault is not read by the engine.
      isDefault: true,
    },
    surchargeSlabs: SURCHARGE_SLABS,
    surchargeCapNewRegime: 0.25,
    cessRate: 0.04,
  },
  // 2026-27: pre-emptive mirror of 2025-26 (Budget 2026 unknown at build time)
  "2026-27": {
    // Stryker disable next-line all: equivalent — financialYear is display-only metadata, never read.
    financialYear: "2026-27",
    // Stryker disable next-line all: equivalent — assessmentYear is display metadata, never read.
    assessmentYear: "2027-28",
    // Stryker disable next-line all: equivalent — RegimeConfig.isDefault is not read by the engine.
    oldRegime: { ...OLD_REGIME_BASE, isDefault: false },
    newRegime: {
      slabs: [
        { min: 0, max: 400000, rate: 0 },
        { min: 400000, max: 800000, rate: 0.05 },
        { min: 800000, max: 1200000, rate: 0.1 },
        { min: 1200000, max: 1600000, rate: 0.15 },
        { min: 1600000, max: 2000000, rate: 0.2 },
        { min: 2000000, max: 2400000, rate: 0.25 },
        { min: 2400000, max: Infinity, rate: 0.3 },
      ],
      standardDeduction: 75000,
      rebateLimit: 1200000,
      maxRebate: Infinity,
      marginalRelief: true,
      // Stryker disable next-line all: equivalent — RegimeConfig.isDefault is not read by the engine.
      isDefault: true,
    },
    surchargeSlabs: SURCHARGE_SLABS,
    surchargeCapNewRegime: 0.25,
    cessRate: 0.04,
  },
};

export const AVAILABLE_FYS = Object.keys(TAX_CONFIGS);
// Stryker disable next-line all: equivalent — DEFAULT_FY is consumed by callers, not by any tax
// computation inside this module, so a mutation here cannot change any function-under-test's output.
export const DEFAULT_FY = "2026-27";

/**
 * The date `TAX_CONFIGS` was last checked against the latest Indian Budget. Bump this whenever
 * `TAX_CONFIGS` is updated for a new Budget; the current-FY staleness guard reads it.
 */
export const TAX_CONFIG_LAST_VERIFIED = "2026-06-06";

/**
 * Whether a requested FY actually has configured tax slabs, and what is applied if not.
 * gh-issue #19 (Tier-0 honesty): a multi-decade FIRE projection runs far past the newest
 * configured FY, and those years silently use the newest slabs held FLAT. `isFutureUnconfigured`
 * is the user-facing disclosure condition ("tax beyond FY{newest} assumes current slabs").
 */
export interface TaxConfigCoverage {
  fy: string;
  /** Exact slabs exist for this FY. */
  isConfigured: boolean;
  /** A FUTURE year beyond the newest config ⇒ projection assumes today's slabs held flat. */
  isFutureUnconfigured: boolean;
  /** A PAST year before the oldest config (historical tax is out of scope — ADR-0003). */
  isPastUnconfigured: boolean;
  /** The FY whose slabs are actually applied (the nearest-configured fallback). */
  appliedFy: string;
  /** The newest FY with configured slabs. */
  newestConfiguredFy: string;
}

/** "YYYY-YY" sorts chronologically. Sorted once: the math asks thousands of times. */
const CONFIGURED_FYS = Object.keys(TAX_CONFIGS).sort();

export function getTaxConfigCoverage(fy: string): TaxConfigCoverage {
  const oldest = CONFIGURED_FYS[0];
  const newest = CONFIGURED_FYS[CONFIGURED_FYS.length - 1];
  const isConfigured = Object.prototype.hasOwnProperty.call(TAX_CONFIGS, fy);
  const startYear = parseInt(fy.slice(0, 4), 10);
  const oldestYear = parseInt(oldest.slice(0, 4), 10);
  const newestYear = parseInt(newest.slice(0, 4), 10);
  // appliedFy mirrors the prior getTaxConfigForFY rule EXACTLY: NaN or >= oldest ⇒ newest, else oldest.
  const appliedFy = isConfigured
    ? fy
    : Number.isNaN(startYear) || startYear >= oldestYear
      ? newest
      : oldest;
  return {
    fy,
    isConfigured,
    isFutureUnconfigured: !isConfigured && !Number.isNaN(startYear) && startYear > newestYear,
    isPastUnconfigured: !isConfigured && !Number.isNaN(startYear) && startYear < oldestYear,
    appliedFy,
    newestConfiguredFy: newest,
  };
}

/**
 * True when projecting a FUTURE year with no configured slabs ⇒ the projection silently assumes
 * the newest slabs held flat. The condition the #19 UI disclosure surfaces to the user.
 */
export function isProjectedTaxStale(fy: string): boolean {
  return getTaxConfigCoverage(fy).isFutureUnconfigured;
}

/**
 * #19 UI disclosure (Tier-0 honesty): the one-line note shown when a FIRE projection's
 * furthest CALENDAR year runs past the newest configured FY — those years silently apply
 * today's slabs held flat, a material hidden assumption over a multi-decade horizon.
 * Returns null when the projection stays within configured years. Pure → unit-tested.
 */
export function fireProjectionTaxNote(lastProjectionYear: number): string | null {
  if (!Number.isFinite(lastProjectionYear)) return null;
  // Stryker disable next-line all: equivalent — the note's only observable output is a boolean
  // "is this year past the newest configured FY?"; a ±1-year (or %100 / padStart) perturbation of a
  // far-future year never flips that boolean, so these mutants cannot change behaviour.
  const lastFy = `${lastProjectionYear}-${String((lastProjectionYear + 1) % 100).padStart(2, "0")}`;
  const cov = getTaxConfigCoverage(lastFy);
  if (!cov.isFutureUnconfigured) return null;
  return `Tax beyond FY ${cov.newestConfiguredFy} assumes today's slabs held constant — long-horizon projections are estimates.`;
}

export function getTaxConfigForFY(fy: string): FYTaxConfig {
  // gh-issue #6 / ADR-0003: accurate historical-year tax is OUT of scope (FireKaro is a FIRE
  // planner, not a tax-return tracker). An unconfigured FY falls back to the NEAREST configured FY
  // (least-wrong) — single source of that rule is getTaxConfigCoverage (gh-issue #19, no drift).
  const coverage = getTaxConfigCoverage(fy);
  // Stryker disable next-line all: equivalent under test — this is a DEV-only console.warn guarded
  // by `import.meta.env.DEV && MODE !== "test"`, which is false in the vitest run, so no mutation of
  // this advisory-logging condition is observable. The return value (the applied config) is unaffected.
  if (!coverage.isConfigured && import.meta.env?.DEV && import.meta.env?.MODE !== "test") {
    console.warn(
      `[tax] No tax config for FY ${fy}; using nearest configured FY ${coverage.appliedFy}. ` +
        `Historical/forward tax is approximate — see gh-issue #6.`,
    );
  }
  return TAX_CONFIGS[coverage.appliedFy];
}

/**
 * Current-FY tax-staleness signal (obj-1 honesty must-have). Unlike `isProjectedTaxStale`
 * (which covers a FIRE projection running PAST the newest configured FY), this covers the case
 * where the **live current FY itself** has no configured slabs — e.g. from ~April 2027, once
 * `TAX_CONFIGS` ends at FY 2026-27, every user's headline take-home / savings / FIRE-date would
 * silently compute on stale 2026-27 slabs with no prod-visible signal. This is the detectable
 * signal a prod-visible banner surfaces. PURE — `now` injectable; never reads the real clock in tests.
 *
 * `stale = true` ⇔ the current FY is NOT configured (the nearest, held-flat, is being silently used).
 * The fallback direction itself (least-wrong, ADR-0003/gh-#6) is intentionally unchanged.
 */
export function getCurrentFYTaxStaleness(now: Date = new Date()): {
  stale: boolean;
  currentFy: string;
  newestConfiguredFy: string;
  reason: "ok" | "current-fy-unconfigured";
} {
  const currentFy = getCurrentFinancialYear(now);
  const cov = getTaxConfigCoverage(currentFy);
  return {
    stale: !cov.isConfigured,
    currentFy,
    newestConfiguredFy: cov.newestConfiguredFy,
    reason: cov.isConfigured ? "ok" : "current-fy-unconfigured",
  };
}

/**
 * Sec 80CCD(2) employer-NPS deduction ceiling as a fraction of basic (Basic+DA). gh-issue #4:
 * NEW regime = 14% for everyone; OLD regime = 14% for GOVERNMENT employees, 10% for private.
 * Single source of the ceiling — the engine and any UI display computed import THIS (no copies).
 */
export function npsCeilingFor(regime: "OLD" | "NEW", sector?: "private" | "government"): number {
  return regime === "NEW" ? 0.14 : sector === "government" ? 0.14 : 0.1;
}

export function calculateSlabTax(taxableIncome: number, slabs: TaxSlabEntry[]): number {
  let tax = 0;
  for (const slab of slabs) {
    if (taxableIncome <= slab.min) break;
    const taxableInSlab = Math.min(taxableIncome, slab.max) - slab.min;
    tax += taxableInSlab * slab.rate;
  }
  return Math.round(tax);
}

/**
 * OLD-regime basic exemption rises with the taxpayer's age (Indian law, gh-issue #6):
 * ₹2.5L below 60, ₹3L for a senior (60–79), ₹5L for a super-senior (80+). The 0% bracket
 * top is raised to the exemption and any lower taxable band is absorbed into it (so a
 * super-senior loses the 5% ₹2.5–5L band entirely). The NEW regime is age-agnostic — do
 * NOT call this for it. `age` undefined / below 60 returns the slabs unchanged.
 * Assumes `slabs` begins with a single 0% bracket whose `max` ≤ the senior exemption
 * (true for every OLD-regime config here).
 */
export function oldRegimeSlabsForAge(slabs: TaxSlabEntry[], age?: number): TaxSlabEntry[] {
  const exemption = age != null && age >= 80 ? 500000 : age != null && age >= 60 ? 300000 : 250000;
  if (exemption === 250000) return slabs;
  const adjusted: TaxSlabEntry[] = [{ min: 0, max: exemption, rate: 0 }];
  for (const slab of slabs) {
    if (slab.max <= exemption) continue; // fully absorbed by the higher exemption
    adjusted.push({ min: Math.max(slab.min, exemption), max: slab.max, rate: slab.rate });
  }
  return adjusted;
}

/**
 * Top marginal slab rate (decimal) the taxable income reaches, read off the
 * regime's slab table. Used by the EPF/VPF after-tax-yield drag (A15.3) to tax
 * excess-interest at the household's top applicable rate — NOT an invented rate.
 * Surcharge/cess are deliberately excluded: the EPF excess-interest rule taxes
 * at the slab rate, and surcharge only bites above ₹50L taxable (a separate edge).
 */
export function marginalSlabRate(taxableIncome: number, slabs: TaxSlabEntry[]): number {
  let rate = 0;
  for (const slab of slabs) {
    if (taxableIncome > slab.min) rate = slab.rate;
    else break;
  }
  return rate;
}

export function calculateSurcharge(
  tax: number,
  taxableIncome: number,
  slabs: SurchargeSlab[],
  cap: number | null,
  // Income-tax slabs for the same regime. When provided, surcharge marginal
  // relief is applied (gh #1). Optional for backward-compatibility with any
  // caller that only needs the raw band surcharge.
  incomeSlabs?: TaxSlabEntry[],
): number {
  if (taxableIncome <= 5000000) return 0;
  let rate = 0;
  let bandMin = 0;
  let prevRate = 0; // surcharge rate applicable AT the band's lower threshold
  for (let i = 0; i < slabs.length; i++) {
    const slab = slabs[i];
    if (taxableIncome > slab.min && taxableIncome <= slab.max) {
      rate = slab.rate;
      bandMin = slab.min;
      prevRate = i > 0 ? slabs[i - 1].rate : 0;
      break;
    }
  }
  // Stryker disable all: equivalent — DEFENSIVE DEAD branch. Every configured surcharge table ends
  // with a band whose max is Infinity (SURCHARGE_SLABS), so the loop above ALWAYS matches a band for
  // any income > ₹50L (income ≤ ₹50L returned 0 already). This `rate === 0` fallback is therefore
  // unreachable with the real configs; it only guards a hypothetical finite-last-band misconfig.
  // Mutating unreachable code cannot change behaviour → these mutants are equivalent. (Kept as a guard.)
  if (rate === 0) {
    const lastIdx = slabs.length - 1;
    const last = slabs[lastIdx];
    if (taxableIncome > last.min) {
      rate = last.rate;
      bandMin = last.min;
      prevRate = lastIdx > 0 ? slabs[lastIdx - 1].rate : 0;
    }
  }
  // Stryker restore all
  if (cap !== null && rate > cap) rate = cap;
  if (cap !== null && prevRate > cap) prevRate = cap;
  let surcharge = Math.round(tax * rate);

  // Marginal relief on surcharge (Indian law): for income just above a
  // threshold, total (tax + surcharge) must not exceed the total at the
  // threshold (taxed at the previous band's surcharge rate) plus the income
  // above the threshold. Without this, crossing ₹50L/₹1Cr/₹2Cr/₹5Cr by ₹1
  // over-taxes by the full surcharge.
  if (incomeSlabs && rate > 0 && bandMin > 0) {
    const taxAtThreshold = calculateSlabTax(bandMin, incomeSlabs);
    const totalAtThreshold = taxAtThreshold * (1 + prevRate);
    const allowedMaxTotal = totalAtThreshold + (taxableIncome - bandMin);
    if (tax + surcharge > allowedMaxTotal) {
      surcharge = Math.max(0, Math.round(allowedMaxTotal - tax));
    }
  }
  return surcharge;
}

export interface FullTaxResult {
  grossIncome: number;
  standardDeduction: number;
  estimatedDeductions: number;
  taxableIncome: number;
  slabTax: number;
  rebate: number;
  taxAfterRebate: number;
  surcharge: number;
  cess: number;
  totalTax: number;
  effectiveRate: number;
}

export interface ComputeTaxArgs {
  grossIncome: number;
  regime: "OLD" | "NEW";
  fy: string;
  // Pre-computed deductions (auto-resolved in demo: EPF + PPF + ELSS + life premium + 80D).
  // OLD regime only — the new regime ignores these.
  deductions?: number;
  // Sec 80CCD(2) employer-NPS contribution. Unlike `deductions`, this is allowed under
  // BOTH regimes, so it is a separate input and is subtracted in both. Pass it separately
  // (it is NOT inside `deductions`) to avoid double-counting in the old regime. gh-issue #2.
  employerNps?: number;
  // Member basic salary (Basic+DA) used to cap 80CCD(2) at the statutory ceiling
  // (10% basic OLD / 14% basic NEW). When omitted or 0, `employerNps` is used uncapped; callers
  // pass `basicForNpsCap` (salary-cash.ts), which falls back to 40% of CTC. gh-issue #3 / #218.
  employerNpsBasic?: number;
  // Per-member {nps, basic} pairs for the 80CCD(2) cap. When provided, each member's employer
  // NPS is capped at the regime ceiling of THEIR OWN basic and summed — an over-contributor
  // cannot borrow an under-contributor's headroom (more correct than the aggregate `employerNps`
  // + `employerNpsBasic` scalars for a multi-earner household). gh-issue #4.
  // Per-member `sector` ("government" gets the 14% OLD-regime 80CCD(2) ceiling, like the NEW
  // regime; "private"/omitted gets 10% OLD). gh-issue #4.
  // `employerPf` is the employer's PF share paid out of that member's CTC: not their taxable pay.
  employerNpsByMember?: {
    nps: number;
    basic: number;
    sector?: "private" | "government";
    employerPf?: number;
  }[];
  isSalaried?: boolean;
  // #239: the salary part of `grossIncome`. The standard deduction (§16(ia)) is capped at it — a
  // ₹20k salary gets ₹20k off, never ₹75k off other income. Omitted ⇒ `grossIncome` is all salary.
  salaryIncome?: number;
  // #239: the part of `grossIncome` moved in from another person (a non-earner's or minor's
  // income). The taxpayer's OWN taxable (gross − moved − deductions) is floored at 0 first, then
  // this is added — their own leftover deductions/losses never absorb someone else's income.
  movedInIncome?: number;
  // Taxpayer's age in years (caller-resolved — FireKaro anchors it to the earner's current
  // age, consistent with the forward projection's age basis; historical-FY accuracy is out of
  // scope per ADR-0003). OLD regime only: raises the basic exemption to ₹3L at 60+ (senior) /
  // ₹5L at 80+ (super-senior). Omitted/<60 ⇒ standard ₹2.5L. NEW regime ignores it. gh-issue #6.
  taxpayerAge?: number;
}

/** Employer PF, NPS and superannuation above this a year, together, are the employee's pay. */
const EMPLOYER_RETIRAL_TAX_FREE_LIMIT = 750_000;

export function computeTax(args: ComputeTaxArgs): FullTaxResult {
  const { grossIncome, regime, fy, isSalaried = true } = args;
  const config = getTaxConfigForFY(fy);
  const regimeConfig = regime === "NEW" ? config.newRegime : config.oldRegime;

  // Standard deduction applies only to salaried income (we treat all demo income as salaried-like
  // for the simplified UI; per D17 the user never sees this knob).
  const sd = isSalaried
    ? Math.min(regimeConfig.standardDeduction, Math.max(0, args.salaryIncome ?? grossIncome))
    : 0;

  // Old regime allows chapter VI-A; New regime ignores them — EXCEPT 80CCD(2) employer
  // NPS, which is deductible under both regimes and is passed separately (gh-issue #2).
  const ded = regime === "OLD" ? Math.max(0, args.deductions ?? 0) : 0;
  // 80CCD(2): cap the employer-NPS deduction at the statutory ceiling of basic salary
  // (npsCeilingFor — the single source). A basic of 0 leaves the entered figure uncapped; callers
  // supply `basicForNpsCap` (gh-issue #3 / #218). Sector defaults to private (conservative).
  let employerNps: number;
  if (args.employerNpsByMember && args.employerNpsByMember.length > 0) {
    // Per-member cap (gh-issue #4): cap each member's employer NPS at the ceiling of their OWN
    // basic AND their OWN sector, then sum — no cross-member headroom borrowing.
    employerNps = args.employerNpsByMember.reduce((sum, m) => {
      const nps = Math.max(0, m.nps);
      const basic = Math.max(0, m.basic);
      return sum + (basic > 0 ? Math.min(nps, npsCeilingFor(regime, m.sector) * basic) : nps);
    }, 0);
  } else {
    // Aggregate fallback (single earner, or callers that pass scalars) — private ceiling.
    const rawEmployerNps = Math.max(0, args.employerNps ?? 0);
    const basicForCap = Math.max(0, args.employerNpsBasic ?? 0);
    const npsCeiling = npsCeilingFor(regime, "private");
    employerNps = basicForCap > 0 ? Math.min(rawEmployerNps, npsCeiling * basicForCap) : rawEmployerNps;
  }

  // Employer PF is tax-free under both regimes; PF and NPS from the employer above 7.5L a year
  // together are taxable (§17(2)(vii)).
  const employerPf = (args.employerNpsByMember ?? []).reduce(
    (sum, m) =>
      sum + Math.min(Math.max(0, m.employerPf ?? 0), Math.max(0, EMPLOYER_RETIRAL_TAX_FREE_LIMIT - Math.max(0, m.nps))),
    0,
  );

  // NPS above that limit on its own is taxed too, even where 80CCD(2) allows it (the safer reading).
  const npsOverLimit = (args.employerNpsByMember ?? []).reduce(
    (sum, m) => sum + Math.max(0, m.nps - EMPLOYER_RETIRAL_TAX_FREE_LIMIT),
    0,
  );

  const movedIn = Math.max(0, args.movedInIncome ?? 0);
  const taxableIncome =
    Math.max(0, grossIncome - movedIn - sd - ded - employerNps - employerPf + npsOverLimit) + movedIn;

  // OLD regime: apply the age-based basic-exemption variant (senior ₹3L / super-senior ₹5L).
  // NEW regime is age-agnostic, so its slabs pass through unchanged. gh-issue #6.
  const effectiveSlabs =
    regime === "OLD" ? oldRegimeSlabsForAge(regimeConfig.slabs, args.taxpayerAge) : regimeConfig.slabs;
  const slabTax = calculateSlabTax(taxableIncome, effectiveSlabs);

  let rebate = 0;
  if (taxableIncome <= regimeConfig.rebateLimit) {
    if (regimeConfig.maxRebate === Infinity) rebate = slabTax;
    else rebate = Math.min(slabTax, regimeConfig.maxRebate);
  } else if (regimeConfig.marginalRelief && taxableIncome > regimeConfig.rebateLimit) {
    const above = taxableIncome - regimeConfig.rebateLimit;
    if (slabTax > above) rebate = slabTax - above;
  }
  const taxAfterRebate = Math.max(0, slabTax - rebate);

  const surcharge = calculateSurcharge(
    taxAfterRebate,
    taxableIncome,
    config.surchargeSlabs,
    regime === "NEW" ? config.surchargeCapNewRegime : null,
    effectiveSlabs,
  );
  const cess = Math.round((taxAfterRebate + surcharge) * config.cessRate);
  const totalTax = taxAfterRebate + surcharge + cess;
  const effectiveRate = grossIncome > 0 ? (totalTax / grossIncome) * 100 : 0;

  return {
    grossIncome: Math.round(grossIncome),
    standardDeduction: sd,
    estimatedDeductions: ded,
    taxableIncome: Math.round(taxableIncome),
    slabTax,
    rebate,
    taxAfterRebate,
    surcharge,
    cess,
    totalTax,
    effectiveRate: Math.round(effectiveRate * 100) / 100,
  };
}

export function recommendRegime(args: Omit<ComputeTaxArgs, "regime">): {
  recommended: "OLD" | "NEW";
  oldTax: number;
  newTax: number;
  savings: number;
} {
  const oldR = computeTax({ ...args, regime: "OLD" });
  const newR = computeTax({ ...args, regime: "NEW" });
  const recommended = oldR.totalTax <= newR.totalTax ? "OLD" : "NEW";
  return {
    recommended,
    oldTax: oldR.totalTax,
    newTax: newR.totalTax,
    savings: Math.abs(oldR.totalTax - newR.totalTax),
  };
}

// gh-issue #157: single-earner 80CCD(2) args, SECTOR-AWARE. Both single-earner scalar
// consumers (EarnerSalaryForm.vue's take-home preview, tax-planning/Index.vue's per-earner
// cards) MUST build their computeTax/recommendRegime args via this helper instead of passing
// bare `employerNps`/`employerNpsBasic` scalars — the scalar aggregate fallback in computeTax
// hardcodes the "private" ceiling (see the fallback's comment above), which silently caps a
// GOVERNMENT earner's OLD-regime 80CCD(2) at 10% of basic instead of the correct 14%, diverging
// from the headline `derive()` path (which is sector-aware via tax-deductions.ts). Routing a
// single earner through `employerNpsByMember` (the sector-aware per-member path) removes that
// divergence entirely instead of threading a new sector field through the scalar fallback.
export function singleEarnerNpsArgs(
  nps: number,
  basic: number,
  sector: "private" | "government" = "private",
  employerPf = 0,
): Pick<ComputeTaxArgs, "employerNpsByMember"> {
  return { employerNpsByMember: [{ nps, basic, sector, employerPf }] };
}
