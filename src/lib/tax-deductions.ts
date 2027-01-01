/**
 * Auto-deductions derivation — sums up Sec 80C / 80CCD(1B) / 80CCD(2) /
 * 80D / Sec 24 / HRA / standard deduction from the user's actual data
 * instead of asking them to type a number.
 *
 * Phase 2 Stage D per docs/goals/build-firekaro-mvp-v5.md §5.
 * Audit Entry #12 A12.2 — replaces the v4 hardcoded `150000 + 25000`
 * dummy with a real summation.
 *
 * Marginal-relief detector lives at the bottom — audit Entry #13 A13.1.
 *
 * NOTE: this module is the SUMMATION layer. The tax engine itself
 * (lib/tax.ts:computeTax) applies the deductions only in OLD regime
 * and ignores them in NEW regime per Indian tax law. Marginal-relief
 * application also lives inside computeTax; this module only DETECTS
 * the band so surfaces can render the warning chip.
 */

import type {
  Household,
  Investment,
  Liability,
  InsurancePolicy,
  Member,
  OtherIncomeLine,
} from "@/types/household";
import { isAdultRole } from "@/types/household";
import { isEarningMember } from "@/lib/member-earning";
import { ageAsOf, todayIsoLocal } from "@/lib/as-of-date";
import {
  employerNpsOf,
  netCashSalary,
  pfFromRows,
  PROFESSIONAL_TAX_ANNUAL_PER_EARNER,
  basicForNpsCap,
} from "@/lib/salary-cash";
import { toAnnual } from "@/lib/cashflow";
import { statutoryPfFor } from "@/lib/salary-cash";
import { computeTax, singleEarnerNpsArgs } from "@/lib/tax";

// ---------- Statutory limits (audit-grounded, FY 2025-26 onward) ----------
// These are STATUTORY FACTS per R1.4 — they appear read-only on /preferences
// and are NEVER user-editable, even in What-If mode.

export const LIMIT_80C = 150_000;
export const LIMIT_80CCD_1B = 50_000;
export const LIMIT_80D_SELF = 25_000;
export const LIMIT_80D_SENIOR_SELF = 50_000;
export const LIMIT_80D_PARENTS = 25_000;
export const LIMIT_80D_SENIOR_PARENTS = 50_000;
export const LIMIT_SECTION_24 = 200_000;

// ---------- House-property tax (let-out rentals) — §24a / §24b / §71 ----------
// §24(a): a flat 30% standard deduction on Net Annual Value. §24(b): home-loan
// interest is FULLY deductible on a LET-OUT property (the ₹2L ceiling is
// self-occupied only). §71: a house-property LOSS set-off against other heads is
// capped at ₹2,00,000/yr (the unabsorbed loss carries forward 8 yrs — out of
// scope for this single-year engine).
export const SEC_24A_DEDUCTION_RATE = 0.3;
export const SEC_71_HP_LOSS_SETOFF_CAP = 200_000;

export interface HousePropertyTax {
  /** Σ annual gross rent of let-out (taxable) rentals — the CASH the landlord receives. */
  grossRentTotal: number;
  /** §24a/§24b/municipal-tax/§71-collapsed taxable house-property income (can be negative). */
  taxableHouseProperty: number;
  /** grossRentTotal − taxableHouseProperty: the amount to SUBTRACT from the cash-basis
   * tax grossIncome so it collapses to the taxable house-property figure. Cash stays full. */
  rentalTaxDeduction: number;
}

/**
 * SINGLE SOURCE OF TRUTH for the rental → taxable-house-property collapse, shared
 * by derive.ts (the FIRE-model tax) and the /tax-planning screen so the two can
 * never show two different "annual tax" figures for the same household (gh-issue #65).
 *
 * Per let-out (taxable) rental i:
 *   NAV_i           = max(0, grossRent_i − municipalTaxes_i)          (§23/§24)
 *   houseProperty_i = NAV_i × (1 − §24a 30%) − homeLoanInterest_i     (§24b, no let-out cap)
 *   netHP           = Σ houseProperty_i  (may be negative — a leveraged rental loss)
 *   taxableHP       = netHP ≥ 0 ? netHP : −min(|netHP|, ₹2,00,000)    (§71 set-off cap)
 *
 * NOTE: this reduces TAXABLE income ONLY — the landlord still receives full rent as
 * CASH (and the home-loan EMI is a separate household expense), so callers MUST NOT
 * shrink cash income / savings by rentalTaxDeduction. gh-issue #29 / #32 / #65.
 */
/** One let-out row's net house-property result: NAV x (1 - §24a 30%) - §24(b) interest. */
function rentalNetOf(o: OtherIncomeLine): number {
  const nav = Math.max(0, toAnnual({ amount: o.amount, period: o.frequency }) - (o.municipalTaxes ?? 0));
  return nav * (1 - SEC_24A_DEDUCTION_RATE) - (o.homeLoanInterest ?? 0);
}

export function computeHousePropertyTax(otherIncome: OtherIncomeLine[]): HousePropertyTax {
  const taxableRentals = otherIncome.filter((o) => o.type === "Rental" && !o.isTaxExempt);
  const grossRentTotal = taxableRentals.reduce(
    (s, o) => s + toAnnual({ amount: o.amount, period: o.frequency }),
    0,
  );
  const netHouseProperty = taxableRentals.reduce((s, o) => {
    const grossRent = toAnnual({ amount: o.amount, period: o.frequency });
    const nav = Math.max(0, grossRent - (o.municipalTaxes ?? 0));
    return s + nav * (1 - SEC_24A_DEDUCTION_RATE) - (o.homeLoanInterest ?? 0);
  }, 0);
  const taxableHousePropertyRaw =
    netHouseProperty >= 0
      ? netHouseProperty
      : -Math.min(Math.abs(netHouseProperty), SEC_71_HP_LOSS_SETOFF_CAP);
  // Round to whole rupees (monetary-output convention) — also clears float noise like
  // 180000 × 0.7 = 125999.99999999999.
  const taxableHouseProperty = Math.round(taxableHousePropertyRaw);
  return {
    grossRentTotal: Math.round(grossRentTotal),
    taxableHouseProperty,
    rentalTaxDeduction: Math.round(grossRentTotal) - taxableHouseProperty,
  };
}

export interface DeductionBreakdown {
  /** Sec 80C: the employee's own PF and VPF, PPF, ELSS SIPs and life insurance premium. */
  section80C: number;
  /** Sec 80CCD(1B) — additional NPS contribution above 80C ceiling. */
  section80CCD1B: number;
  /**
   * Sec 80CCD(2) — employer NPS contribution. Deductible under BOTH regimes, so it is
   * reported here but applied separately by computeTax (its `employerNps` arg) and is
   * NOT included in `totalDeductions` below.
   */
  section80CCD2: number;
  /**
   * Sum of members' basic salary (Basic+DA). Pass to computeTax as `employerNpsBasic`
   * so it can cap section80CCD2 at the regime ceiling (10% old / 14% new). gh-issue #3.
   */
  employerNpsBasicTotal: number;
  /**
   * Per-member {nps, basic} pairs. Pass to computeTax as `employerNpsByMember` for a
   * per-member 80CCD(2) cap (no cross-member headroom borrowing). gh-issue #4.
   */
  employerNpsByMember: { nps: number; basic: number; sector?: "private" | "government" }[];
  /** Sec 80D — health insurance premium (self + parents). */
  section80D: number;
  /** Sec 24 — home loan interest. */
  section24: number;
  /**
   * Old-regime-only Chapter VI-A + Sec 24 deductions (80C + 80CCD(1B) + 80D + 24).
   * EXCLUDES 80CCD(2) (applied in both regimes — passed to computeTax as `employerNps`)
   * and the standard deduction (applied separately by computeTax via isSalaried).
   */
  totalDeductions: number;
}

interface DeriveDeductionsOptions {
  /** When true, applies senior-citizen limits to 80D self (audit Entry #10). */
  isSelfSenior?: boolean;
  /** When true, applies senior-citizen limits to 80D parents. */
  hasSeniorParents?: boolean;
  /**
   * #198: the reference date the auto-detected senior-citizen (≥60) 80D check resolves member
   * ages against. Defaults to `todayIsoLocal()` (today, local calendar date) for the callers that
   * don't carry an explicit kernel lens date; `derive.ts` and `individual-fire.ts` pass their own
   * pinned `asOfDate`/`asOf` so this agrees with the SAME age the kernel uses elsewhere.
   */
  asOfDate?: string;
  /**
   * #204: the Sec-24 co-borrower "tracked household member" check must see the WHOLE household's
   * member roster, even when a caller scopes `household.members` down to one earner for the
   * 80CCD(2) employer-NPS sums (`section80CCD2`/`employerNpsBasicTotal`/`employerNpsByMember` are
   * deliberately summed over `household.members` only). Without this, a per-member deduction call
   * (`household.members = [thisEarner]`) could never see ≥2 tracked co-borrowers on a joint home
   * loan, so the §24 cap silently narrowed from ₹4L to ₹2L the moment deductions were scoped to one
   * earner — independent of, and in addition to, the Joint-attribution split below. Defaults to
   * `household.members` (today's behaviour) when omitted.
   */
  coBorrowerTrackedMemberIds?: string[];
}

/** "Joint" ownership sentinel for a deduction-eligible investment/liability (matches
 * `individual-fire.ts`'s `JOINT` and `Investment.ownerId`'s "member id or 'Joint'" contract). */
export const JOINT_DEDUCTION_OWNER = "Joint";

/**
 * #204 round 3 — the household's "anchor" adult: the SAME convention `derive.ts`'s `anchorAgeFor`
 * uses for the primary earner — the FIRST EARNING adult in member-array order, falling back to the
 * first adult at all when nobody earns. #87: also the adult an unowned income row is attributed to.
 */
export function jointAnchorMemberId(household: Household): string | undefined {
  const adults = household.members.filter((m) => isAdultRole(m.role));
  return adults.find((m) => isEarningMember(m, household.businesses))?.id ?? adults[0]?.id;
}

/**
 * #204 round 3 / #87 — a member's COMPLEMENTARY share of a "Joint" row. Sums to exactly 1 across the
 * household's adults (2 adults: anchor gets `split`, the other `1 − split`; 1 adult: 1; 3+: equal
 * shares; a non-adult: 0), so a Joint row is never double-counted and never dropped. The ONE split
 * used for Joint deductions (`deductionsForMember`) AND Joint income / rental relief
 * (`perAssesseeHouseholdTax`).
 */
export function jointShareFor(
  household: Household,
  memberId: string,
  householdSplitPercent: number,
): number {
  const split = Math.min(100, Math.max(0, householdSplitPercent)) / 100;
  const adults = household.members.filter((m) => isAdultRole(m.role));
  if (!adults.some((m) => m.id === memberId)) return 0;
  if (adults.length <= 1) return 1;
  if (adults.length === 2) return memberId === jointAnchorMemberId(household) ? split : 1 - split;
  return 1 / adults.length;
}

/**
 * #87 round 4 — the owner's conservative non-earner rule (2026-10-10, replaces round 3's
 * label-dependent §64(1)(iv) spouse clubbing). A planner cannot see whose money bought an asset, so:
 * when at least one adult EARNS (salary or an operated business — `isEarningMember`), every
 * NON-earning adult's income share and every minor's income is taxed on ONE return — the earner with
 * the highest gross of their own (ties: the anchor adult). Relation labels are never read. Those
 * non-earners do not file, and their own deduction rows are claimed by nobody. With no earner, nothing
 * moves (`targetId` undefined): every adult with income files on their own share.
 */
export interface NonEarnerAttribution {
  /** The earner who carries every non-earner's and minor's income; undefined when nobody earns. */
  targetId: string | undefined;
  /** Adults whose income moves to `targetId` (empty when nobody earns). */
  nonEarnerIds: ReadonlySet<string>;
  /** Pass-1 only: attribute own and Joint rows, skip minor/unowned rows (each adult's OWN gross). */
  ownRowsOnly?: boolean;
}

export const NO_ATTRIBUTION: NonEarnerAttribution = { targetId: undefined, nonEarnerIds: new Set() };
const OWN_ROWS_ONLY: NonEarnerAttribution = { ...NO_ATTRIBUTION, ownRowsOnly: true };

/** Picks the target earner from each adult's OWN gross (`grossOf`, before any attribution). */
export function nonEarnerAttribution(
  household: Household,
  adults: readonly Member[],
  anchorId: string | undefined,
  grossOf: (memberId: string) => number,
): NonEarnerAttribution {
  const earners = adults.filter((m) => isEarningMember(m, household.businesses));
  if (earners.length === 0) return NO_ATTRIBUTION;
  const top = Math.max(...earners.map((e) => grossOf(e.id)));
  const tied = earners.filter((e) => grossOf(e.id) === top);
  const targetId = (tied.find((e) => e.id === anchorId) ?? tied[0]).id;
  const nonEarnerIds = new Set(
    adults.filter((m) => !isEarningMember(m, household.businesses)).map((m) => m.id),
  );
  return { targetId, nonEarnerIds };
}

/**
 * #87 — the ONE income attribution rule `perAssesseeHouseholdTax` uses: who files a row owned by
 * `ownerId`, and what share. Sums to exactly 1 over the returned people (the conservation law,
 * spec-locked per row against the returns). Joint → `jointShareFor`; an in-scope adult → 100% theirs;
 * anything else (a minor — §64(1A) — or an unknown id) → 100% `anchorId`, which the caller passes
 * as the club-on adult (#239: the filer with the higher total income). Then every non-earner's share moves to the target earner (`nonEarnerAttribution`).
 */
export function incomeRowShares(
  household: Household,
  adults: readonly Member[],
  anchorId: string | undefined,
  ownerId: string,
  householdSplitPercent: number,
  attribution: NonEarnerAttribution,
  dropped: (memberId: string) => boolean = () => false,
): Map<string, number> {
  const { targetId, nonEarnerIds } = attribution;
  const base = new Map<string, number>();
  if (ownerId === JOINT_DEDUCTION_OWNER) {
    for (const a of adults) base.set(a.id, jointShareFor(household, a.id, householdSplitPercent));
  } else if (adults.some((a) => a.id === ownerId)) {
    base.set(ownerId, 1);
  } else if (!attribution.ownRowsOnly && (anchorId ?? targetId)) {
    base.set((anchorId ?? targetId)!, 1);
  }
  const shares = new Map<string, number>();
  for (const [id, w] of base) {
    if (w === 0 || dropped(id)) continue;
    const to = targetId && nonEarnerIds.has(id) ? targetId : id;
    shares.set(to, (shares.get(to) ?? 0) + w);
  }
  return shares;
}

/**
 * #204: the ONE member-scoped deduction-attribution builder, shared by every "this earner's own
 * 80C/80D/§24" call site (`individual-fire.ts`'s standalone-FIRE tax leg, `tax-planning/Index.vue`'s
 * per-earner card, and `previewEarnerTakeHome`'s salary-form preview). Before this fix each of those
 * three sites independently filtered `ownerId === memberId` / `insuredPersonId === memberId` and
 * DROPPED every Joint-owned source — a PPF/ELSS/NPS held `ownerId: "Joint"`, or a home loan flagged
 * `isSharedWithSpouse`, was claimed by NEITHER earner (RCA, gh #204).
 *
 * Round 3 (#204 review CRITICAL finding): a Joint 80C/80CCD(1B) investment's split must be
 * COMPLEMENTARY across the two adults, not the same `householdSplitPercent` read twice — round 2's
 * `weightOf` gave EVERY member queried the same `split` share regardless of who they were, so at a
 * non-50 split (e.g. 60) a Joint ₹1.2L PPF yielded A ₹72k + B ₹72k = ₹1.44L, ₹24k more than the
 * ₹1.2L actually contributed (the exact `deriveDeductions` double-count this whole fix exists to
 * remove — see #204's original RCA). Fixed the same way §24 already was in round 2: an "anchor"
 * adult's share and the OTHER adult's share must sum to 1. The anchor is the same one `derive.ts`'s
 * `anchorAgeFor` uses for the household's primary-earner age (`earners[0]`, i.e. the FIRST EARNING
 * adult in `household.members` array order — `jointAnchorMemberId` below) — with exactly 2 adults:
 * anchor gets `split`, the other gets `1 − split` (both sum to 1, so the household's true claim is
 * never inflated regardless of which value `householdSplitPercent` holds). A single-adult household
 * gets 100% of every Joint source (there is no one else to split with). 3+ adults: `1/adultCount`
 * equal shares each (no anchor concept scales past 2 — `householdSplitPercent` itself is documented
 * elsewhere as a 2-adult convention; equal split is the least-surprising N-way default until a
 * per-adult split model exists). `deriveDeductions` below then caps EACH earner's resulting
 * `totalDeductions` independently at the statutory limits, so a large-enough Joint source (e.g. a
 * ₹4L Joint PPF) still cannot let either earner individually exceed ₹1.5L under 80C.
 *
 * Insurance (`InsurancePolicy.insuredPersonId`) has NO "Joint" sentinel in this schema — the only
 * values a policy's `insuredPersonId` ever takes are household member ids (`InsurancePolicyForm.vue`'s
 * "Insured person" selector lists members only) — so 80D stays own-owned-only; there is no Joint
 * family-floater CLASS to split here today. If a Joint-insurance concept is ever added, it plugs into
 * this same `weightOf` convention.
 *
 * Sec 24 round 2 (#204 review finding): a shared home loan is a PAYMENT split, not an OWNERSHIP
 * split — the corpus-style "owner 100% + Joint × split" convention (right for who OWNS an asset)
 * double-counted a shared loan's interest across both earners (owner ₹4L + spouse ₹2L = ₹6L
 * claimed on ₹4L actually paid). Tax law: each co-borrower claims ONLY their own share of the
 * interest, each capped at the per-assessee ₹2L, and the two shares always sum to the interest
 * paid (never more). So §24 is computed HERE directly, per member, and passed straight into
 * `totalDeductions` — it is NEVER routed through `deriveDeductions`'s own household-aggregate §24
 * block (that block's co-borrower ₹2L→₹4L doubling is a HOUSEHOLD-total rule — exactly the SUM of
 * two ₹2L caps — and would double-count again if applied a second time to an already-split share).
 */
export function deductionsForMember(
  household: Household,
  memberId: string,
  householdSplitPercent: number,
  options: Omit<DeriveDeductionsOptions, "coBorrowerTrackedMemberIds"> = {},
): DeductionBreakdown & { rowShares: Record<string, number> } {
  const member = household.members.find((m) => m.id === memberId);
  // #87 round 4: the share of each deduction row THIS return claims, keyed `inv:`/`ins:`/`loan:` + id.
  // Spec-locked: summed over the household's returns, each row is claimed at most once.
  const rowShares: Record<string, number> = {};

  const jointShare = jointShareFor(household, memberId, householdSplitPercent);
  const weightOf = (ownerId: string): number =>
    ownerId === memberId ? 1 : ownerId === JOINT_DEDUCTION_OWNER ? jointShare : 0;

  const investments = household.investments
    .map((i) => ({ inv: i, w: weightOf(i.ownerId) }))
    .filter(({ w }) => w > 0)
    .map(({ inv, w }) => {
      rowShares[`inv:${inv.id}`] = w;
      return { ...inv, monthlyContribution: (inv.monthlyContribution ?? 0) * w };
    });

  // No "Joint" sentinel for insurance (see doc comment above) — own-owned only.
  const insurance = household.insurance.filter((p) => p.insuredPersonId === memberId);
  for (const p of insurance) rowShares[`ins:${p.id}`] = 1;

  // ---- Sec 24 — PAYMENT share, not ownership share (round-2 fix) ----
  // A non-shared loan is 100% the owner's, 0% everyone else's. Each assessee's total is capped
  // independently at the per-assessee ₹2L (LIMIT_SECTION_24) — never at a doubled ₹4L.
  // #239: a shared loan's shares are `jointShareFor` (complementary; 3+ adults equal 1/n), so the
  // claims across all returns sum to the interest paid. A loan owned by a minor or an unknown id is
  // a moved house-property LOSS — claimed by nobody, the same rule as a moved let-out loss (round 6).
  // The per-assessee self-occupied cap is ₹2L over ALL their loans together, not ₹2L per loan.
  const isAdultId = (id: string) => household.members.some((m) => m.id === id && isAdultRole(m.role));
  let section24 = 0;
  for (const l of household.liabilities) {
    if (l.type !== "HomeLoan") continue;
    const isJoint = l.ownerId === JOINT_DEDUCTION_OWNER;
    if (!isJoint && !isAdultId(l.ownerId)) continue;
    const paymentShare =
      isJoint || l.isSharedWithSpouse
        ? jointShare
        : l.ownerId === memberId
          ? 1
          : 0;
    if (paymentShare === 0) continue;
    rowShares[`loan:${l.id}`] = paymentShare;
    section24 += estimateAnnualInterest(l) * paymentShare;
  }
  // Whole rupees, rounded DOWN: a split share never claims a fraction more than was paid.
  section24 = Math.floor(Math.min(LIMIT_SECTION_24, section24));

  const rest = deriveDeductions(
    {
      ...household,
      members: member ? [member] : [],
      investments,
      liabilities: [], // §24 computed above, independently — see doc comment
      insurance,
    },
    options,
  );

  return {
    ...rest,
    rowShares,
    section24,
    totalDeductions: rest.section80C + rest.section80CCD1B + rest.section80D + section24,
  };
}

/**
 * Sum the user's claimable deductions across all current data sources.
 * Used by the /tax-planning surface (Stage J) to replace the hardcoded
 * estimate with the real number.
 *
 * The function is intentionally conservative — caps at statutory limits
 * (audit Entry #12 A12.3 prevents over-claiming).
 */
export function deriveDeductions(
  household: Household,
  options: DeriveDeductionsOptions = {},
): DeductionBreakdown {
  const investments = household.investments;
  const liabilities = household.liabilities;
  const insurance = household.insurance;

  // ---- 80C ----
  const epfAnnual = ownPfAnnual(investments, household.members);
  const ppfAnnual = sumAnnual(investments, "PPF");
  const elssAnnual = elssSIPAnnual(investments);
  const lifePremium = sumLifePremium(insurance);
  const section80C = Math.min(
    LIMIT_80C,
    epfAnnual + ppfAnnual + elssAnnual + lifePremium,
  );

  // ---- 80CCD(1B) — NPS Tier-I additional, above 80C ----
  const npsAnnual = sumAnnual(investments, "NPS");
  const section80CCD1B = Math.min(LIMIT_80CCD_1B, npsAnnual);

  // ---- 80CCD(2) — employer NPS contribution (gh-issue #2 findings #1/#2) ----
  // The actual employer NPS contribution entered per member (Member.salary.employerNpsAnnual),
  // summed across the household. Deductible under BOTH regimes, so it is reported here but
  // applied SEPARATELY by computeTax (via its `employerNps` arg) and is intentionally kept
  // OUT of totalDeductions below to avoid double-counting in the old regime.
  const section80CCD2 = household.members.reduce(
    (s, m) => s + (m.salary?.employerNpsAnnual ?? 0),
    0,
  );
  // Basic-salary total feeds the regime-aware 80CCD(2) cap in computeTax (gh-issue #3). gh #218
  // PR B: basic is the ONE resolved base — an unrecorded basic used to read 0 here, which LEFT
  // THE CAP OFF entirely (computeTax only caps when basic > 0), an optimistic deduction. The cap
  // reads `basicForNpsCap` (40%-of-CTC fallback), not the EPF 50% base: lower basic, lower cap.
  const employerNpsBasicTotal = household.members.reduce(
    (s, m) => s + basicForNpsCap(m.salary),
    0,
  );
  // Per-member {nps, basic} for the per-member 80CCD(2) cap (gh-issue #4).
  const employerNpsByMember = household.members
    .map((m) => ({
      nps: m.salary?.employerNpsAnnual ?? 0,
      basic: basicForNpsCap(m.salary),
      sector: m.salary?.employerSector ?? "private", // govt → 14% OLD ceiling (gh-issue #4)
    }))
    .filter((e) => e.nps > 0 || e.basic > 0);

  // ---- 80D — health insurance ----
  const healthSelfPremium = sumHealthPremium(insurance, "self", household.members);
  const healthParentsPremium = sumHealthPremium(insurance, "parents", household.members);
  // Senior status: honour an explicit option, else auto-detect from member age — a parent ≥ 60
  // qualifies for the ₹50k senior 80D cap (gh-issue #6; callers don't pass the flag today, so
  // seniors were silently under-claiming the ₹25k cap). `?? ` keeps an explicit `false` honoured.
  const asOfDate = options.asOfDate ?? todayIsoLocal();
  const hasSeniorParents =
    options.hasSeniorParents ??
    household.members.filter(isParentMember).some((m) => memberIsSenior(m, asOfDate));
  const cap80Dself = options.isSelfSenior ? LIMIT_80D_SENIOR_SELF : LIMIT_80D_SELF;
  const cap80Dparents = hasSeniorParents ? LIMIT_80D_SENIOR_PARENTS : LIMIT_80D_PARENTS;
  const section80D =
    Math.min(cap80Dself, healthSelfPremium) +
    Math.min(cap80Dparents, healthParentsPremium);

  // ---- Sec 24 — home loan interest (audit Entry #23; NISM-XV ruling gh-issue #2 #3) ----
  // Each co-borrower can claim ₹2L on their interest share, but only members whose
  // income is in THIS household's computation should contribute to this return's
  // deduction. So the cap doubles to ₹4L only when ≥2 co-borrowers are TRACKED
  // household members; a single filer on a joint loan whose spouse is not tracked
  // claims only their own ₹2L share (not the spouse's).
  const memberIds = new Set(
    options.coBorrowerTrackedMemberIds ?? household.members.map((m) => m.id),
  );
  let section24 = 0;
  for (const l of liabilities) {
    if (l.type !== "HomeLoan") continue;
    const annualInterest = estimateAnnualInterest(l);
    const coBorrowers = l.coBorrowers ?? [];
    const trackedCoBorrowers = new Set(coBorrowers.filter((id) => memberIds.has(id)));
    const multiplier = trackedCoBorrowers.size >= 2 ? 2 : 1;
    section24 += Math.min(LIMIT_SECTION_24 * multiplier, annualInterest);
  }

  return {
    section80C,
    section80CCD1B,
    section80CCD2,
    employerNpsBasicTotal,
    employerNpsByMember,
    section80D,
    section24,
    // 80CCD(2) is deliberately excluded — it applies in both regimes and is passed to
    // computeTax separately as `employerNps` (gh-issue #2). Folding it in would double-count.
    totalDeductions: section80C + section80CCD1B + section80D + section24,
  };
}

// ---------- Marginal-relief detection (audit Entry #13 A13.1) ----------

/**
 * The FY 2025-26+ new-regime rebate-cliff band. Income up to ₹12L gets
 * full rebate (zero tax); income just above ₹12L can pay MORE tax than
 * the increase in income — the "rebate cliff". Marginal relief is built
 * into the tax engine to soften this; this detector identifies when a
 * user is INSIDE the band so the UI can render the warning chip.
 *
 * The band spans ₹12,00,001 → ₹12,70,588. The upper bound is the exact point
 * where new-regime marginal relief stops being needed: tax at ₹12L taxable is
 * ₹60,000 (5% of 4–8L + 10% of 8–12L) and the marginal slab above ₹12L is 15%,
 * so relief applies until 60,000 + 0.15·d = d ⇒ d = 60,000/0.85 = ₹70,588 over
 * ₹12L (gh-issue #2 finding #4 — was previously an approximate ₹12,75,000).
 */
export const MARGINAL_RELIEF_BAND_FY_2025_26 = {
  fy: "2025-26",
  lower: 1_200_001,
  upper: 1_270_588,
} as const;

// FY 2026-27 new-regime slabs are modelled identically to 2025-26, so the
// marginal-relief crossover is the same ₹12,70,588.
export const MARGINAL_RELIEF_BAND_FY_2026_27 = {
  fy: "2026-27",
  lower: 1_200_001,
  upper: 1_270_588,
} as const;

/**
 * Returns true when the taxable income (post-deductions) falls in the
 * marginal-relief band for the given FY. Currently active for FY 2025-26
 * and FY 2026-27. Earlier FYs return false (no marginal relief existed).
 */
export function isInMarginalReliefBand(taxableIncome: number, fy: string): boolean {
  const band = bandForFY(fy);
  if (!band) return false;
  return taxableIncome >= band.lower && taxableIncome <= band.upper;
}

/**
 * Suggested mitigation strategies when in the marginal-relief band
 * (audit Entry #13 A13.4). Returns the actionable text the Dashboard
 * surfaces.
 */
export function marginalReliefMitigations(taxableIncome: number, fy: string): string[] {
  if (!isInMarginalReliefBand(taxableIncome, fy)) return [];
  const band = bandForFY(fy);
  if (!band) return [];
  const overshoot = taxableIncome - 1_200_000;
  return [
    `Your taxable income is ₹${(overshoot / 100000).toFixed(2)}L above the ₹12L rebate threshold — you sit in the marginal-relief band.`,
    `In the new regime 80C, NPS top-ups and HRA do not count. What still does is your employer's NPS contribution under 80CCD(2): ask for ₹${(overshoot / 100000).toFixed(2)}L of your pay to go there (up to 14% of basic), if your employer offers it.`,
  ];
}

function bandForFY(fy: string) {
  if (fy === MARGINAL_RELIEF_BAND_FY_2025_26.fy) return MARGINAL_RELIEF_BAND_FY_2025_26;
  if (fy === MARGINAL_RELIEF_BAND_FY_2026_27.fy) return MARGINAL_RELIEF_BAND_FY_2026_27;
  return null;
}

// ---------- Helpers ----------

function sumAnnual(investments: Investment[], type: Investment["type"]): number {
  return investments
    .filter((i) => i.type === type)
    .reduce((s, i) => s + (i.monthlyContribution ?? 0) * 12, 0);
}

/**
 * The part of each EPF row that the employee pays (PF plus VPF). The row carries the employer's
 * share too, which is not the employee's 80C. A row with no salary behind it is taken as half
 * each, the statutory split; a row labelled as VPF alone is all the employee's.
 */
function ownPfAnnual(investments: Investment[], members: Member[]): number {
  const total = investments
    .filter((i) => i.type === "EPF_VPF")
    .reduce((sum, i) => {
      const label = i.label ?? "";
      if (/vpf/i.test(label) && !/epf/i.test(label)) return sum + (i.monthlyContribution ?? 0) * 12;
      const salary = members.find((m) => m.id === i.ownerId)?.salary;
      // "No PF" switched on in a draft salary, before the saved row is removed.
      if (salary?.hasEpf === false && i.autoFlowSource) return sum;
      const pf = statutoryPfFor(salary);
      const own = pf.employeePF + pf.vpf;
      const share = own > 0 ? own / (own + pf.employerPF) : 0.5;
      return sum + (i.monthlyContribution ?? 0) * 12 * share;
    }, 0);
  return Math.round(total);
}

/** Only a fund the user has named as tax-saving counts: most SIPs are not ELSS. */
function elssSIPAnnual(investments: Investment[]): number {
  return investments
    .filter((i) => i.type === "MutualFunds" && /elss|tax[\s-]*sav/i.test(i.label ?? ""))
    .reduce((s, i) => s + (i.monthlyContribution ?? 0) * 12, 0);
}

function sumLifePremium(insurance: InsurancePolicy[]): number {
  return insurance
    .filter((p) => p.type === "Life")
    .reduce((s, p) => s + p.annualPremium, 0);
}

/** A household member whose free-text `relation` marks them a parent (seeds use "Father"/"Mother"). */
function isParentMember(m: Member): boolean {
  return /\b(parent|father|mother|dad|mom)\b/i.test(m.relation ?? "");
}

/** ≥ 60 by DOB → senior-citizen 80D limits. Missing DOB → not senior (safe default). */
function memberIsSenior(m: Member, asOfDate: string): boolean {
  return m.dateOfBirth ? ageAsOf(m.dateOfBirth, asOfDate) >= 60 : false;
}

function sumHealthPremium(
  insurance: InsurancePolicy[],
  scope: "self" | "parents",
  members: Member[],
): number {
  // 80D has two independent buckets: self+family and parents. A Health policy is a
  // "parents" policy when its insuredPersonId maps to a member whose relation is a parent
  // (gh-issue #6 — this bucket previously returned 0, dropping a legitimate deduction).
  const parentIds = new Set(members.filter(isParentMember).map((m) => m.id));
  const isParentPolicy = (p: InsurancePolicy) => parentIds.has(p.insuredPersonId);
  return insurance
    .filter((p) => p.type === "Health")
    .filter((p) => (scope === "parents" ? isParentPolicy(p) : !isParentPolicy(p)))
    .reduce((s, p) => s + p.annualPremium, 0);
}

function estimateAnnualInterest(liability: Liability): number {
  // Pre-EMI / simple-interest approximation; the per-month split between
  // principal and interest in a real amortization schedule varies over
  // the loan life. For Sec 24 surfacing this approximation is acceptable
  // — the user can override on /preferences if needed.
  return liability.outstandingBalance * (liability.interestRate / 100);
}

export interface EarnerTaxCard {
  name: string;
  gross: number;
  tax: number;
  takeHome: number;
  effRate: number;
  rec: "OLD" | "NEW";
}

/**
 * gh-issue #157: the tax-planning per-earner card computation, extracted out of
 * `tax-planning/Index.vue`'s `perEarner` computed so a behaviour spec can call the SAME
 * function the screen renders from (previously the logic was inline in the .vue with no
 * importable seam). Sector-aware via `singleEarnerNpsArgs` — a government earner's employer
 * NPS is capped at 14% of basic on the OLD regime, matching the headline `derive()` /
 * `computeIndividualFire()` path instead of the private-only scalar fallback.
 */
export function computeEarnerTaxCard(
  member: Member,
  fy: string,
  totalDeductionsForOld: number,
  effectiveRegime: "OLD" | "NEW",
  /**
   * gh #218 — the earner's annual PF outflow, read from their EPF_VPF rows by the caller
   * (`pfFromInvestmentRows(household, member.id)`). Optional so the many existing callers that
   * only want the tax half keep compiling; absent ⇒ no PF is deducted, which is the honest
   * answer for an earner with no EPF row.
   */
  annualPf = 0,
): EarnerTaxCard {
  const gross = member.salary?.annualCTC ?? 0;
  const earnerNps = member.salary?.employerNpsAnnual ?? 0;
  const earnerBasic = basicForNpsCap(member.salary);
  const earnerNpsArgs = singleEarnerNpsArgs(earnerNps, earnerBasic, member.salary?.employerSector ?? "private");
  const earnerOld = computeTax({
    grossIncome: gross,
    regime: "OLD",
    fy,
    deductions: totalDeductionsForOld,
    ...earnerNpsArgs,
  });
  const earnerNew = computeTax({ grossIncome: gross, regime: "NEW", fy, ...earnerNpsArgs });
  const rec: "OLD" | "NEW" = earnerOld.totalTax <= earnerNew.totalTax ? "OLD" : "NEW";
  const active = effectiveRegime === "OLD" ? earnerOld : earnerNew;
  return {
    name: member.name || "Earner",
    gross,
    tax: active.totalTax,
    // gh #218 — the card's cash figure is net of the PF this earner's own EPF_VPF row already
    // carries (passed in by the caller) plus professional tax, from the ONE helper the dashboard
    // headline uses (`salary-cash.ts`). `gross - tax` overstated a salaried earner's bank credit
    // by the whole PF block.
    takeHome: netCashSalary({
      annualCTC: gross,
      annualPf,
      annualEmployerNps: employerNpsOf([member]),
      annualTax: active.totalTax,
      professionalTax: gross > 0 ? PROFESSIONAL_TAX_ANNUAL_PER_EARNER : 0,
    }).annual,
    effRate: gross > 0 ? (active.totalTax / gross) * 100 : 0,
    rec,
  };
}

/**
 * gh-issue #222: the ONE derivation behind any "preview this earner's take-home" surface
 * (today: EarnerSalaryForm.vue's take-home strip). Callers previously hardcoded
 * `oldDed = 175000` for the old-regime deduction instead of this earner's REAL deductions
 * (80C/80CCD(1B)/80D/§24 from their own investments/liabilities/insurance) — the same
 * ₹1.75L-flat mistake `tax-planning/Index.vue`'s per-earner table stopped making in gh-issue
 * #201/#157. That let the salary-form preview's regime pick AND take-home disagree with the
 * tax-planning page's per-earner card for the exact same person on the exact same data.
 *
 * This helper is a thin, member-scoped wrapper around `computeEarnerTaxCard` — the SAME
 * function the tax-planning page's per-earner table calls — so there is one derivation, not
 * two. Regime is AUTO-recommended (cheaper of OLD/NEW for this earner), matching what the
 * salary-form preview showed before (it always used `recommendRegime`, never a page-level
 * regime override).
 *
 * `draftSalary` lets a caller preview an UNSAVED edit (e.g. a CTC the user just typed but
 * has not saved yet) without writing it to the store first — merged onto the member's
 * current `salary` before deriving deductions/tax, exactly as EarnerSalaryForm.vue's local
 * `editing` draft state works today.
 */
export function previewEarnerTakeHome(
  household: Household,
  member: Member,
  fy: string,
  draftSalary?: Partial<NonNullable<Member["salary"]>>,
  /** #204: same household split the headline/card paths use; defaults to 50 (the persona default,
   * matching `individual-fire.ts`/`useFireDerive.ts`'s own `?? 50` fallback) when omitted. */
  householdSplitPercent = 50,
): EarnerTaxCard | null {
  const effectiveMember: Member = draftSalary
    ? {
        ...member,
        salary: { annualCTC: 0, hikePercent: 0, ...member.salary, ...draftSalary },
      }
    : member;
  const gross = effectiveMember.salary?.annualCTC ?? 0;
  if (!gross) return null;

  // #204: own-owned (100%) + Joint-owned (× split) attribution — the SAME convention as
  // `individual-fire.ts`'s headline path and `tax-planning/Index.vue`'s `perEarner` card, via the
  // one shared `deductionsForMember` builder. `effectiveMember` swapped in so a draft salary edit
  // (employer NPS %, basic %) still reaches the member the deductions are scoped to.
  const earnerDeductions = deductionsForMember(
    { ...household, members: household.members.map((m) => (m.id === effectiveMember.id ? effectiveMember : m)) },
    effectiveMember.id,
    householdSplitPercent,
    { asOfDate: todayIsoLocal() },
  );
  // #223 — a draft `hasEpf:false` must zero the preview's PF even though the member's real EPF
  // row still exists (it is only removed by `autoFlowSalaryToEPF` on SAVE, via `updateMember`).
  // Without this, previewing "switch EPF off" would keep showing the old PF-reduced take-home
  // until after save — the opposite of what the toggle is for.
  const annualPf =
    effectiveMember.salary?.hasEpf === false ? 0 : pfFromRows(household.investments, effectiveMember.id);

  // Peek at the AUTO-recommended regime first (independent of the `effectiveRegime` arg),
  // then re-call with that regime so the returned tax/takeHome/effRate are the ACTIVE figures
  // for the cheaper regime — matching the AUTO mode the preview always used.
  const peek = computeEarnerTaxCard(effectiveMember, fy, earnerDeductions.totalDeductions, "OLD", annualPf);
  return computeEarnerTaxCard(effectiveMember, fy, earnerDeductions.totalDeductions, peek.rec, annualPf);
}

// ---------------------------------------------------------------------------
// #87 — PER-ASSESSEE household tax (India taxes each adult separately)
// ---------------------------------------------------------------------------

/** One adult's own tax return, as this household's tax is actually filed. */
export interface AssesseeTax {
  memberId: string;
  name: string;
  /** This adult's own taxable gross: own salary CTC + own/Joint-split other-taxable + business
   * share + their own share of each let-out property's §24a/§24b net (§71-capped on THIS return). */
  grossIncome: number;
  /** #87 round 5: the gross under each regime; they differ only in house property. OLD sets a
   * let-out loss off against other heads (§71, capped ₹2L); NEW floors it at 0 (§115BAC(2)).
   * `grossIncome` is the one for `regime`. */
  oldGrossIncome: number;
  newGrossIncome: number;
  /** This adult's own OLD-regime deduction bundle (`deductionsForMember`). */
  deductions: number;
  /** This adult's own per-member 80CCD(2) basis (`deductionsForMember`). */
  employerNpsByMember: DeductionBreakdown["employerNpsByMember"];
  /** Draws a salary — the only condition for the salaried standard deduction. */
  isSalaried: boolean;
  /** #239: this adult's own salary — the standard deduction is capped at it. */
  salaryIncome: number;
  /** #239: the part of the gross moved in from non-earners / minors (≥ 0, same under both
   * regimes). Added AFTER this adult's own taxable is floored at 0 — never absorbed by their own
   * leftover deductions or losses. */
  movedInIncome: number;
  /** #239: the age the OLD-regime exemption is read at — the youngest of this adult and everyone
   * whose income moved in (equals `age` when nothing moved in). */
  exemptionAge: number;
  /** The cheaper of `oldTax` / `newTax` — each adult picks their own regime. */
  regime: "OLD" | "NEW";
  tax: number;
  /** This adult's tax were they to file under each regime (the per-person comparison). */
  oldTax: number;
  newTax: number;
  taxableIncome: number;
  /** Age on the pinned reference date — drives the OLD-regime senior basic-exemption variant. */
  age: number;
  /** #87 round 4 — this return's attributed amount of each income row (`inc:`/`biz:` + row id;
   * a rental is its post-§24 net, before the §71 cap). Σ over returns == the row. */
  incomeRows: Record<string, number>;
  /** #87 round 4 — this return's claimed share of each deduction row (`deductionsForMember`'s
   * `rowShares`). Σ over returns ≤ 1; a non-earner's own rows are claimed by nobody. */
  deductionRows: Record<string, number>;
}

export interface PerAssesseeHouseholdTax {
  /** Σ over assessees of that adult's own tax — the household's real annual income tax. */
  totalTax: number;
  perAssessee: AssesseeTax[];
  /** #239: the returns under a FORCED regime view. A minor's clubbing parent is chosen per view
   * (the one giving the higher household tax in that view), so these can differ from `perAssessee`
   * (the AUTO view). Read through `assesseesForView`. */
  perAssesseeForView: { OLD: AssesseeTax[]; NEW: AssesseeTax[] };
  /** The assessee whose slab rate drives household marginal-rate-sensitive math (largest gross). */
  marginalAssessee: AssesseeTax | null;
  /** #87 round 4 — non-earning adults and minors whose income is counted on an earner's return
   * (the "<Name>'s income is counted on <Earner>'s return" footnote). Empty when nobody earns. */
  attributedNonEarners: {
    memberId: string;
    name: string;
    toMemberId: string;
    toName: string;
    /** #87 round 5: this non-earner's own net house-property LOSS, claimed by nobody (0 if none). */
    droppedHouseLoss: number;
  }[];
  /** #239: the footnote under a FORCED view (its own minor-clubbing choice). Read through
   * `attributedNonEarnersForView`. */
  attributedNonEarnersForView: {
    OLD: PerAssesseeHouseholdTax["attributedNonEarners"];
    NEW: PerAssesseeHouseholdTax["attributedNonEarners"];
  };
}

export interface PerAssesseeScope {
  /** The members in scope (any role), household member-array order. Adults among them file. */
  members: Member[];
  /** The businesses visible to this scope. */
  businesses: Household["businesses"];
  /** The other-income rows visible to this scope (rentals included — collapsed per owner here). */
  otherIncome: OtherIncomeLine[];
}

/**
 * #87 — the household's annual income tax as INDIA actually levies it: the SUM of each adult's own
 * tax on their own income, each adult claiming their own deductions and picking their own cheaper
 * regime. It replaces a single pooled `computeTax` over `Σ income` with one `computeTax` per
 * assessee (pooling overstated a dual-earner household's tax by ₹2.5L–₹6.4L on the seeds).
 *
 * WHO FILES (#87 round 1, CRITICAL): every in-scope ADULT with any attributed taxable income — not
 * only "earners" (salary / operated business). A retired, post-FIRE or capital-income-only adult
 * still owes tax on rent, interest, dividends and business share; building the list from earners
 * alone made a zero-earner household's tax ₹0. Earners always file (even at ₹0). When nobody has
 * any income the anchor adult still files a ₹0 return, so the list is never empty.
 *
 * ATTRIBUTION — one rule for every row, so each row's shares sum to exactly the row:
 *   - salary          → the adult's own `salary.annualCTC` (100%).
 *   - owned row       → `ownerId` === an in-scope adult: 100% theirs.
 *   - Joint row       → `jointShareFor` (the #204 complementary split, shared with
 *                       `deductionsForMember`): sums to 1 across the household's adults.
 *   - NON-EARNER      → (round 4, owner rule 2026-10-10) when at least one adult earns, every
 *                       non-earning adult's share goes to the earner with the highest own gross
 *                       (`nonEarnerAttribution`); relation labels are never read; that adult does not
 *                       file and their own deduction rows are claimed by nobody. Tax can only go UP
 *                       versus each adult filing alone (fast-check property, spec-locked).
 *   - UNOWNED row     → an owner that is not an in-scope adult (unknown id, or a minor — §64(1A))
 *                       goes 100% to that target earner, or (nobody earns) the ANCHOR adult. Never
 *                       dropped — dropping would make income vanish from tax while still counting
 *                       as cash.
 *   The row rule itself is `incomeRowShares` (exported; the per-row conservation law is spec-locked
 *   against the returns' own `incomeRows` / `deductionRows`).
 *   - business        → `annualProfit × sharePercent` by the same owner rule.
 *   - let-out rental  → rent, municipal tax, the §24(a) 30% and the §24(b) interest ALL follow the
 *                       SAME owner share as the rent (round-1 CRITICAL: the relief used to be split
 *                       by the Joint share even for a one-owner property). Round 6: each PERSON's
 *                       result (own rows + own Joint share; a minor is their own person) is computed
 *                       separately. A filer's own result is §71-capped (OLD, ₹2L set-off) or floored
 *                       at 0 (NEW); a result moved in from a non-earner or minor adds max(0, result)
 *                       on top, so a moved profit never absorbs the filer's loss and a moved loss is
 *                       claimed by nobody (`droppedHouseLoss`).
 *   - deductions      → `deductionsForMember` (the #204 helper).
 *   - standard ded.   → only for an adult who draws a salary (`isSalaried`).
 */
export function perAssesseeHouseholdTax(
  household: Household,
  scope: PerAssesseeScope,
  fy: string,
  householdSplitPercent: number,
  asOf: Date,
): PerAssesseeHouseholdTax {
  const adults = scope.members.filter((m) => isAdultRole(m.role));
  const householdAnchor = jointAnchorMemberId(household);
  const anchorId = adults.some((m) => m.id === householdAnchor) ? householdAnchor : adults[0]?.id;
  const asOfIso = todayIsoLocal(asOf);

  // `clubOnId`: who carries a minor's (§64(1A)) or unknown owner's rows when nobody earns.
  const attributeReturns = (attribution: NonEarnerAttribution, clubOnId = anchorId) => {
    const memo = () => {
      const cache = new Map<string, Map<string, number>>();
      return (ownerId: string): Map<string, number> => {
        let shares = cache.get(ownerId);
        if (!shares) {
          shares = incomeRowShares(household, adults, clubOnId, ownerId, householdSplitPercent, attribution);
          cache.set(ownerId, shares);
        }
        return shares;
      };
    };
    const sharesOf = memo();
    // Round 6: house property is composed PER ORIGIN PERSON, never netted across people. Each
    // person's own let-out result (own rows + own Joint share; a minor's or unknown owner's rows are
    // their own person) is computed first. The filer keeps their OWN result under the regime's rule
    // (OLD §71 capped set-off, NEW floored at 0); a result moved in from anyone else (non-earner,
    // minor) adds only max(0, result) on top. A moved loss is claimed by nobody.
    const isAdult = (id: string) => adults.some((a) => a.id === id);
    const fallbackId = clubOnId ?? attribution.targetId;
    const rentalOrigins = (ownerId: string): [string, number][] =>
      ownerId === JOINT_DEDUCTION_OWNER
        ? adults.map((a) => [a.id, jointShareFor(household, a.id, householdSplitPercent)])
        : isAdult(ownerId) || (!attribution.ownRowsOnly && fallbackId)
          ? [[ownerId, 1]]
          : [];
    const destinationOf = (origin: string): string | undefined =>
      isAdult(origin)
        ? attribution.targetId && attribution.nonEarnerIds.has(origin)
          ? attribution.targetId
          : origin
        : fallbackId;
    const ownHouseProperty = new Map<string, number>();
    for (const o of scope.otherIncome) {
      if (o.type !== "Rental" || o.isTaxExempt) continue;
      for (const [id, w] of rentalOrigins(o.ownerId)) {
        if (w === 0) continue;
        ownHouseProperty.set(id, (ownHouseProperty.get(id) ?? 0) + w * rentalNetOf(o));
      }
    }
    const lossDropped = (id: string) =>
      destinationOf(id) !== id && (ownHouseProperty.get(id) ?? 0) < 0;
    const rows = adults.map((member) => {
      const weightOf = (ownerId: string): number => sharesOf(ownerId).get(member.id) ?? 0;
      const incomeRows: Record<string, number> = {};
      const salary = member.salary?.annualCTC ?? 0;
      let otherTaxable = 0;
      let hasIncome = salary > 0;
      // #239 class 4: split this return's non-house-property heads into OWN and MOVED-IN (by origin
      // person, the same origins as house property). A moved-in origin adds max(0, its result).
      let ownHeads = salary;
      const movedHeadsByOrigin = new Map<string, number>();
      const movedOrigins = new Set<string>();
      const splitHeads = (ownerId: string, amount: number) => {
        for (const [origin, w] of rentalOrigins(ownerId)) {
          if (w === 0 || destinationOf(origin) !== member.id) continue;
          if (origin === member.id) ownHeads += w * amount;
          else movedHeadsByOrigin.set(origin, (movedHeadsByOrigin.get(origin) ?? 0) + w * amount);
        }
      };
      for (const o of scope.otherIncome) {
        if (o.isTaxExempt) continue;
        const annual = toAnnual({ amount: o.amount, period: o.frequency });
        if (o.type === "Rental") {
          let part = 0;
          let carried = false;
          for (const [origin, w] of rentalOrigins(o.ownerId)) {
            if (w === 0 || destinationOf(origin) !== member.id || lossDropped(origin)) continue;
            carried = true;
            part += w * rentalNetOf(o);
          }
          if (!carried) continue;
          if (annual !== 0) hasIncome = true;
          incomeRows[`inc:${o.id}`] = part;
          continue;
        }
        const w = weightOf(o.ownerId);
        if (w === 0) continue;
        if (annual !== 0) hasIncome = true;
        incomeRows[`inc:${o.id}`] = annual * w;
        otherTaxable += annual * w;
        splitHeads(o.ownerId, annual);
      }
      // Own result under each regime's rule, then every moved-in person's non-negative result.
      const ownHp = destinationOf(member.id) === member.id ? (ownHouseProperty.get(member.id) ?? 0) : 0;
      let movedInHp = 0;
      for (const [origin, net] of ownHouseProperty) {
        if (origin !== member.id && destinationOf(origin) === member.id && net > 0) {
          movedInHp += net;
          movedOrigins.add(origin);
        }
      }
      let businessShare = 0;
      for (const b of scope.businesses) {
        const w = weightOf(b.ownerId);
        if (w === 0) continue;
        const profit = toAnnual({ amount: b.annualProfit, period: b.frequency }) * (b.sharePercent / 100);
        const share = profit * w;
        splitHeads(b.ownerId, profit);
        if (share !== 0) hasIncome = true;
        incomeRows[`biz:${b.id}`] = share;
        businessShare += share;
      }
      const oldHouseProperty = Math.round(
        (ownHp >= 0 ? ownHp : -Math.min(-ownHp, SEC_71_HP_LOSS_SETOFF_CAP)) + movedInHp,
      );
      const newHouseProperty = Math.round(Math.max(0, ownHp) + movedInHp);
      const otherHeads = salary + otherTaxable + businessShare;
      const grossIncome = otherHeads + oldHouseProperty;
      const newGrossIncome = otherHeads + newHouseProperty;
      const files =
        !attribution.nonEarnerIds.has(member.id) &&
        (hasIncome || isEarningMember(member, household.businesses));
      let movedHeads = 0;
      for (const [origin, v] of movedHeadsByOrigin) {
        if (v <= 0) continue;
        movedHeads += v;
        movedOrigins.add(origin);
      }
      const movedIn = movedHeads + movedInHp;
      return {
        member,
        grossIncome,
        newGrossIncome,
        salary,
        files,
        incomeRows,
        ownHeads,
        ownHp,
        movedHeads,
        movedInHp,
        movedIn,
        movedOrigins,
      };
    });
    return { rows, ownHouseProperty, lossDropped };
  };

  // Pass 1: each adult's OWN gross (no attribution) picks the target earner; pass 2 attributes.
  const own = attributeReturns(OWN_ROWS_ONLY).rows;
  const ownGross = (id: string | undefined) => own.find((r) => r.member.id === id)?.grossIncome ?? 0;
  const attribution = nonEarnerAttribution(household, adults, anchorId, ownGross);
  type ReturnRow = ReturnType<typeof attributeReturns>["rows"][number];
  const assessReturn = (row: ReturnRow): AssesseeTax => {
    const { member, salary, incomeRows, ownHeads, ownHp, movedHeads, movedInHp, movedIn } = row;
    const deductions = deductionsForMember(household, member.id, householdSplitPercent, {
      asOfDate: asOfIso,
    });
    // #239: OLD regime — the TOTAL house-property loss set off against other heads is ₹2L per
    // assessee: self-occupied §24(b) interest (inside `deductions`) plus the own let-out loss
    // together, never ₹2L each. House property (own + moved-in) is rounded ONCE, as a sum.
    const letOutLossRoom = Math.max(0, SEC_71_HP_LOSS_SETOFF_CAP - deductions.section24);
    const grossIncome =
      ownHeads + movedHeads + Math.round((ownHp >= 0 ? ownHp : -Math.min(-ownHp, letOutLossRoom)) + movedInHp);
    const newGrossIncome = ownHeads + movedHeads + Math.round(Math.max(0, ownHp) + movedInHp);
    const isSalaried = salary > 0;
    const age = ageAsOf(member.dateOfBirth, asOfIso);
    // #239 class 5: moved-in income never rides a senior's higher OLD-regime exemption — the
    // return uses the YOUNGEST age among the filer and every person whose income moved in (an
    // unknown id counts as below 60). Tax can only go up versus each filing alone.
    const exemptionAge = Math.min(
      age,
      ...[...row.movedOrigins].map((id) => {
        const dob = household.members.find((m) => m.id === id)?.dateOfBirth;
        return dob ? ageAsOf(dob, asOfIso) : 0;
      }),
    );
    const taxArgs = {
      fy,
      deductions: deductions.totalDeductions,
      employerNpsByMember: deductions.employerNpsByMember,
      taxpayerAge: exemptionAge,
      isSalaried,
      salaryIncome: salary,
      movedInIncome: movedIn,
    };
    const oldR = computeTax({ ...taxArgs, grossIncome, regime: "OLD" });
    const newR = computeTax({ ...taxArgs, grossIncome: newGrossIncome, regime: "NEW" });
    const regime: "OLD" | "NEW" = oldR.totalTax <= newR.totalTax ? "OLD" : "NEW";
    const chosen = regime === "OLD" ? oldR : newR;
    return {
      memberId: member.id,
      name: member.name || "Adult",
      grossIncome: regime === "OLD" ? grossIncome : newGrossIncome,
      oldGrossIncome: grossIncome,
      newGrossIncome,
      deductions: deductions.totalDeductions,
      employerNpsByMember: deductions.employerNpsByMember,
      isSalaried,
      salaryIncome: salary,
      movedInIncome: movedIn,
      exemptionAge,
      regime,
      tax: chosen.totalTax,
      oldTax: oldR.totalTax,
      newTax: newR.totalTax,
      taxableIncome: chosen.taxableIncome,
      age,
      incomeRows,
      deductionRows: deductions.rowShares,
    };
  };
  const assess = (clubOn: string | undefined) => {
    const attributed = attributeReturns(attribution, clubOn);
    let filers = attributed.rows.filter((r) => r.files);
    if (filers.length === 0) filers = attributed.rows.filter((r) => r.member.id === anchorId);
    const perAssessee = filers.map(assessReturn);
    return { attributed, perAssessee, totalTax: perAssessee.reduce((s, a) => s + a.tax, 0) };
  };

  // #239 (orchestrator decision, SPEC CHANGE to D-2026-10-10-01), §64(1A): a minor's (or unknown
  // owner's) income is clubbed on whichever filing adult gives the HIGHER household tax — every
  // candidate is evaluated; ties: the anchor. By construction this is never below the statutory
  // "parent with the higher total income" choice.
  const isAdultOwner = (id: string) => id === JOINT_DEDUCTION_OWNER || adults.some((a) => a.id === id);
  const needsClubbing =
    scope.otherIncome.some((o) => !o.isTaxExempt && !isAdultOwner(o.ownerId)) ||
    scope.businesses.some((b) => !isAdultOwner(b.ownerId));
  const candidates = needsClubbing
    ? adults.filter((a) => !attribution.nonEarnerIds.has(a.id)).map((a) => a.id)
    : [];
  // Each view (AUTO, forced OLD, forced NEW) picks its own clubbing parent — never reusing AUTO's.
  const firstId = anchorId && candidates.includes(anchorId) ? anchorId : (candidates[0] ?? anchorId);
  const options = [firstId, ...candidates.filter((id) => id !== firstId)].map((id) => ({ id, r: assess(id) }));
  const sumOf = (list: AssesseeTax[], f: (a: AssesseeTax) => number) => list.reduce((s, a) => s + f(a), 0);
  const bestFor = (f: (a: AssesseeTax) => number) =>
    options.reduce((best, o) => (sumOf(o.r.perAssessee, f) > sumOf(best.r.perAssessee, f) ? o : best));
  const autoPick = bestFor((a) => a.tax);
  const oldPick = bestFor((a) => a.oldTax);
  const newPick = bestFor((a) => a.newTax);
  const { perAssessee, totalTax } = autoPick.r;
  const perAssesseeForView = { OLD: oldPick.r.perAssessee, NEW: newPick.r.perAssessee };

  const target = adults.find((m) => m.id === attribution.targetId);
  const hasOwnIncomeRow = (id: string) =>
    scope.otherIncome.some(
      (o) =>
        o.ownerId === id && !o.isTaxExempt && toAnnual({ amount: o.amount, period: o.frequency }) !== 0,
    ) || scope.businesses.some((b) => b.ownerId === id && b.annualProfit !== 0);
  // #239: the footnote follows a view's OWN clubbing choice (`pick.id`), never AUTO's for every view.
  const footnoteFor = ({ id: clubOnId, r: { attributed } }: typeof autoPick) =>
    target
    ? [
        ...own
          .filter((r) => attribution.nonEarnerIds.has(r.member.id) && r.grossIncome !== 0)
          .map((r) => r.member),
        ...scope.members.filter((m) => !isAdultRole(m.role) && hasOwnIncomeRow(m.id)),
      ].map((m) => {
        // #239: a minor is clubbed on the higher-total-income filer, who need not be the target.
        const to = (!isAdultRole(m.role) && adults.find((a) => a.id === clubOnId)) || target;
        return {
          memberId: m.id,
          name: m.name || "Member",
          toMemberId: to.id,
          toName: to.name || "Adult",
          droppedHouseLoss: attributed.lossDropped(m.id)
            ? Math.round(-(attributed.ownHouseProperty.get(m.id) ?? 0))
            : 0,
        };
      })
    : [];

  // Marginal rate is a per-assessee notion; household-level marginal-rate consumers (the NPS
  // annuity post-tax offset, the EPF after-tax yield drag) read the LARGEST assessee's slab.
  const marginalAssessee =
    perAssessee.length === 0
      ? null
      : perAssessee.reduce((best, a) => (a.grossIncome > best.grossIncome ? a : best));
  const attributedNonEarners = footnoteFor(autoPick);
  const attributedNonEarnersForView = { OLD: footnoteFor(oldPick), NEW: footnoteFor(newPick) };
  return {
    totalTax,
    perAssessee,
    perAssesseeForView,
    marginalAssessee,
    attributedNonEarners,
    attributedNonEarnersForView,
  };
}
