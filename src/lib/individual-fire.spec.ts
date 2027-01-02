import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadRaviSeed } from "@/seeds/ravi";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadIyersSeed } from "@/seeds/iyers";
import { loadVermasSeed } from "@/seeds/vermas";
import { derive } from "@/lib/derive";
import { computeIndividualFire } from "@/lib/individual-fire";
import { resolveHouseholdBasket } from "@/lib/assumption-math";
import { deductionsForMember, LIMIT_SECTION_24 } from "@/lib/tax-deductions";
import { todayIsoLocal } from "@/lib/as-of-date";
import { pinClock } from "@/test-clock";

describe("computeIndividualFire (#81 Phase 2 — standalone per-adult FIRE)", () => {
  // Seed ages come from fixed birth dates and the bounds below were measured before
  // 28 December 2026, so pin the clock: otherwise a seed member's birthday fails the run.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    setActivePinia(createPinia());
  });
  afterEach(() => pinClock());

  function setup() {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a); // rohit + priya (adults) · aarav + meera (dependents)
    return { h, a };
  }

  it("returns null for a dependent or a missing member", () => {
    const { h, a } = setup();
    expect(computeIndividualFire(h.data, a.values, "aarav", "2025-26")).toBeNull();
    expect(computeIndividualFire(h.data, a.values, "ghost", "2025-26")).toBeNull();
  });

  it("produces a domain-SANE standalone FIRE for an earning adult", () => {
    const { h, a } = setup();
    const r = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    expect(r).not.toBeNull();
    // Sane bounds (rule 31): an affluent mid-30s earner's personal FIRE number is crores,
    // not negative / zero / absurd; the personal FIRE age is plausible (35..75), not 81/115.
    expect(r.individualFireNumber).toBeGreaterThan(1_00_00_000); // > ₹1 Cr
    expect(r.individualFireNumber).toBeLessThan(100_00_00_000); // < ₹100 Cr
    expect(r.attributableAnnualExpenses).toBeGreaterThan(0);
    expect(r.attributableCorpus).toBeGreaterThan(0);
    expect(Number.isFinite(r.yearsToIndividualFire)).toBe(true);
    expect(r.individualFireAge).toBeGreaterThanOrEqual(r.anchorAge);
    expect(r.individualFireAge).toBeLessThan(90);
  });

  it("gh #194 — a Solo member's zero-value-portfolio blend equals the household's (cross-screen coherence)", () => {
    // Ravi is Solo (one adult, no dependents) with an auto-flowed EPF line at `value: 0` plus a
    // SIP contribution line — exactly the class this bug hit: `corpusWeightOf`'s VALUE weights
    // total zero for this member, so before this fix `blendPortfolioReturn` fell through to ITS
    // OWN truly-empty debt default (individual-fire.ts had no contributionWeights to hand), while
    // `derive()`'s household path already resolved off the CONTRIBUTION mix (gh #194, 24f9c0a).
    // Since Ravi IS the whole household, the member-lens blended rate must equal the household's.
    const { h, a } = setup();
    loadRaviSeed(h, a);
    // Both on one date, as the app passes it: the age decides how many years the pots grow.
    const householdDerived = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26", asOfDate: "2025-04-01" });
    const memberId = h.data.members.find((m) => m.role === "ADULT")!.id;
    const member = computeIndividualFire(h.data, a.values, memberId, "2025-26", undefined, new Date(2025, 3, 1))!;
    expect(member).not.toBeNull();
    expect(member.nominalReturn).toBeCloseTo(householdDerived.blendedReturn, 9);
  });

  it("EXCLUDES ring-3 (dependents) costs from every adult's attributable expenses", () => {
    const { h, a } = setup();
    const before = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    // Add a large dependents-tagged cost — it must NOT raise any adult's attributable expenses.
    h.addRecurring({ label: "Kids international school", amount: 80000, frequency: "M", source: "manual", ownerId: "Dependents" });
    const after = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    expect(after.attributableAnnualExpenses).toBeCloseTo(before.attributableAnnualExpenses, 0);
    const priya = computeIndividualFire(h.data, a.values, "priya", "2025-26")!;
    // The household total expense DID rise by that ₹80k/mo, but neither adult's attributable did.
    const householdAnnualExpenses = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" }).annualExpensesToday;
    expect(householdAnnualExpenses).toBeGreaterThan(after.attributableAnnualExpenses + priya.attributableAnnualExpenses);
  });

  it("split % raises each adult's share of SHARED costs (monotonic)", () => {
    const { h, a } = setup();
    a.values.householdSplitPercent = 30;
    const lo = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    a.values.householdSplitPercent = 70;
    const hi = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    expect(hi.attributableAnnualExpenses).toBeGreaterThan(lo.attributableAnnualExpenses);
    expect(hi.attributableCorpus).toBeGreaterThanOrEqual(lo.attributableCorpus);
  });

  it("UNREACHABLE individual FIRE → Infinity age, never an absurd finite age (HIGH-1 rule-31 lock)", () => {
    const { h, a } = setup();
    // Force an unreachable-but-POSITIVE-savings adult: ~0 corpus, large own expenses, tiny surplus.
    // calculateYearsToTarget caps at 1200 months → returns 100.0 (finite); the helper must map that
    // to Infinity so the card shows "not within horizon", not "age 132".
    const rohit = h.data.members.find((m) => m.id === "rohit")!;
    rohit.salary = undefined; // no salary → income is the tiny exempt stream below
    h.data.businesses = []; // no business income either
    h.data.investments = []; // attributable corpus → 0
    h.data.expenses.avgMonthly = 0;
    h.data.expenses.recurring = [
      { id: "r1", label: "Rohit huge own cost", amount: 500000, frequency: "M", source: "manual", ownerId: "rohit" },
    ]; // ₹60L/yr, all his (ring 1)
    h.data.otherIncome = [
      // ₹60.06L/yr tax-exempt, his → savings ≈ ₹6k/yr (positive but minuscule vs a ~₹17 Cr target)
      { id: "o1", type: "Other", amount: 500500, frequency: "M", ownerId: "rohit", isTaxExempt: true } as never,
    ];
    const r = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    expect(r.attributableAnnualSavings).toBeGreaterThan(0); // positive savings (the HIGH-1 path)
    expect(r.attributableCorpus).toBe(0);
    expect(Number.isFinite(r.yearsToIndividualFire)).toBe(false); // unreachable → Infinity
    expect(Number.isFinite(r.individualFireAge)).toBe(false); // NOT a finite absurd age
  });

  it("gh #162 part 1 — carries the household healthcare corpus reservation (never bare base)", () => {
    // RCA: computeIndividualFire built the target as bare calculateFIRENumber(...) — no
    // healthcareCorpusReservationPercent — so every member-lensed surface was ~17% optimistic
    // vs the household path (derive.ts adds base × healthcareCorpusReservationPercent, default 20%).
    const { h, a } = setup();
    // A zero reservation reproduces the bare pre-fix base exactly (no double-count, no hidden
    // floor) — measure it directly rather than back-computing, to avoid rounding noise.
    h.data.healthcareCorpusReservationPercent = 0;
    const zero = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    const bareBase = zero.individualFireNumber;

    h.data.healthcareCorpusReservationPercent = 0.2; // explicit default, not implicit
    const withReservation = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    // The FIX must add the reservation on top of the base — never leave the bare base standing.
    expect(withReservation.individualFireNumber).toBeCloseTo(bareBase * 1.2, -2);
    expect(withReservation.individualFireNumber).toBeGreaterThan(bareBase);

    // Raising the household's reservation % must raise EVERY adult's individual target,
    // through the SAME shared calculateFireTarget helper the household path uses.
    h.data.healthcareCorpusReservationPercent = 0.3;
    const higher = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    expect(higher.individualFireNumber).toBeGreaterThan(withReservation.individualFireNumber);
    expect(higher.individualFireNumber).toBeCloseTo(bareBase * 1.3, -2);

    // The FIRE AGE must move LATER (or stay equal) as the target rises — never earlier.
    expect(higher.individualFireAge === Infinity || withReservation.individualFireAge === Infinity
      ? true
      : higher.individualFireAge >= withReservation.individualFireAge).toBe(true);
  });

  it("a member-OWNED expense lands fully in that adult, not split", () => {
    const { h, a } = setup();
    a.values.householdSplitPercent = 50;
    const before = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    h.addRecurring({ label: "Rohit's club", amount: 10000, frequency: "M", source: "manual", ownerId: "rohit" });
    const after = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    // Full ₹10k/mo × 12 = ₹1.2L added (ring-1, not halved).
    expect(after.attributableAnnualExpenses - before.attributableAnnualExpenses).toBeCloseTo(120000, 0);
    // And it does NOT touch Priya's attributable expenses.
    const priyaBeforeId = computeIndividualFire(h.data, a.values, "priya", "2025-26")!;
    expect(priyaBeforeId.attributableAnnualExpenses).not.toBeCloseTo(after.attributableAnnualExpenses, 0);
  });
  // ---- gh #162 part 2, §4.4 — the reservation-leg inflation asymmetry (T5) ----
  //
  // RCA: `derive.ts` grows the healthcare reservation leg at `healthcareInflation` (9%) on its own
  // schedule (`healthcareReservationNominalAt`) while this file grew the member's WHOLE target —
  // reservation included — at `resolveHouseholdBasket` (6.24%). Where healthcareInflation > basket
  // (the normal case) the member's reservation share rose SLOWER than the household's, so the
  // member target understated the household-grade reservation, and understated it more the further
  // out the member's FIRE date is. Small, monotone, OPTIMISTIC — the Tier-0 direction.
  it("gh #162 part 2 T5 — the target is byte-identical at t=0 and STEEPER later (two-leg schedule)", () => {
    const { h, a } = setup();
    h.data.healthcareCorpusReservationPercent = 0.2;
    // Isolate the RESERVATION leg from the basket channel (see T5b): with a general-only weight
    // vector, `healthcareInflation` reaches the target ONLY through the reservation leg, which is
    // exactly the asymmetry §4.4 closes.
    a.values.inflationWeights = { general: 1, healthcare: 0, education: 0, housing: 0 };
    a.values.healthcareInflation = 0.09;

    // (a) t = 0 byte-identical: the reported `individualFireNumber` is the target TODAY, and the
    // two-leg split must sum to exactly what the single-rate collapse summed to at t = 0.
    const withGap = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    const zeroReservation = (() => {
      h.data.healthcareCorpusReservationPercent = 0;
      const r = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
      h.data.healthcareCorpusReservationPercent = 0.2;
      return r;
    })();
    expect(withGap.individualFireNumber).toBeCloseTo(zeroReservation.individualFireNumber * 1.2, -2);

    // (b) STEEPER later: with healthcareInflation ABOVE the basket the reservation leg outruns the
    // base leg, so the target the solver chases at t > 0 is LARGER than the single-rate schedule's
    // — which can only push the member's FIRE age LATER (or leave it, on a rounding tie). Compare
    // against the SAME household with healthcareInflation pinned DOWN to the basket, where the two
    // schedules provably coincide (one rate for both legs).
    const basket = resolveHouseholdBasket(a.values);
    a.values.healthcareInflation = basket;
    const noGap = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    // Same target TODAY (the reservation % did not change) …
    expect(noGap.individualFireNumber).toBeCloseTo(withGap.individualFireNumber, -2);
    // … but a strictly LONGER solve when the reservation leg runs hotter than the basket.
    expect(withGap.yearsToIndividualFire).toBeGreaterThan(noGap.yearsToIndividualFire);
    expect(withGap.individualFireAge).toBeGreaterThanOrEqual(noGap.individualFireAge);
  });

  it("gh #162 part 2 T5b — a ZERO reservation makes healthcareInflation irrelevant (no leg to grow)", () => {
    const { h, a } = setup();
    h.data.healthcareCorpusReservationPercent = 0;
    // `healthcareInflation` ALSO feeds the household basket by weight (`resolveHouseholdBasket`),
    // so it must be zeroed out of the basket to isolate the RESERVATION leg — otherwise this test
    // measures the basket channel, not the leg, and fails on main for the wrong reason.
    a.values.inflationWeights = { general: 1, healthcare: 0, education: 0, housing: 0 };
    a.values.healthcareInflation = 0.05;
    const lo = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    a.values.healthcareInflation = 0.2;
    const hi = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    // With no reservation leg the two-leg schedule collapses to the base leg alone — identical.
    expect(hi.yearsToIndividualFire).toBe(lo.yearsToIndividualFire);
    expect(hi.individualFireNumber).toBe(lo.individualFireNumber);
  });

  it("gh #162 part 2 T5c — raising healthcareInflation never pulls a member's FIRE age EARLIER", () => {
    const { h, a } = setup();
    h.data.healthcareCorpusReservationPercent = 0.2;
    a.values.inflationWeights = { general: 1, healthcare: 0, education: 0, housing: 0 };
    // Monotone-later, and a high enough medical inflation legitimately outruns the corpus into
    // "not within horizon" (Infinity) — which is the CONSERVATIVE terminal state, never an earlier
    // age. Infinity compares correctly under >=, so the ladder covers both regimes in one sweep.
    let prev = -Infinity;
    for (const hi of [0.04, 0.06, 0.09, 0.12, 0.15]) {
      a.values.healthcareInflation = hi;
      const r = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
      expect(Number.isNaN(r.yearsToIndividualFire)).toBe(false);
      expect(r.yearsToIndividualFire).toBeGreaterThanOrEqual(prev);
      prev = r.yearsToIndividualFire;
    }
    // …and the top of the ladder really is strictly worse than the bottom (not a flat no-op).
    a.values.healthcareInflation = 0.04;
    const lo = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    a.values.healthcareInflation = 0.12;
    const hi12 = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
    expect(hi12.yearsToIndividualFire).toBeGreaterThan(lo.yearsToIndividualFire);
  });
  // ---- gh #162 part 2, T2 — per-seed member bounds, bands DERIVED from the measured run ----
  //
  // Bands come from the step-3 before/after measurement (§4.4 landing), never invented and never
  // widened to admit a number (D-2026-09-29-03). Each row is the POST-FIX age with a ±1 tolerance
  // for the solver's integer-age rounding, plus the substance locks (no NaN/Infinity leaking into
  // a reachable member, target byte-identical at t = 0, expenses/corpus non-negative).
  it("gh #162 part 2 T2 — per-seed member bounds on the measured post-fix ages", () => {
    const seeds: Array<[string, (h: never, a: never) => void, Array<[string, number | null]>]> = [
      // #232 re-measure (split 50): a shared loan's EMI is now split between the co-borrowers
      // instead of 100% on the owner (sharmas rohit 48→43 / priya 47→56, iyers ashwin 47→45 /
      // lakshmi 84→unreachable on ₹8L income, vermas arjun 56→52); a single adult now carries 100%
      // of the shared pool instead of only `split` of it (ravi 41→89). Mehtas has no loan: unmoved.
      // #232 round 1: the member projection now grows INCOME and recomputes the leftover (the
      // household method) and a non-earner's shortfall is carried by the earner: ravi 89→63 (household
      // 65; the gap is the family layer + glide path), priya 56→53, aanya 63→61 (income growth on
      // a large income vs small leftover), arjun 52→55 (now carries meera's ₹9.6L/yr shortfall).
      // #232 round 2: the member age now rounds UP like the household (anchor + ceil(years)), not to
      // nearest. Each lock can only move later by <= 1: arjun 55->56, ravi 63->64; the other seven
      // (rohit 43, priya 54 since gh #244, vikram 45, aanya 62, ashwin 45, meera/lakshmi unreachable) did not move.
      ["sharmas", loadSeedPersona as never, [["rohit", 43], ["priya", 53]]], // employer PF not taxed: rohit 44 -> 43, priya 54 -> 53; PF crossing the limit as pay rises: rohit 43 -> 44, priya 53 -> 54; per-person PF limit: rohit 44 -> 43; separate money pots: rohit 43 -> 44; // release 22: rohit 44 -> 43, priya 54 -> 53, ravi 65 -> 64
      ["mehtas", loadMehtasSeed as never, [["vikram", 45], ["aanya", 59]]],
      ["iyers", loadIyersSeed as never, [["ashwin", 46], ["lakshmi", null]]],
      ["vermas", loadVermasSeed as never, [["arjun", 56], ["meera", null]]],
      ["ravi", loadRaviSeed as never, [["ravi", 64]]],
    ];
    for (const [seed, load, rows] of seeds) {
      setActivePinia(createPinia());
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      (load as unknown as (x: unknown, y: unknown) => void)(h, a);
      for (const [memberId, expectedAge] of rows) {
        const r = computeIndividualFire(h.data, a.values, memberId, "2025-26")!;
        expect(r, `${seed}/${memberId}`).not.toBeNull();
        expect(Number.isNaN(r.individualFireAge), `${seed}/${memberId} age NaN`).toBe(false);
        expect(Number.isNaN(r.individualFireNumber), `${seed}/${memberId} target NaN`).toBe(false);
        expect(r.attributableAnnualExpenses, `${seed}/${memberId} exp`).toBeGreaterThanOrEqual(0);
        expect(r.attributableCorpus, `${seed}/${memberId} corpus`).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(r.individualFireNumber), `${seed}/${memberId} finite target`).toBe(true);
        if (expectedAge === null) {
          // Measured unreachable (meera: no salary, target ₹3.0 Cr) — must stay "not within horizon",
          // never a rendered finite absurd age (rule 31).
          expect(Number.isFinite(r.individualFireAge), `${seed}/${memberId} unreachable`).toBe(false);
          continue;
        }
        expect(Number.isFinite(r.individualFireAge), `${seed}/${memberId} reachable`).toBe(true);
        expect(r.individualFireAge, `${seed}/${memberId} age`).toBe(expectedAge);
        // Age and years must never disagree (the cross-screen-coherence class).
        expect(r.individualFireAge, `${seed}/${memberId} coherence`).toBe(
          r.anchorAge + Math.ceil(r.yearsToIndividualFire),
        );
      }
    }
  });
  // FinTech verdict gap (#210 review): T5/T5b/T5c assert DIRECTION only — a future edit that swaps
  // the reservation leg's rate for the wrong one, or that grows it at `t + 1` / `t - 1`, would still
  // be monotone-later and still pass all three. This pins THE KERNEL'S OWN schedule
  // (`result.targetNominalAt`) against the one-line formula `derive.ts` uses for the household
  // (`healthcareReservationNominalAt` = `reservation × (1 + healthcareInflation)^t`, derive.ts
  // l.1151) at t = 10, to within ₹1.
  //
  // Why the kernel's own closure and not a test-side reconstruction: the first version of this test
  // rebuilt both legs in its own arithmetic, and a `tt + 1` mutant on the reservation leg SURVIVED
  // it (measured, #210 review) — a reconstruction cannot see an off-by-one inside the closure it is
  // reconstructing. `targetNominalAt` is exposed for exactly this reason.
  //
  // Every store mutation below is restored in `finally`: a thrown assertion used to leave
  // `healthcareInflation`/`healthcareCorpusReservationPercent` elevated on the shared store, which
  // turned T5 and T5c red in the same file for the wrong reason (#210 review). Same pattern as the
  // property spec in `kernel-invariants.property.spec.ts`.
  it("gh #162 part 2 T5d — the KERNEL's schedule matches derive's healthcareReservationNominalAt at t = 10", () => {
    const { h, a } = setup();
    const originalWeights = a.values.inflationWeights;
    const originalHealthcare = a.values.healthcareInflation;
    const originalEducation = a.values.educationInflation;
    const originalHousing = a.values.housingInflation;
    const originalReservation = h.data.healthcareCorpusReservationPercent;
    try {
      // Isolate the reservation channel from the basket blend, exactly as T5 does (see T5b).
      a.values.inflationWeights = { general: 1, healthcare: 0, education: 0, housing: 0 };
      a.values.healthcareInflation = 0.09;
      a.values.educationInflation = 0.11; // deliberately DIFFERENT, so a wrong-rate swap is detectable
      a.values.housingInflation = 0.13;
      const reservationPercent = 0.2;
      h.data.healthcareCorpusReservationPercent = reservationPercent;

      const r = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
      const basket = resolveHouseholdBasket(a.values);
      const T = 10;

      // The two legs the kernel actually built, not a reconstruction.
      expect(Math.abs(r.targetReservationToday - r.targetBaseToday * reservationPercent)).toBeLessThanOrEqual(1);
      expect(Math.abs(r.targetBaseToday + r.targetReservationToday - r.individualFireNumber)).toBeLessThanOrEqual(1);

      // derive.ts's household formula, verbatim, on the member's own reservation leg.
      const healthcareReservationNominalAt10 =
        r.targetReservationToday * Math.pow(1 + a.values.healthcareInflation, T);
      const baseLegAt10 = r.targetBaseToday * Math.pow(1 + basket, T);

      // THE ASSERTION: the kernel's own schedule at t = 10 IS base-leg + derive's reservation leg,
      // to the rupee. A `tt ± 1` or a rate swap inside `memberTargetNominalAt` moves this and fails.
      // ₹1 absolute, as briefed — `targetBaseToday` is derived off the rounded
      // `individualFireNumber`, so the two sides differ by paise, never by rupees.
      expect(Math.abs(r.targetNominalAt(T) - (baseLegAt10 + healthcareReservationNominalAt10)))
        .toBeLessThanOrEqual(1);
      // …and the residual after removing the base leg is derive's reservation leg alone.
      expect(Math.abs(r.targetNominalAt(T) - baseLegAt10 - healthcareReservationNominalAt10))
        .toBeLessThanOrEqual(1);

      // t = 0 is byte-identical to the reported target (the no-collateral-movement guarantee).
      expect(Math.abs(r.targetNominalAt(0) - r.individualFireNumber)).toBeLessThanOrEqual(1);

      // NEIGHBOURING RATES and OFF-BY-ONE `t` must each differ by far more than ₹1, so none of them
      // could pass the pin above on rounding.
      for (const wrongRate of [basket, a.values.educationInflation, a.values.housingInflation, a.values.inflation]) {
        const wrongLeg = r.targetReservationToday * Math.pow(1 + wrongRate, T);
        if (Math.abs(wrongRate - a.values.healthcareInflation) < 1e-9) continue;
        expect(Math.abs(healthcareReservationNominalAt10 - wrongLeg)).toBeGreaterThan(1);
      }
      for (const offBy of [T - 1, T + 1]) {
        const shifted = r.targetReservationToday * Math.pow(1 + a.values.healthcareInflation, offBy);
        expect(Math.abs(healthcareReservationNominalAt10 - shifted)).toBeGreaterThan(1);
      }

      // The schedule is LIVE in the solve, not merely exposed: raising only healthcareInflation
      // moves the age later while leaving t = 0 untouched.
      a.values.healthcareInflation = 0.14;
      const hotter = computeIndividualFire(h.data, a.values, "rohit", "2025-26")!;
      expect(hotter.yearsToIndividualFire).toBeGreaterThan(r.yearsToIndividualFire);
      expect(hotter.individualFireNumber).toBe(r.individualFireNumber);
      expect(hotter.targetNominalAt(T)).toBeGreaterThan(r.targetNominalAt(T));
    } finally {
      a.values.inflationWeights = originalWeights;
      a.values.healthcareInflation = originalHealthcare;
      a.values.educationInflation = originalEducation;
      a.values.housingInflation = originalHousing;
      h.data.healthcareCorpusReservationPercent = originalReservation;
    }
  });
});

// gh #204 round 2/3 — the Iyers seed HAS a real shared home loan (ownerId: "ashwin",
// isSharedWithSpouse: true, coBorrowers: ["ashwin", "lakshmi"]) that round 2's payment-split §24
// fix changed with no rupee lock. Interest = outstandingBalance ₹36,00,000 × interestRate 8.5% =
// ₹3,06,000/yr. At the default 50/50 householdSplitPercent, Ashwin's (owner) payment share =
// (1 − 0.5) × 3,06,000 = ₹1,53,000; Lakshmi's (spouse) share = 0.5 × 3,06,000 = ₹1,53,000 — both
// under the ₹2L per-assessee cap, so each claims their real share (never the round-1 bug's
// owner-full + spouse-split double-count, which would have given ₹3,06,000 + ₹1,53,000 = ₹4,59,000
// on ₹3,06,000 actually paid).
describe("gh #204 — Iyers §24 rupee lock (real seed with a shared home loan)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("Ashwin's and Lakshmi's §24 shares are exact and sum to the interest paid, never above the household cap", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    const asOf = new Date("2025-08-01T00:00:00.000Z");
    loadIyersSeed(h, a, asOf);

    const split = a.values.householdSplitPercent ?? 50;
    expect(split).toBe(50); // Iyers seed does not override the default split
    const ashwin = deductionsForMember(h.data, "ashwin", split, { asOfDate: todayIsoLocal(asOf) });
    const lakshmi = deductionsForMember(h.data, "lakshmi", split, { asOfDate: todayIsoLocal(asOf) });

    expect(ashwin.section24).toBe(153_000);
    expect(lakshmi.section24).toBe(153_000);
    expect(ashwin.section24 + lakshmi.section24).toBe(306_000); // = the interest actually paid
    expect(ashwin.section24 + lakshmi.section24).toBeLessThanOrEqual(2 * LIMIT_SECTION_24);
  });

  it("Ashwin's and Lakshmi's individual FIRE ages are unmoved by the §24 payment-split fix (re-measured by #232 at 45 / unreachable)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    const asOf = new Date("2025-08-01T00:00:00.000Z");
    loadIyersSeed(h, a, asOf);
    const ashwin = computeIndividualFire(h.data, a.values, "ashwin", "2025-26", undefined, asOf)!;
    const lakshmi = computeIndividualFire(h.data, a.values, "lakshmi", "2025-26", undefined, asOf)!;
    // #232: the shared home loan's EMI is now split 50/50 instead of 100% on Ashwin (47 → 45); on
    // her ₹8L income Lakshmi's half of the EMI leaves no surplus, so she is not within horizon.
    // 46 since the withdrawal rate moves with each year of horizon (31 Dec 2026).
    expect(ashwin.individualFireAge).toBe(46);
    expect(Number.isFinite(lakshmi.individualFireAge)).toBe(false);
  });
});
