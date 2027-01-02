/**
 * Pure-kernel tests for derive() (Stage-T0 B-1).
 *
 * Exercises the kernel directly with plain inputs AND proves the wrapper
 * (useFireDerive) and the kernel agree byte-for-byte on the Sharmas headline —
 * the behaviour lock for the extraction.
 */
import { corpusFor, withoutRent, saleTaxGrossUp } from "@/lib/withdrawal-tax";
import { epsShareAnnualFor } from "@/lib/eps-pension";
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHouseholdStore } from "@/stores/household";
import { useAssumptionsStore } from "@/stores/assumptions";
import { useUiStore } from "@/stores/ui";
import { loadSeedPersona } from "@/lib/seed-persona";
import { loadIyersSeed } from "@/seeds/iyers";
import { loadMehtasSeed } from "@/seeds/mehtas";
import { loadVermasSeed } from "@/seeds/vermas";
import { loadEmptySeed } from "@/seeds/empty";
import { useFireDerive } from "@/lib/useFireDerive";
import { computeTax } from "@/lib/tax";
import {
  derive as deriveKernel,
  bridgeRentalPostTaxAnnual,
  SEC_24A_DEDUCTION_RATE,
  SEC_71_HP_LOSS_SETOFF_CAP,
  type DeriveLens,
} from "@/lib/derive";
import type { DeriveOverrides } from "@/lib/derive-overrides";
import type { Household } from "@/types/household";
import type { Assumptions } from "@/types/assumptions";
import type { OtherIncomeLine } from "@/types/household";
import { calculateNpsWithdrawal, postTaxAnnuityIncome } from "@/lib/nps-withdrawal";
import { calculateYearsToTarget, calculateFIRENumber } from "@/lib/fire-math";
import { toMonthly } from "@/lib/cashflow";
import { employerNpsOf, pfFromInvestmentRows, PROFESSIONAL_TAX_ANNUAL_PER_EARNER } from "@/lib/salary-cash";

/**
 * ADR-0006 Phase 1d — the calendar year every `derive()` call in this file is evaluated in.
 *
 * The kernel no longer reads the wall clock (it used to, at `derive.ts`'s dated-goal handling), so
 * a pinned year is what makes these baselines DETERMINISTIC: without it they would silently shift
 * on 1 January, every dated goal a year nearer, hence a year less inflation, hence FIRE earlier —
 * the optimistic direction, arriving unannounced. 2026 is the year the current baselines were
 * measured in, so pinning it keeps them byte-identical and frozen from here on.
 */
const PINNED_CURRENT_YEAR = 2026;

/** Every `derive()` below runs through here, so no call in this file can forget the pin. */
function derive(
  household: Household,
  assumptions: Assumptions,
  lens: DeriveLens,
  overrides: DeriveOverrides = {},
) {
  return deriveKernel(household, assumptions, lens, { currentYear: PINNED_CURRENT_YEAR, ...overrides });
}

/** #176 — the default product lens, pinned FY, used by the endYear specs. */
const LENS_176 = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;

describe("derive() — pure kernel", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("the wrapper and the kernel produce a byte-identical Sharmas headline", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    const ui = useUiStore();
    loadSeedPersona(h, a);

    const wrapper = useFireDerive();
    const kernel = derive(h.data, a.values, {
      isFamilyView: ui.isFamilyView,
      viewingMemberId: ui.viewingMemberId,
      currentFY: ui.currentFY,
    });

    // Headline + every load-bearing aggregate must match exactly.
    expect(kernel.fireNumber).toBe(wrapper.fireNumber.value);
    expect(kernel.baseFireNumber).toBe(wrapper.baseFireNumber.value);
    expect(kernel.familyLayerCorpus).toBe(wrapper.familyLayerCorpus.value);
    expect(kernel.healthcareReservation).toBe(wrapper.healthcareReservation.value);
    expect(kernel.effectiveSWR).toBe(wrapper.effectiveSWR.value);
    expect(kernel.totalCorpus).toBe(wrapper.totalCorpus.value);
    expect(kernel.annualTax).toBe(wrapper.annualTax.value);
    expect(kernel.progressPercent).toBe(wrapper.progressPercent.value);
    expect(kernel.projection.length).toBe(wrapper.projection.value.length);
  });

  // gh #34: a non-earning (homemaker) spouse is an ADULT with longevity. The household plan
  // horizon MUST extend to the LONGEST-LIVED adult so the corpus covers a surviving spouse —
  // not stop at the earner's planToAge (which would under-provision her later years).
  it("gh #34: a non-earning adult's longevity extends the household plan-to horizon", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    // Earner plans to 88; homemaker spouse plans to 95. Household horizon must be 95.
    h.data.members = [
      {
        id: "you", name: "You", dateOfBirth: "1986-01-01", role: "ADULT",
        targetRetirementAge: 55, planToAge: 88, relation: "",
        city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Married",
        employmentStatus: "Employed",
        salary: { annualCTC: 3_000_000, hikePercent: 8 },
      },
      {
        id: "spouse", name: "Spouse", dateOfBirth: "1988-01-01", role: "ADULT",
        planToAge: 95, relation: "Spouse",
        city: "Metro", health: "Healthy", riskAppetite: "Conservative", marital: "Married",
      },
    ] as typeof h.data.members;
    h.data.expenses.avgMonthly = 80_000;

    const k = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    expect(k.planToAge).toBe(97); // 95, plus the 2 years the spouse is younger (issue 260)
  });

  // gh #34 substance lock: extending the horizon to the longer-lived non-earning spouse must
  // RAISE the FIRE number (longer horizon → lower SWR → bigger corpus), not merely survive as a
  // field. Demoting her to a child DEPENDENT (no planToAge) drops the horizon back to the earner.
  it("gh #34: a non-earning spouse who outlives the earner RAISES the FIRE number vs. ignoring her longevity", () => {
    const a = useAssumptionsStore();
    const build = (spouseRole: "ADULT" | "DEPENDENT") => {
      const h = useHouseholdStore();
      h.data.members = [
        {
          id: "you", name: "You", dateOfBirth: "1986-01-01", role: "ADULT",
          targetRetirementAge: 55, planToAge: 85, relation: "",
          city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Married",
          employmentStatus: "Employed", salary: { annualCTC: 3_000_000, hikePercent: 8 },
        },
        {
          id: "spouse", name: "Spouse", dateOfBirth: "1988-01-01", role: spouseRole,
          planToAge: spouseRole === "ADULT" ? 98 : null, relation: "Spouse",
          city: "Metro", health: "Healthy", riskAppetite: "Conservative", marital: "Married",
        },
      ] as typeof h.data.members;
      h.data.expenses.avgMonthly = 80_000;
      return derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    };
    setActivePinia(createPinia());
    const withSpouse = build("ADULT");
    setActivePinia(createPinia());
    const ignoringSpouse = build("DEPENDENT");

    expect(withSpouse.planToAge).toBe(100); // 98 + 2 years younger (issue 260)
    expect(ignoringSpouse.planToAge).toBe(85);
    // The honest plan funds the surviving spouse to 98 → a strictly larger FIRE number.
    expect(withSpouse.fireNumber).toBeGreaterThan(ignoringSpouse.fireNumber);
  });

  // gh #67: a salary-less ADULT who owns an ACTIVE business is an earner (derived) — the only
  // genuinely-new classification the income-derived model introduces. Their business profit flows
  // into income and they count in lensedEarners; EPS/gratuity (salaried-only) correctly skip them.
  it("gh #67: a salary-less adult with an active business derives as an earner (businessShare counted)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    h.data.members = [
      {
        id: "owner", name: "Owner", dateOfBirth: "1986-01-01", role: "ADULT",
        targetRetirementAge: 55, planToAge: 88, relation: "",
        city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Married",
      },
    ] as typeof h.data.members;
    h.data.businesses = [
      { id: "biz", name: "Shop", legalKind: "SoleProp", annualProfit: 1_800_000, frequency: "A",
        sharePercent: 100, ownerId: "owner", isOperated: true },
    ] as typeof h.data.businesses;
    h.data.expenses.avgMonthly = 60_000;

    const k = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    // The business owner is a derived earner...
    expect(k.lensedEarners.length).toBe(1);
    expect(k.lensedEarners[0].id).toBe("owner");
    // ...whose business profit is in income (no salary, but businessShare > 0)...
    expect(k.annualIncome.salaryIncome).toBe(0);
    expect(k.annualIncome.businessShare).toBe(1_800_000);
    // ...and the FIRE headline is real (reachable, positive number).
    expect(k.fireNumber).toBeGreaterThan(0);
    expect(Number.isFinite(k.yearsToRegular)).toBe(true);
  });

  it("gh #34: when the earner is the longest-lived adult, the horizon stays the earner's planToAge", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    h.data.members = [
      {
        id: "you", name: "You", dateOfBirth: "1986-01-01", role: "ADULT",
        targetRetirementAge: 55, planToAge: 92, relation: "",
        city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Married",
        employmentStatus: "Employed", salary: { annualCTC: 3_000_000, hikePercent: 8 },
      },
      {
        id: "spouse", name: "Spouse", dateOfBirth: "1988-01-01", role: "ADULT",
        planToAge: 85, relation: "Spouse",
        city: "Metro", health: "Healthy", riskAppetite: "Conservative", marital: "Married",
      },
    ] as typeof h.data.members;
    h.data.expenses.avgMonthly = 80_000;

    const k = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    expect(k.planToAge).toBe(92);
  });

  it("does NOT double-count SIP contributions — monthlyContribution = annualSavings/12 (gh-issue #11)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a); // Sharmas — carries investment SIPs (monthlyContribution > 0)
    // Sanity: the seed genuinely has SIPs, else this test would prove nothing.
    const totalSip = h.data.investments.reduce((s, i) => s + (i.monthlyContribution ?? 0), 0);
    expect(totalSip).toBeGreaterThan(0);

    const k = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    // Expenses EXCLUDE SIPs (UI contract), so SIP money is already inside annualSavings — it must
    // NOT be added again. The corpus-growth contribution is the savings residual alone.
    // Less the EPS share of the employer's PF, which buys a pension, not corpus (gh #244).
    const eps = h.data.members.reduce((s, m) => s + epsShareAnnualFor(m), 0);
    expect(eps).toBeGreaterThan(0);
    expect(k.monthlyContribution).toBe(Math.round((k.annualSavings - eps) / 12));
  });

  it("the Sharmas headline includes family layer + healthcare reservation on top of base", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const k = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    expect(k.fireNumber).toBeGreaterThan(k.baseFireNumber);
    // The Sharmas have rent: the buffer is sized on the need without it.
    const noRent = corpusFor(k.retirementAnnualExpensesToday, k.effectiveSWR, withoutRent(k.taxProfile));
    expect(k.healthcareReservation).toBeCloseTo(noRent * k.healthcareReservationPercent + k.healthPremiumReserve, 0);
    expect(k.fireNumber).toBeCloseTo(k.baseFireNumber + k.familyLayerCorpus + k.healthcareReservation, 0);
  });

  it("is pure — same inputs yield an equal headline across repeated calls", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };
    const first = derive(h.data, a.values, lens).fireNumber;
    const second = derive(h.data, a.values, lens).fireNumber;
    expect(first).toBe(second);
  });

  it("gh-issue #2 review: a member lens does not leak the other earner's employer NPS into this earner's tax", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a); // Sharmas: rohit + priya earners (not solo → member lens active)
    const lens = { isFamilyView: false, viewingMemberId: "rohit", currentFY: "2025-26" };

    const priya = h.data.members.find((m) => m.id === "priya")!;

    priya.salary!.employerNpsAnnual = 0;
    const rohitTaxBaseline = derive(h.data, a.values, lens).annualTax;

    // Give ONLY Priya a large employer-NPS deduction.
    priya.salary!.employerNpsAnnual = 500_000;
    const rohitTaxAfter = derive(h.data, a.values, lens).annualTax;

    // Rohit's lensed tax must be unchanged — Priya's employer NPS is her deduction, not his.
    // (Before the fix, deriveDeductions summed unlensed members and leaked it into his tax.)
    expect(rohitTaxAfter).toBe(rohitTaxBaseline);
  });

  // gh #66: the member lens re-scopes the member-attributable DISPLAY collections (income/
  // investments/liabilities/insurance/business) to the selected member + "Joint", while FIRE /
  // adequacy stays household-scoped (the #22/#23 honesty guardrail). These two tests lock both legs.
  it("gh #66: lensed display collections SHRINK to the selected member (+ Joint), and orthogonal to family-view", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a); // Sharmas: rohit + priya (earners), aarav + meera (dependents)
    const whole = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    const lensed = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: "rohit", currentFY: "2025-26" });

    // Every member-attributable collection is re-scoped to rohit (+ Joint), so it is a STRICT subset.
    expect(lensed.lensedInvestments.length).toBeLessThan(whole.lensedInvestments.length);
    expect(lensed.lensedInvestments.length).toBeGreaterThan(0);
    expect(lensed.lensedInvestments.every((i) => i.ownerId === "rohit" || i.ownerId === "Joint")).toBe(true);
    expect(lensed.lensedEarners.length).toBe(1);
    expect(lensed.lensedEarners[0].id).toBe("rohit");
    expect(lensed.lensedLiabilities.every((l) => l.ownerId === "rohit" || l.ownerId === "Joint" || l.isSharedWithSpouse)).toBe(true);
    expect(lensed.lensedInsurance.every((p) => p.insuredPersonId === "rohit")).toBe(true);
    expect(lensed.lensedBusinesses.every((b) => b.ownerId === "rohit" || b.ownerId === "Joint")).toBe(true);
    expect(lensed.lensedOtherIncome.every((o) => o.ownerId === "rohit" || o.ownerId === "Joint")).toBe(true);
    // The lensed income DISPLAY changes too (only rohit's salary, not the household total).
    expect(lensed.annualIncome.salaryIncome).toBeLessThan(whole.annualIncome.salaryIncome);

    // #66 orthogonality: the member lens applies even with family-view ON.
    const lensedFamilyOn = derive(h.data, a.values, { isFamilyView: true, viewingMemberId: "rohit", currentFY: "2025-26" });
    expect(lensedFamilyOn.lensedInvestments.length).toBe(lensed.lensedInvestments.length);
    expect(lensedFamilyOn.annualIncome.salaryIncome).toBe(lensed.annualIncome.salaryIncome);
  });

  it("gh #66 honesty lock: FIRE number/age is INVARIANT to member selection (household figure)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const whole = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    for (const memberId of ["rohit", "priya", "aarav"]) {
      const lensed = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: memberId, currentFY: "2025-26" });
      // The household FIRE adequacy leg must NOT move when a member is viewed — the #22/#23 guardrail.
      expect(lensed.fireNumber, `FIRE number invariant under lens=${memberId}`).toBe(whole.fireNumber);
      expect(lensed.yearsToRegular, `years-to-FIRE invariant under lens=${memberId}`).toBe(whole.yearsToRegular);
      expect(lensed.totalCorpus, `corpus invariant under lens=${memberId}`).toBe(whole.totalCorpus);
      expect(lensed.annualSavings, `savings invariant under lens=${memberId}`).toBe(whole.annualSavings);
    }
  });

  // D-2026-06-13-02: the hero now LENSES to individualFireByMember — this locks the SOURCE is the
  // proper mini-household number (strictly below the household target, finite-or-honest age), so the
  // lensed headline can never be the absurd household-target ÷ 1 #22 class.
  it("D-2026-06-13-02: individualFireByMember gives a proper mini-household number per adult (hero headline source)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a); // Sharmas: 2 adults
    const k = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    expect(k.individualFireByMember.length).toBeGreaterThanOrEqual(2);
    for (const r of k.individualFireByMember) {
      const ctx = `member=${r.memberId} fireNo=${r.individualFireNumber} age=${r.individualFireAge}`;
      // One adult's slice is STRICTLY below the whole-household target (never household ÷ 1).
      expect(r.individualFireNumber, `${ctx} — individual < household target`).toBeLessThan(k.fireNumber);
      expect(r.individualFireNumber, `${ctx} — positive`).toBeGreaterThan(0);
      // The age is finite-and-sane OR the honest Infinity sentinel — never a finite absurd age.
      if (Number.isFinite(r.individualFireAge)) {
        const planTo = h.data.members.find((m) => m.id === r.memberId)?.planToAge ?? 90;
        expect(r.individualFireAge, `${ctx} — within the member's horizon`).toBeLessThanOrEqual(planTo);
        expect(r.individualFireAge, `${ctx} — never before today`).toBeGreaterThanOrEqual(r.anchorAge);
      }
    }
  });

  it("member-lens cards: lensedTotalCorpus/Liabilities re-scope WITH their count (display twin), while the FIRE corpus stays household", () => {
    // Root cause this locks (prod bug — the dashboard Investments/Liabilities card showed a HOUSEHOLD
    // value beside a PER-MEMBER count → the value never refreshed under "Viewing as <member>"). The
    // fix exposes member-scoped display twins; this asserts (a) default-lens = household byte-identical,
    // (b) a member's twin is a STRICT subset and COHERENT with its lensed instrument/loan list, and
    // (c) the FIRE-math totalCorpus stays invariant (the #22/#23 guardrail is untouched).
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a); // Sharmas: rohit owns a strict subset of the household's investments
    const whole = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    // (a) default lens → display twin equals the household total (no visible change on "Whole household").
    expect(whole.lensedTotalCorpus).toBe(whole.totalCorpus);
    expect(whole.lensedTotalLiabilitiesValue).toBe(whole.totalLiabilitiesValue);

    const rohit = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: "rohit", currentFY: "2025-26" });
    // (b) the twin RE-SCOPES (the fix): rohit's investable corpus is a strict subset of the household's…
    expect(rohit.lensedTotalCorpus).toBeLessThan(whole.lensedTotalCorpus);
    expect(rohit.lensedTotalCorpus).toBeGreaterThan(0);
    // …and the corpus DISPLAY corresponds to the corpus-eligible slice of the SAME lensed list that
    // drives the card's instrument COUNT — value and count come from one scope (kills the incoherence).
    expect(rohit.lensedInvestments.length).toBeLessThan(whole.lensedInvestments.length);
    // (c) the FIRE-math household corpus is UNCHANGED under the lens — guardrail preserved.
    expect(rohit.totalCorpus).toBe(whole.totalCorpus);

    // (d) #160: the twin is now the member's ATTRIBUTABLE slice — own 100% + Joint × the household
    // split % (the SAME corpusWeightOf convention individual-fire.ts already uses for this member's
    // own FIRE math), not "own + 100% of every Joint asset". So Σ(members) no longer double-counts
    // the Joint overlap — it reconstructs the household total exactly (split% sums to 100% for the
    // locked 2-adult persona). This replaces the old "deliberately over-counts" lock: over-counting
    // was the very incoherence #160 fixes (a value tile disagreeing with what "this member's slice"
    // means), not a semantic worth preserving.
    const priya = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: "priya", currentFY: "2025-26" });
    expect(rohit.lensedTotalCorpus + priya.lensedTotalCorpus).toBeCloseTo(whole.lensedTotalCorpus, -1);
  });

  // #81 Phase 1: member-attributable itemised expenses. The lensed expense DISPLAY mirrors
  // lensedInvestments (member's own + the always-shared "Household"); the consolidated view
  // shows all; and the HOUSEHOLD expense/FIRE total stays INVARIANT to member selection.
  it("#81 Phase 1: lensed expenses = member's own + Household; consolidated = all; household total invariant", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a); // rohit + priya (adults) · aarav + meera (dependents)
    h.addRecurring({ label: "Rohit gym", amount: 3000, frequency: "M", source: "manual", ownerId: "rohit" });
    h.addRecurring({ label: "Priya yoga", amount: 2500, frequency: "M", source: "manual", ownerId: "priya" });
    h.addRecurring({ label: "Groceries", amount: 20000, frequency: "M", source: "manual", ownerId: "Household" });
    h.addRecurring({ label: "Kids tuition", amount: 8000, frequency: "M", source: "manual", ownerId: "Dependents" });
    h.addRecurring({ label: "Aarav coaching", amount: 5000, frequency: "M", source: "manual", ownerId: "aarav" });

    const whole = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    // Consolidated: every recurring line is visible.
    expect(whole.lensedRecurringExpenses.length).toBe(h.data.expenses.recurring.length);
    // Coherence: the default-lens monthly total equals avgMonthly + ALL itemised monthly.
    const fullMonthly =
      h.data.expenses.avgMonthly +
      h.data.expenses.recurring.reduce((s, r) => s + toMonthly({ amount: r.amount, period: r.frequency }), 0);
    expect(whole.lensedMonthlyExpenses).toBeCloseTo(fullMonthly, 2);

    // Lensed to rohit: only rohit's own + the shared "Household"; never priya's / Dependents / a child's.
    const lensed = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: "rohit", currentFY: "2025-26" });
    const labels = lensed.lensedRecurringExpenses.map((r) => r.label);
    expect(labels).toContain("Rohit gym");
    expect(labels).toContain("Groceries");
    expect(labels).not.toContain("Priya yoga");
    expect(labels).not.toContain("Kids tuition");
    expect(labels).not.toContain("Aarav coaching");
    expect(
      lensed.lensedRecurringExpenses.every((r) => {
        const o = r.ownerId ?? "Household";
        return o === "rohit" || o === "Household";
      }),
    ).toBe(true);
    // Lensed itemised set is a strict subset of consolidated.
    expect(lensed.lensedRecurringExpenses.length).toBeLessThan(whole.lensedRecurringExpenses.length);

    // HONESTY LOCK: the household expense + FIRE totals are INVARIANT to member selection.
    expect(lensed.annualExpensesToday, "household annual expenses invariant under lens").toBe(whole.annualExpensesToday);
    expect(lensed.fireNumber, "FIRE number invariant under lens").toBe(whole.fireNumber);

    // lensedPlannedExpenses lenses identically (own + Household; never another member's).
    h.addPlannedFuture({ label: "Priya sabbatical", todayAmount: 500000, targetYear: 2032, isMultiYear: false, ownerId: "priya" });
    h.addPlannedFuture({ label: "Family Europe trip", todayAmount: 800000, targetYear: 2030, isMultiYear: false, ownerId: "Household" });
    const wholeP = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    const rohitP = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: "rohit", currentFY: "2025-26" });
    expect(wholeP.lensedPlannedExpenses.map((p) => p.label)).toEqual(
      expect.arrayContaining(["Priya sabbatical", "Family Europe trip"]),
    );
    const rohitPlanned = rohitP.lensedPlannedExpenses.map((p) => p.label);
    expect(rohitPlanned).toContain("Family Europe trip"); // Household — shared, visible
    expect(rohitPlanned).not.toContain("Priya sabbatical"); // Priya's own — hidden under Rohit
  });

  // #81 Phase 2: standalone individual FIRE is ADDED alongside the household number — the household
  // path stays byte-identical + invariant, and the gap = household exp − Σ(adults attributable).
  it("#81 Phase 2: individual FIRE added per adult; household path byte-identical + invariant", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const before = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });

    // One individual-FIRE entry per ADULT (rohit, priya); dependents excluded.
    expect(before.individualFireByMember.map((r) => r.memberId).sort()).toEqual(["priya", "rohit"]);
    // Each individual FIRE number is domain-sane (rule 31) and POSITIVE.
    for (const r of before.individualFireByMember) {
      expect(r.individualFireNumber).toBeGreaterThan(0);
      expect(r.individualFireNumber).toBeLessThan(before.fireNumber); // a single adult's slice < the whole household target
    }
    // Gap = household expenses − Σ(adults' attributable). For the all-shared 50/50 seed it is ~0.
    const sumAttr = before.individualFireByMember.reduce((s, r) => s + r.attributableAnnualExpenses, 0);
    expect(before.individualFireExpenseGapAnnual).toBe(Math.max(0, Math.round(before.annualExpensesToday - sumAttr)));
    expect(before.individualFireExpenseGapAnnual).toBeGreaterThanOrEqual(0);

    // HONESTY LOCK: viewing an adult does NOT move the household number (individual block is additive).
    for (const id of ["rohit", "priya", "aarav"]) {
      const lensed = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: id, currentFY: "2025-26" });
      expect(lensed.fireNumber, `household FIRE invariant under lens=${id}`).toBe(before.fireNumber);
      expect(lensed.yearsToRegular, `years invariant under lens=${id}`).toBe(before.yearsToRegular);
    }

    // A dependents-tagged cost raises the GAP but NOT any adult's individual FIRE.
    h.addRecurring({ label: "Kids school", amount: 50000, frequency: "M", source: "manual", ownerId: "Dependents" });
    const after = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    expect(after.individualFireExpenseGapAnnual).toBeGreaterThan(before.individualFireExpenseGapAnnual);
    const rohitBefore = before.individualFireByMember.find((r) => r.memberId === "rohit")!;
    const rohitAfter = after.individualFireByMember.find((r) => r.memberId === "rohit")!;
    expect(rohitAfter.attributableAnnualExpenses).toBeCloseTo(rohitBefore.attributableAnnualExpenses, 0);
  });

  it("gh-issue #29: let-out rental is taxed on 70% NAV (Sec 24a) — but cash income stays FULL", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };

    // Control income so the household sits SOLIDLY in the 30% slab (≫ ₹12L rebate, < ₹50L
    // surcharge) — isolates a CLEAN marginal effect, away from rebate/surcharge cliffs.
    const rohit = h.data.members.find((m) => m.id === "rohit")!;
    const priya = h.data.members.find((m) => m.id === "priya")!;
    rohit.salary!.annualCTC = 3_000_000;
    priya.salary!.annualCTC = 0;

    const R = 240_000; // ₹20k/mo annualized, let-out
    const line = {
      id: "test-29-line",
      source: "Direct",
      amount: R,
      frequency: "A" as const,
      ownerId: rohit.id,
      isTaxExempt: false,
    };

    // Two scenarios differing ONLY in the income TYPE of one line, same gross R:
    //   Rental   → Sec 24(a): only 70% of R is taxable
    //   Interest → fully taxable
    h.data.otherIncome = [{ ...line, type: "Rental" as const }];
    const rental = derive(h.data, a.values, lens);

    h.data.otherIncome = [{ ...line, type: "Interest" as const }];
    const interest = derive(h.data, a.values, lens);

    // (1) CASH income IDENTICAL — the 30% standard deduction is a TAX fiction; the landlord still
    //     receives full rent. Guards against the naive "0.7×otherTaxable" fix, which would drop 30%
    //     of real cash and push FIRE LATER (a bigger error than the bug).
    expect(rental.annualIncome.total).toBe(interest.annualIncome.total);

    // (2) Rental taxed LESS — Sec 24(a) removes 0.3·R from taxable income. FAILS pre-fix (both
    //     currently enter grossIncome at full R → equal tax).
    expect(rental.annualTax).toBeLessThan(interest.annualTax);

    // (3) SUBSTANCE: at the 30% slab, removing 0.3·R saves ≈ (30% + 4% cess) × 0.3·R. Not just
    //     "less", but less by the RIGHT amount — and bounded by the hard invariant that a deduction
    //     of D cannot reduce tax by more than D.
    const taxSaving = interest.annualTax - rental.annualTax;
    const deduction = 0.3 * R;
    expect(taxSaving).toBeGreaterThan(0.28 * deduction); // ~30% slab floor
    expect(taxSaving).toBeLessThanOrEqual(deduction); // ≤ deducted income (no over-correction)
  });

  // ── gh-issue #32: §24(b) home-loan interest + municipal taxes + §71 loss cap ──
  // Differential pattern, mirroring #29: hold EVERYTHING constant except the one rental field under
  // test, in a clean 30%-slab band (₹30L salary, ≪ ₹50L surcharge, ≫ ₹12L rebate).
  describe("gh-issue #32: let-out rental §24(b)/municipal/§71", () => {
    function thirtyPctSlabHousehold() {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      loadSeedPersona(h, a);
      const rohit = h.data.members.find((m) => m.id === "rohit")!;
      const priya = h.data.members.find((m) => m.id === "priya")!;
      rohit.salary!.annualCTC = 3_000_000;
      priya.salary!.annualCTC = 0;
      const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };
      const baseLine = {
        id: "test-32-line",
        source: "Direct",
        amount: 240_000, // ₹2.4L/yr let-out rent
        frequency: "A" as const,
        ownerId: rohit.id,
        isTaxExempt: false,
        type: "Rental" as const,
      };
      return { h, a, lens, baseLine };
    }

    it("(a) home-loan interest lowers tax by ≈ marginalRate×interest; CASH unchanged", () => {
      const { h, a, lens, baseLine } = thirtyPctSlabHousehold();
      const INTEREST = 100_000;

      h.data.otherIncome = [{ ...baseLine }]; // no interest
      const noInterest = derive(h.data, a.values, lens);

      h.data.otherIncome = [{ ...baseLine, homeLoanInterest: INTEREST }];
      const withInterest = derive(h.data, a.values, lens);

      // CASH basis UNCHANGED — §24(b) is a TAX-ONLY deduction; the landlord still receives full rent
      // and the EMI is already a separate household expense. (Same trap #29's review caught.)
      expect(withInterest.annualIncome.total).toBe(noInterest.annualIncome.total);

      // Taxed strictly LESS, and by ≈ marginalRate × interest (30% slab + 4% cess ⇒ ~31.2%).
      const taxSaving = noInterest.annualTax - withInterest.annualTax;
      const mr = withInterest.householdMarginalRate; // slab rate (excl. cess)
      expect(taxSaving).toBeGreaterThan(0); // FAILS pre-#32 (interest ignored ⇒ equal tax)
      expect(taxSaving).toBeGreaterThan(mr * INTEREST * 0.95); // ~marginal, with cess headroom
      expect(taxSaving).toBeLessThanOrEqual(INTEREST); // deduction of D can't save more than D
    });

    it("(b) municipal taxes reduce taxable income further (GAV→NAV); CASH unchanged", () => {
      const { h, a, lens, baseLine } = thirtyPctSlabHousehold();
      const MUNI = 30_000;

      h.data.otherIncome = [{ ...baseLine }];
      const noMuni = derive(h.data, a.values, lens);

      h.data.otherIncome = [{ ...baseLine, municipalTaxes: MUNI }];
      const withMuni = derive(h.data, a.values, lens);

      expect(withMuni.annualIncome.total).toBe(noMuni.annualIncome.total); // cash unchanged
      // NAV drops by MUNI, and only 70% of NAV is taxable ⇒ taxable falls by 0.7×MUNI.
      const taxSaving = noMuni.annualTax - withMuni.annualTax;
      const taxableDrop = 0.7 * MUNI;
      const mr = withMuni.householdMarginalRate;
      expect(taxSaving).toBeGreaterThan(0);
      expect(taxSaving).toBeGreaterThan(mr * taxableDrop * 0.95);
      expect(taxSaving).toBeLessThanOrEqual(taxableDrop); // ≤ the income actually removed
    });

    it("(c) §71: a house-property LOSS sets off against other income only up to ₹2L", () => {
      const { h, a, lens, baseLine } = thirtyPctSlabHousehold();
      // NAV = 0.7 × 240k = ₹168k. Interest ₹2,500,000 ⇒ netHP = 168k − 2,500,000 = −₹2,332,000.
      // §71 caps the loss set-off at ₹2L: taxableHP = −₹200,000. So vs a zero-interest rental
      // (taxable = +₹168k), interest can reduce taxable income by AT MOST (168k + 200k) = ₹368k —
      // NOT the full ₹2.33M loss. The uncapped remainder would carry forward 8 yrs (out of scope).
      const HUGE_INTEREST = 2_500_000;

      h.data.otherIncome = [{ ...baseLine }]; // taxable HP = +0.7·240k
      const noInterest = derive(h.data, a.values, lens);

      h.data.otherIncome = [{ ...baseLine, homeLoanInterest: HUGE_INTEREST }];
      const cappedLoss = derive(h.data, a.values, lens);

      expect(cappedLoss.annualIncome.total).toBe(noInterest.annualIncome.total); // cash unchanged

      const taxSaving = noInterest.annualTax - cappedLoss.annualTax;
      const mr = cappedLoss.householdMarginalRate;
      // Max taxable income removed = NAV (0.7·240k = 168k, no longer taxed) + the ₹2L §71 loss set-off.
      const maxTaxableRemoved = 0.7 * 240_000 + 200_000;
      // The saving must NOT exceed marginalRate(+cess ~1.04) × that capped amount. If §71 were missing,
      // the engine would deduct the full ₹2.33M loss and the saving would blow past this bound.
      expect(taxSaving).toBeLessThanOrEqual(maxTaxableRemoved * (mr + 0.05));
    });

    it("(d) CASH basis identical across no-tax-fields / interest / municipal / capped-loss", () => {
      const { h, a, lens, baseLine } = thirtyPctSlabHousehold();
      h.data.otherIncome = [{ ...baseLine }];
      const plain = derive(h.data, a.values, lens).annualIncome.total;

      h.data.otherIncome = [{ ...baseLine, homeLoanInterest: 100_000 }];
      const withInterest = derive(h.data, a.values, lens).annualIncome.total;

      h.data.otherIncome = [{ ...baseLine, municipalTaxes: 30_000 }];
      const withMuni = derive(h.data, a.values, lens).annualIncome.total;

      h.data.otherIncome = [{ ...baseLine, homeLoanInterest: 2_500_000 }];
      const cappedLoss = derive(h.data, a.values, lens).annualIncome.total;

      // The cash a landlord receives is the full rent in EVERY case — tax fields never touch it.
      expect(withInterest).toBe(plain);
      expect(withMuni).toBe(plain);
      expect(cappedLoss).toBe(plain);
    });

    it("(e) §71 cap is AGGREGATE: one loss + one profitable rental net BEFORE the ₹2L cap bites", () => {
      const { h, a, lens, baseLine } = thirtyPctSlabHousehold();
      h.data.otherIncome = [];
      // #239: no self-occupied loan here — it shares the same ₹2L HP-loss cap (locked in
      // non-earner-attribution.spec.ts class 3); this case isolates the let-out §71 netting.
      h.data.liabilities = [];
      const noRental = derive(h.data, a.values, lens);

      // A: rent ₹2L, interest ₹15L → houseProperty = 2L·0.7 − 15L = −13.6L (loss)
      // B: rent ₹5L, no interest    → houseProperty = 5L·0.7 = +3.5L (profit)
      // AGGREGATE netHP = −10.1L → §71 caps the SET-OFF at −₹2L → tax LOWER than salary-only by ≈mr·2L.
      // PER-PROPERTY capping (the regression this guards) would cap A at −2L, leaving net +1.5L taxable
      // → tax HIGHER. The sign of the tax change distinguishes the two mechanics.
      h.data.otherIncome = [
        { ...baseLine, id: "rA", amount: 200_000, homeLoanInterest: 1_500_000 },
        { ...baseLine, id: "rB", amount: 500_000 },
      ];
      const twoRentals = derive(h.data, a.values, lens);

      // The set-off exists only under OLD (§71); NEW floors house property at 0 (§115BAC(2), #236),
      // so the mechanic is read on the OLD-regime sum, and the household never pays MORE.
      expect(twoRentals.annualTax).toBeLessThanOrEqual(noRental.annualTax);
      const oldWith = twoRentals.householdTaxRecommendation.oldTax;
      const oldWithout = noRental.householdTaxRecommendation.oldTax;
      expect(oldWith).toBeLessThan(oldWithout); // a capped LOSS, not net profit
      const saving = oldWithout - oldWith;
      expect(saving).toBeGreaterThan(0.28 * SEC_71_HP_LOSS_SETOFF_CAP); // ≈30%+cess on the ₹2L set-off
      expect(saving).toBeLessThanOrEqual(SEC_71_HP_LOSS_SETOFF_CAP); // can't save more than the capped loss
      // Cash unchanged: BOTH full rents (₹2L + ₹5L) flow to income regardless of the tax treatment.
      expect(twoRentals.annualIncome.total).toBe(noRental.annualIncome.total + 700_000);
    });
  });

  it("gh-issue #9: projected expenses grow at a constant NOMINAL inflation (real/nominal coherence)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const k = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    const p = k.projection;
    expect(p.length).toBeGreaterThan(15);

    // Year 0 expense = today's expense (inflation^0). The classic FIRE bug is a real-vs-nominal
    // mismatch; this pins that expenses compound at a CONSTANT nominal rate, not a real/zero one.
    const base = p[0].inflatedAnnualExpenses;
    const ratio = p[1].inflatedAnnualExpenses / base;
    expect(ratio).toBeGreaterThan(1.05); // 4-bucket blended inflation ≈ 7.9% — NOT ~1.0 (real/zero)
    expect(ratio).toBeLessThan(1.1);
    for (const n of [5, 10, 15]) {
      const expected = base * Math.pow(ratio, n);
      expect(Math.abs(p[n].inflatedAnnualExpenses - expected) / expected).toBeLessThan(0.001);
    }

    // Corpus accumulates (nominal blended return + contributions) — not flat/shrinking.
    expect(p[10].corpus).toBeGreaterThan(p[0].corpus);
  });

  it("an empty household yields a zero corpus and zero progress (defensive)", () => {
    const a = useAssumptionsStore();
    const h = useHouseholdStore();
    // Empty household from the store's default shape.
    const k = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    expect(k.totalCorpus).toBe(0);
    expect(k.progressPercent).toBe(0);
  });

  it("A14.2 — the Sharmas' ₹4L NPS is split on the balance at exit, above ₹8L, not on today's", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const k = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    expect(k.npsAnnuityIncome).toBeGreaterThan(0);
    // 20% annuity (₹80k of today's ₹4L) plus 30% tax and cess on the lump above the 60% exemption (₹24,960).
    expect(k.fireWithdrawableCorpus).toBe(k.totalCorpus - 104_960);
  });

  it("A14.2 — an NPS corpus above ₹8L lowers the required FIRE number vs the same household without NPS", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    // Rent lowers the need and moves the date, which this test is not about.
    h.data.otherIncome = h.data.otherIncome.filter((o) => o.type !== "Rental");
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };

    const withoutNps = derive(h.data, a.values, lens);

    // Add a large NPS holding (> ₹5L) so the mandatory annuity kicks in.
    h.addInvestment({ type: "NPS", label: "NPS top-up", value: 5_000_000, monthlyContribution: 0, ownerId: "rohit" });
    const withNps = derive(h.data, a.values, lens);

    // Annuity income is positive (20% × 50L × 6% = ₹60k/yr gross).
    expect(withNps.npsAnnuityIncome).toBeGreaterThan(0);
    // The FIRE number drops by ~ annuityIncome / SWR (the annuity's present value).
    expect(withNps.fireNumber).toBeLessThan(withoutNps.fireNumber);
    // The withdrawable corpus excludes the annuitised part (no double-count).
    expect(withNps.fireWithdrawableCorpus).toBeLessThan(withNps.totalCorpus);

    // #17 cross-leg "annuity-once" SUBSTANCE lock (no double-offset): the adequacy leg
    // must reduce the FIRE number by EXACTLY ONE annuity's present value. The base FIRE
    // number (pre healthcare-reservation multiplier) is calculateFIRENumber(netAnnualExpenses)
    // where net = annualExpensesToday − npsAnnuityIncome — the annuity subtracted ONCE.
    // If a refactor double-offset it (gross − 2·annuity, the optimistic bug), this exact
    // reconstruction from the engine's own exposed inputs would fail. (NB: assert against
    // baseFireNumber, not fireNumber — the latter applies the healthcare-reservation
    // multiplier on top. The bridge leg separately receives GROSS expenses — annuity
    // credited once there via the NPS holding's own income stream — guarded by the
    // contract at derive.ts ~line 605.)
    // #176 re-anchor: baseFireNumber divides the RETIREMENT expense base (ended recurring
    // lines excluded), not the accumulation total — reconstruct from the same base the kernel
    // exposes as `retirementAnnualExpensesToday`, or this lock would false-fail on any seed with
    // an EMI/lease that ends before retirement (the Sharmas' home loan does).
    // ADR-0009: the pension is netted gross, and the tax on it is part of what the corpus pays.
    expect(withNps.taxProfile.pensionAnnual).toBe(withNps.npsAnnuityIncome);
    const expectedBase = corpusFor(
      withNps.retirementAnnualExpensesToday,
      withNps.effectiveSWR,
      withNps.taxProfile,
    );
    expect(withNps.baseFireNumber).toBe(expectedBase);
    // The drop vs no-NPS is one annuity PV, never two (a second offset would drop further).
    const oneAnnuityDrop = withoutNps.baseFireNumber - withNps.baseFireNumber;
    const twoAnnuityDrop =
      withoutNps.baseFireNumber -
      calculateFIRENumber(
        withNps.retirementAnnualExpensesToday - 2 * withNps.npsAnnuityIncome,
        withNps.effectiveSWR,
        withNps.anchorAge,
      );
    expect(oneAnnuityDrop).toBeGreaterThan(0);
    expect(oneAnnuityDrop).toBeLessThan(twoAnnuityDrop);
  });

  it("M1 (#9): an enabled glide path de-risks late years → LOWER terminal corpus than the flat path", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };

    // Make the portfolio all-equity so the flat blended return == equityReturn (0.12),
    // which sits ABOVE the entire glide schedule (75→40% equity ⇒ 10.75%→9%). This
    // isolates the de-risking effect: every glide year compounds at or below the flat
    // rate, so the terminal corpus MUST be lower under glide. (A mixed portfolio would
    // conflate the 2-asset glide blend with the de-risking and muddy the direction.)
    h.data.investments = [];
    // All the saving is typed against the stock, or the rest would go half to deposits.
    h.addInvestment({ type: "Stocks", label: "Equity", value: 5_000_000, monthlyContribution: 1_000_000, ownerId: "rohit" });

    const glideOff = { enabled: false, startEquityPercent: 75, endEquityPercent: 40, taperWindowYears: 10 };
    const glideOn = { enabled: true, startEquityPercent: 75, endEquityPercent: 40, taperWindowYears: 10 };

    h.data.glidePath = { ...glideOff };
    const off = derive(h.data, a.values, lens);
    h.data.glidePath = { ...glideOn };
    const on = derive(h.data, a.values, lens);

    expect(off.blendedReturn).toBeCloseTo(0.12, 5); // all-equity flat baseline
    // #20: real-framing enlarged yfat, so on/off projections now run to
    // DIFFERENT horizons (glide-on FIREs later → longer projection). Comparing
    // each path's OWN last point conflates horizon length with the de-risking
    // effect this test isolates — compare at a COMMON year index instead.
    const commonIdx = Math.min(off.projection.length, on.projection.length) - 1;
    const lastOff = off.projection[commonIdx].corpus;
    const lastOn = on.projection[commonIdx].corpus;
    expect(lastOn).toBeLessThan(lastOff);
    // The glide must NOT pull the FIRE crossover earlier (no optimistic bias).
    if (on.crossovers.regular.year != null && off.crossovers.regular.year != null) {
      expect(on.crossovers.regular.year).toBeGreaterThanOrEqual(off.crossovers.regular.year);
    }
    // The HEADLINE "years to FIRE" (FireHero uses yearsToRegular) must ALSO be
    // glide-aware — strictly later under de-risking, never earlier. This is the
    // lock that would fail if the headline regressed to the flat-return path.
    expect(on.yearsToRegular).toBeGreaterThan(off.yearsToRegular);
  });

  it("M1 (#9): enabling glide on a MIXED (sub-75%-equity) household never pulls FIRE earlier", () => {
    // Regression lock for the optimistic-shift bug rules 24/25 caught on the Sharmas:
    // a naive 2-asset rebase to 75% equity RAISED the return (their real equity weight
    // is below 75%) and pulled FIRE *earlier*. The anchored model (start from the actual
    // blended return, only ever shed equity downward) must guarantee glide ⇒ later-or-equal.
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a); // Sharmas — mixed portfolio, actual equity weight < 75%
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };

    h.data.glidePath = { enabled: false, startEquityPercent: 75, endEquityPercent: 40, taperWindowYears: 10 };
    const off = derive(h.data, a.values, lens);
    h.data.glidePath = { enabled: true, startEquityPercent: 75, endEquityPercent: 40, taperWindowYears: 10 };
    const on = derive(h.data, a.values, lens);

    expect(on.yearsToRegular).toBeGreaterThanOrEqual(off.yearsToRegular);
    // Compare at a COMMON year index (see the all-equity test above for why).
    const commonIdx = Math.min(off.projection.length, on.projection.length) - 1;
    const lastOff = off.projection[commonIdx].corpus;
    const lastOn = on.projection[commonIdx].corpus;
    expect(lastOn).toBeLessThanOrEqual(lastOff);
  });

  it("M1 (#9): a non-glide seed accumulates monotonically at the flat blended return", () => {
    // NB: the BYTE-IDENTITY of the non-glide path is locked at the fire-math layer
    // (fire-math.spec.ts constant-function `toEqual`) + the Sharmas seed lock; this
    // test only guards that the default (glide-off) seed still accumulates sanely.
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a); // default glidePath.enabled === false
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };
    const p = derive(h.data, a.values, lens).projection;
    expect(p[2].corpus).toBeGreaterThan(p[1].corpus);
    expect(p[1].corpus).toBeGreaterThan(p[0].corpus);
  });

  it("#20: headline FIRE is real-framed (CPI), REACHABLE, and agrees with the chart crossover", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a); // Sharmas
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };
    const k = derive(h.data, a.values, lens);

    // (a) #21 trip-wire — regular FIRE MUST be reachable within the plan horizon.
    // The deflator bug (4-bucket healthcare blend ~7.9% instead of general CPI ~6%
    // to deflate market RETURNS) crushed the real return to ~0.9% and made the
    // crossover null (~age 115). A null/unreachable crossover for the flagship
    // accumulator seed is the failure this asserts against.
    expect(k.crossovers.regular.year, "Sharmas must reach regular FIRE within horizon").not.toBeNull();
    expect(k.crossovers.regular.age!).toBeLessThanOrEqual(k.planToAge);

    // (b) #20 agreement invariant — the headline years-to-FIRE and the chart
    // crossover must AGREE (they disagreed pre-fix: the headline was optimistic via
    // nominal-vs-frozen-target while the chart already inflated its target). The
    // residual gap is the flat-REAL (headline) vs flat-NOMINAL (chart) contribution
    // assumption + monthly-vs-annual granularity — bounded, not arbitrary.
    expect(Math.abs(k.corpusOnlyYearsToRegular - k.crossovers.regular.yearsFromNow!)).toBeLessThan(6);

    // (c) #20 real-frame direction — deflating returns by general CPI makes the
    // headline strictly LATER than the buggy nominal-return-vs-frozen-target years
    // (the optimistic-early guard; the old headline was ~22.8y, the honest one ~50y).
    const nominalFrameYears = calculateYearsToTarget(
      k.fireWithdrawableCorpus,
      k.fireNumber,
      k.monthlyContribution,
      k.blendedReturn,
    );
    expect(k.corpusOnlyYearsToRegular).toBeGreaterThan(nominalFrameYears);
  });

  it("#15 bridge: a fully-liquid household's headline is byte-identical (bridge covered, no move)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const lens = { isFamilyView: true, viewingMemberId: null, currentFY: "2025-26" };
    // Replace the portfolio with a single fully-liquid equity holding → no locked
    // window → bridge trivially covered → headline == corpus-only adequacy age.
    h.data.investments = [];
    h.addInvestment({ type: "Stocks", label: "Equity", value: 5_000_000, monthlyContribution: 50_000, ownerId: "rohit" });
    const k = derive(h.data, a.values, lens);
    expect(k.bridgeCoverage).not.toBeNull();
    expect(k.bridgeCoverage!.covered).toBe(true);
    expect(k.yearsToRegular).toBe(k.corpusOnlyYearsToRegular);
  });

  it("#15 bridge: a corpus-adequate but LOCKED early-retiree's headline moves LATER than corpus-only", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const lens = { isFamilyView: true, viewingMemberId: null, currentFY: "2025-26" };
    // Construct a household that is corpus-adequate very soon (huge current corpus,
    // so corpusOnlyYearsToRegular ≈ 0 at an early age) but with MOST of it locked
    // in a no-opening-year PPF (assumed locked till 60) → the liquid runway can't
    // bridge the early-retirement years → headline pushed later.
    h.data.investments = [];
    h.data.members.forEach((m) => { if (m.role === "ADULT") m.targetRetirementAge = 45; });
    h.addInvestment({ type: "FD", label: "Liquid", value: 2_000_000, monthlyContribution: 0, ownerId: "rohit" });
    h.addInvestment({ type: "PPF", label: "Big PPF", value: 200_000_000, monthlyContribution: 0, ownerId: "rohit" });
    const k = derive(h.data, a.values, lens);
    // Corpus is adequate almost immediately (₹20Cr ≫ FIRE number).
    expect(k.corpusOnlyYearsToRegular).toBeLessThan(5);
    expect(k.bridgeCoverage).not.toBeNull();
    expect(k.bridgeCoverage!.covered).toBe(false);
    expect(k.bridgeCoverage!.lockedCorpus).toBeGreaterThan(k.bridgeCoverage!.reachableCorpus);
    // The honest headline is LATER than the corpus-only adequacy age.
    expect(k.yearsToRegular).toBeGreaterThan(k.corpusOnlyYearsToRegular);
  });

  it("A2 (#7): the NPS annuity offset is the POST-TAX pension, not the gross figure", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    // Rent lowers the need and moves the date, which this test is not about.
    h.data.otherIncome = h.data.otherIncome.filter((o) => o.type !== "Rental");
    // Whole-household lens → the NPS corpus the kernel sees is deterministic.
    const lens = { isFamilyView: true, viewingMemberId: null, currentFY: "2025-26" };
    // Large NPS so the mandatory annuity fires (> ₹8L).
    h.addInvestment({ type: "NPS", label: "NPS top-up", value: 8_000_000, monthlyContribution: 0, ownerId: "rohit" });

    const k = derive(h.data, a.values, lens);
    const npsCorpus = k.lensedInvestments
      .filter((i) => i.type === "NPS")
      .reduce((s, i) => s + i.value, 0);
    const gross = calculateNpsWithdrawal({ totalCorpus: npsCorpus }).annuityIncomeAnnual;

    expect(gross).toBeGreaterThan(0);
    expect(k.householdMarginalRate).toBeGreaterThan(0); // Sharmas sit in a taxable slab
    // The offset must equal the post-tax helper output — and be strictly below
    // gross. This is the lock that would FAIL if derive regressed to the old
    // optimistic gross-annuity offset.
    // Then restated at its average purchasing power over retirement: it is level in rupees.
    // ADR-0009: the pension is netted before tax, and its tax is charged inside the draw, so the
    // corpus must still pay out more than spending minus the pension.
    expect(k.taxProfile.pensionAnnual).toBe(k.npsAnnuityIncome);
    expect(k.baseFireNumber * k.effectiveSWR).toBeGreaterThan(
      k.retirementAnnualExpensesToday - k.npsAnnuityIncome,
    );
    expect(k.npsAnnuityIncome).toBeGreaterThan(0);
    expect(k.npsAnnuityIncome).toBeLessThan(gross);
  });
});

describe("bridgeRentalPostTaxAnnual — #29 bridge rental cash (Sec 24a), unit-tested directly (#32)", () => {
  const rental = (over: Partial<OtherIncomeLine> = {}): OtherIncomeLine => ({
    id: "r1",
    type: "Rental",
    source: "Direct",
    amount: 240_000,
    frequency: "A",
    ownerId: "m1",
    isTaxExempt: false,
    ...over,
  });

  it("let-out rental nets gross·(1−mr·0.7) — strictly MORE than the pre-fix gross·(1−mr)", () => {
    const mr = 0.3;
    const R = 240_000;
    const net = bridgeRentalPostTaxAnnual([rental()], mr);
    // Sec 24a: only 70% of NAV taxable → 240000·(1 − 0.3·0.7) = 240000·0.79 = 189600
    expect(net).toBeCloseTo(R * (1 - mr * (1 - SEC_24A_DEDUCTION_RATE)), 0);
    // pre-fix taxed the full gross → 240000·0.7 = 168000; the fix nets strictly more
    expect(net).toBeGreaterThan(R * (1 - mr));
  });

  it("tax-exempt rental nets FULL gross (no tax) — the exempt-asymmetry fix", () => {
    expect(bridgeRentalPostTaxAnnual([rental({ isTaxExempt: true })], 0.3)).toBe(240_000);
  });

  it("sums multiple rental lines and ignores non-rental other-income", () => {
    const net = bridgeRentalPostTaxAnnual(
      [
        rental({ id: "a", amount: 100_000 }),
        rental({ id: "b", amount: 50_000 }),
        rental({ id: "c", type: "Interest", amount: 999_999 }),
      ],
      0.3,
    );
    // (100000 + 50000)·0.79 = 118500; the Interest line is excluded
    expect(net).toBeCloseTo(150_000 * (1 - 0.3 * 0.7), 0);
  });

  it("zero marginal rate → full rent (nothing taxed)", () => {
    expect(bridgeRentalPostTaxAnnual([rental({ amount: 120_000 })], 0)).toBe(120_000);
  });
});

describe("seed-anchor regression locks (gh-issue #17 — catch silent adequacy-leg drift)", () => {
  beforeEach(() => setActivePinia(createPinia()));
  it("Sharmas default-lens headline is pinned (a future #23 refactor can't silently drift it)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const k = derive(h.data, a.values, { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" });
    // Pinned to the known-good values (re-anchored 2026-08-27, T-376/gh-#165). The byte-identical
    // wrapper/kernel test only proves the two agree with EACH OTHER; this anchors the ACTUAL headline
    // so a future adequacy-leg refactor (#23) that silently drifts it is a CI failure. FIRE age ≈ 59
    // (anchor 30 + ~24.42y), comfortably under the #22 sanity ceiling.
    // Re-anchor note: this moved from 25.58y/₹105,482,068 → 25.67y/₹105,982,068 (a +₹5,00,000 shift)
    // when T-376 fixed the Tier-0 honesty bug (gh-#165): the Sharmas seed's kind-less "Foreign
    // vacation" plannedFuture line (`seed-persona.ts`, no `kind` set → defaults to 'general') now
    // correctly enters the FIRE-number family-layer lump, matching every other planned goal.
    //
    // RE-ANCHORED 2026-08-27 (ADR-0006): 25.67y → 24.42y. `fireNumber` is UNCHANGED (₹10.60 Cr —
    // it is a today's-rupee figure and no inflation input can move it), which is itself the proof
    // that the target, not the target's SIZE, is what changed. Four effects net out:
    //   + later  — the target now drifts up at g ≈ 0.23%/yr instead of standing still
    //   + later  — (1+r)^(1/12) replaces r/12, removing the over-compounding
    //   + later  — the target is resolved continuously, not frozen at the year's start
    //   − earlier— the 2%-real step-up (tapering at 50) now defaults ON, and the re-grounded
    //              basket cut the drift from 1.79%/yr to 0.23%/yr
    // The frame leg ALONE (old inputs, new kernel) moves this persona to 36.67y / age 67 — locked
    // separately in `inflation-frame-invariant.spec.ts` assertion 4.
    //
    // RE-ANCHORED AGAIN 2026-08-27 (ADR-0006 Phase 1c): 24.42y → 25.42y, FIRE age 30 + 25.42 =
    // 55.42. `fireNumber` is AGAIN unchanged at ₹10.60 Cr — the target's size never moves, only
    // its trajectory. The +1.00y is the healthcare corpus reservation: it is 20% of the base and
    // now drifts at `healthcareInflation` (9%) rather than the household basket (6.24%), because
    // it buffers medical SHOCKS priced at medical inflation while the basket's healthcare bucket
    // covers recurring healthcare spend inside the base. Over 25 years that leg roughly doubles
    // relative to the basket path, and the honest FIRE date moves LATER by a year. The Sharmas'
    // dated goals are small, so decision (b)'s goal cap (which pushes earlier) barely registers.
    //
    // RE-ANCHORED 2026-09-29 (#176 EMI-exclusion fix + ADR-0007/#185 income-path, merged): both
    // land on this branch. #176 excludes the ended home-loan EMI from the retirement expense base
    // (see derivedEndYear pin in amortization.spec.ts) -- moving FIRE EARLIER because the corpus no
    // longer capitalises a payment the household will have finished making. ADR-0007/#185 replaces
    // the savings-residual step-up proxy with a real per-earner income-growth path (2%/yr real,
    // tapering at 50; lifestyle creep defaults to 0) -- also moving FIRE earlier, since income is a
    // larger base than the residual. Values below are the ACTUAL merged-kernel output, MEASURED
    // (not hand-derived) -- see the evidence table in the merge commit.
    //
    // RE-ANCHORED 2026-09-29 (#87 per-assessee household tax): 21.00y -> 19.0833y, FIRE ~1.92y
    // EARLIER. `fireNumber` is UNCHANGED at Rs 8,73,72,837 -- the target's SIZE never moved, only
    // how fast this household reaches it, which is exactly the signature of a CASHFLOW change and
    // not a target change. The one changed term: `derive()` no longer taxes the household as ONE
    // pooled filer. India taxes each adult separately, so the Sharmas' true bill is Rohit
    // Rs 5,48,496 + Priya Rs 1,68,064 = Rs 7,16,560, not the pooled Rs 11,65,840 -- Rs 4,49,280/yr
    // of phantom tax that used to be subtracted from savings before it reached the corpus. The
    // direction is the honest one: a household that owes less tax reaches FIRE sooner.
    //
    // RE-ANCHORED 2026-10-11 (#218 PR B, one basic base): 19.0833y -> 19.3333y, FIRE one month
    // LATER, `fireNumber` again unchanged. The EPF auto-flow now uses basic = 50% of CTC (was a local
    // 40%), so both EPF rows rise 25% (Rs 4,12,800 -> Rs 5,16,000/yr). The savings residual is the
    // same, but more of it now sits in the EPF row's lower return - the conservative direction.
    //
    // RE-ANCHORED 2026-12-29 (ADR-0009, tax on withdrawals in the FIRE number): 19.3333y -> 20.5y,
    // FIRE fourteen months LATER. The corpus must now pay the tax on what is drawn and on selling for
    // goals, on top of the spending: fireNumber Rs 8,71,00,788 -> Rs 9,49,38,385 (+9%).
    //
    // RE-ANCHORED 2026-12-31 (late date held to its own stop age): 20.5y -> 20.0833y. The date falls
    // after the planned age of 47, so it is solved with the need of stopping then, not at 47.
    // fireNumber stays the planned age's.
    //
    // RE-ANCHORED 2026-12-31 (F10, health cover counted by default): 20.0833y -> 20.3333y, three
    // months later. The estimate for the family adds Rs 39,99,274 to fireNumber; the rest is
    // Rs 9,49,05,265 (was 9,49,38,385: the tax mix is that of the later date).
    //
    // RE-ANCHORED 2026-12-31 (the insurer's chart read directly: children at their own rates and
    // the floater discount): 20.3333y -> 20.25y, one month sooner, as the estimate is lower.
    //
    // RE-ANCHORED (ADR-0010, dated goals are paid out of the savings on their dates): 20.25y ->
    // 24.5y. The goals were in the FIRE number but never left the savings.
    //
    // RE-ANCHORED (withdrawal rate steps down gradually with the years after stopping): 24.5y ->
    // 25.25y. FIRE_NUMBER is re-pinned with it.
    //
    // RE-ANCHORED (release 22, one rule for where money sits): 25.25y -> 23.92y. Saving not typed
    // against a holding now goes half to share funds instead of following today's mix.
    // RE-ANCHORED (rent goes on after work stops, A0): 24y -> 22.83y. The sample's Rs 15K rent was
    // taxed after stopping but never counted as income.
    // Per-person PF limit on own money only: 22.83y -> 22.33y.
    // PF above the limit as pay rises: 22.33y -> 22.42y.
    // Employer PF inside CTC no longer taxed as salary: 22.42y -> 22y.
    // Both salaries run to the FIRE date (the partner's used to stop at their typed age): -> 21.75y.
    // The family buffer drops the share of payments that have ended by then: -> 21.5y.
    // Kept rent grows with prices, not with the spending basket: one month later.
    expect(k.yearsToRegular).toBeCloseTo(21.583, 2);
    expect(Math.round(k.fireNumber / 1e3)).toBe(94_392); // both salaries to the date, and money planned to the younger partner's 90
    expect(Math.round(k.healthPremiumReserve)).toBe(4_609_302); // one more year, to the younger partner's 90 // release 22 counts the family's ages from the earner's birthday
  });
});

/**
 * #87 -- the household's income tax is the SUM of each earning adult's OWN tax, never one pooled
 * filer. These are DIRECTION locks, not value pins (the golden master pins the values): they say
 * what must be true of ANY future kernel, so the pooled single-filer model can never come back.
 */
describe("#87 -- per-assessee household tax (direction locks)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  const LENS87 = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;

  it("kernel annualTax EQUALS the sum of the per-assessee returns, to the rupee", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, LENS87.currentFY);
    const k = derive(h.data, a.values, LENS87);
    const summed = k.perAssesseeTax.perAssessee.reduce((s, x) => s + x.tax, 0);
    expect(k.annualTax).toBe(summed);
    // ...and there is one return per EARNING adult, not one for the household.
    expect(k.perAssesseeTax.perAssessee.length).toBe(k.lensedEarners.length);
  });

  it("a dual-earner household is taxed BELOW the pooled single-filer model it replaced", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a, LENS87.currentFY);
    const k = derive(h.data, a.values, LENS87);
    expect(k.perAssesseeTax.perAssessee.length).toBeGreaterThan(1);
    // The pooled model this replaced: ONE computeTax over the same taxable gross with the same
    // household deduction bundle. Pooling can only ever cost MORE (one basic exemption, one
    // standard deduction, one 87A rebate, and the second earner riding the first's marginal
    // slabs), so this strict inequality is the defect's own signature.
    const pooledGross =
      k.annualIncome.salaryIncome + k.annualIncome.businessShare + k.annualIncome.otherTaxable;
    const pooled = computeTax({
      grossIncome: pooledGross,
      regime: k.householdTaxRecommendation.recommended,
      fy: LENS87.currentFY,
      deductions: k.estimatedDeductionsForOld,
    });
    expect(k.annualTax).toBeLessThan(pooled.totalTax);
  });

  it("a homemaker SPOUSE's Joint share is clubbed to the earning spouse: ONE return (#87 round 3)", () => {
    // Vermas: one salaried adult + a homemaker spouse co-owning a Joint rental and a Joint FD.
    // §64(1)(iv)/§27(i), D-2026-10-08-02: a spouse with no own income source does not file on her
    // share while the other spouse earns; it is taxed on Abhay. (Round 1 filed her separately and
    // lowered the household tax by ₹29,827 — optimistic for this persona.)
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadVermasSeed(h, a, LENS87.currentFY);
    const k = derive(h.data, a.values, LENS87);
    expect(k.perAssesseeTax.perAssessee.map((x) => x.memberId)).toEqual(["arjun"]);
    expect(k.annualTax).toBe(k.perAssesseeTax.perAssessee.reduce((s, x) => s + x.tax, 0));
  });

  it("the #225 cash identity still closes: income - tax === savings + expenses", () => {
    for (const load of [
      (h: ReturnType<typeof useHouseholdStore>, a: ReturnType<typeof useAssumptionsStore>) =>
        loadSeedPersona(h, a, LENS87.currentFY),
      (h: ReturnType<typeof useHouseholdStore>, a: ReturnType<typeof useAssumptionsStore>) =>
        loadVermasSeed(h, a, LENS87.currentFY),
    ]) {
      setActivePinia(createPinia());
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      load(h, a);
      const k = derive(h.data, a.values, LENS87);
      expect(
        Math.abs(k.annualIncome.total - k.annualTax - (k.annualSavings + k.annualExpensesToday)),
      ).toBeLessThanOrEqual(1);
    }
  });
});

describe("T-376/gh-#165 — 'general' planned goals enter the FIRE number (Tier-0 honesty fix)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("a general planned goal (house upgrade) increases fireNumber and pushes FIRE strictly later", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;

    const before = derive(h.data, a.values, lens);
    const lumps = (r: typeof before) => r.familyLayer.allPlannedGoals.reduce((s, g) => s + g.todayAmount, 0);
    const lumpsBefore = lumps(before);

    h.addPlannedFuture({
      label: "House upgrade",
      todayAmount: 10_000_000, // ₹1 Cr
      targetYear: new Date().getFullYear() + 6,
      isMultiYear: false,
      kind: "general",
    });

    const after = derive(h.data, a.values, lens);

    // The lump is a one-shot addition to the family-layer corpus — not divided by SWR. (The tax
    // share moves too, as the date does, so the goals themselves are what is compared.)
    expect(lumps(after) - lumpsBefore).toBe(10_000_000);
    expect(after.familyLayerCorpus - before.familyLayerCorpus).toBeGreaterThan(10_000_000);
    expect(after.fireNumber).toBeGreaterThan(before.fireNumber);
    expect(after.corpusOnlyYearsToRegular).toBeGreaterThan(before.corpusOnlyYearsToRegular);
    expect(after.yearsToRegular).toBeGreaterThan(before.yearsToRegular);
  });

  it("removing the general goal restores a byte-identical headline to today (no regression)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;

    const before = derive(h.data, a.values, lens);

    const added = h.addPlannedFuture({
      label: "House upgrade",
      todayAmount: 10_000_000,
      targetYear: new Date().getFullYear() + 6,
      isMultiYear: false,
      kind: "general",
    });
    h.removePlannedFuture(added.id);

    const after = derive(h.data, a.values, lens);
    expect(after.fireNumber).toBe(before.fireNumber);
    expect(after.yearsToRegular).toBe(before.yearsToRegular);
  });

  it("a 'medical'-kind and a kind-less (v4-faithful default) planned goal ALSO enter the FIRE number", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    // Rent lowers the need and moves the date, which this test is not about.
    h.data.otherIncome = h.data.otherIncome.filter((o) => o.type !== "Rental");
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;

    const before = derive(h.data, a.values, lens);

    h.addPlannedFuture({
      label: "Major surgery reserve",
      todayAmount: 2_000_000,
      targetYear: new Date().getFullYear() + 3,
      isMultiYear: false,
      kind: "medical",
    });
    h.addPlannedFuture({
      label: "Unclassified goal",
      todayAmount: 1_000_000,
      targetYear: new Date().getFullYear() + 2,
      isMultiYear: false,
      // kind intentionally omitted — v4-faithful default must still count.
    });

    const after = derive(h.data, a.values, lens);
    // The buffer in the layer can move by a rupee of tax rounding (about ₹32 of corpus).
    expect(Math.abs(after.familyLayerCorpus - before.familyLayerCorpus - 3_000_000 * saleTaxGrossUp(after.taxProfile.mixes.at(-1)!))).toBeLessThan(100);
    expect(after.fireNumber).toBeGreaterThan(before.fireNumber);
  });
});

describe("T-377/QN-2 — the additive `overrides` seam the required-contribution solver drives", () => {
  beforeEach(() => setActivePinia(createPinia()));

  const lens = (ui: ReturnType<typeof useUiStore>) => ({
    isFamilyView: ui.isFamilyView,
    viewingMemberId: ui.viewingMemberId,
    currentFY: ui.currentFY,
  });

  it("omitting overrides is byte-identical to passing an empty object (the default path can never move)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    const ui = useUiStore();
    loadSeedPersona(h, a);

    const base = derive(h.data, a.values, lens(ui));
    const withEmpty = derive(h.data, a.values, lens(ui), {});

    expect(withEmpty.yearsToRegular).toBe(base.yearsToRegular);
    expect(withEmpty.householdFireAge).toBe(base.householdFireAge);
    expect(withEmpty.fireNumber).toBe(base.fireNumber);
    expect(withEmpty.monthlyContribution).toBe(base.monthlyContribution);
    expect(withEmpty.targetRetirementAge).toBe(base.targetRetirementAge);
  });

  it("a non-finite / negative override is ignored (never NaN-poisons the kernel — rule 31)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    const ui = useUiStore();
    loadSeedPersona(h, a);

    const base = derive(h.data, a.values, lens(ui));
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      const out = derive(h.data, a.values, lens(ui), { monthlyContributionReal: bad });
      expect(out.monthlyContribution).toBe(base.monthlyContribution);
      expect(out.yearsToRegular).toBe(base.yearsToRegular);
    }
    const badAge = derive(h.data, a.values, lens(ui), { targetRetirementAge: Number.NaN });
    expect(badAge.targetRetirementAge).toBe(base.targetRetirementAge);
  });

  it("`monthlyContributionReal` replaces the corpus inflow — more money never makes FIRE later", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    const ui = useUiStore();
    loadSeedPersona(h, a);
    // Rent lowers the need and moves the date, which this test is not about.
    h.data.otherIncome = h.data.otherIncome.filter((o) => o.type !== "Rental");

    const base = derive(h.data, a.values, lens(ui));
    const doubled = derive(h.data, a.values, lens(ui), {
      monthlyContributionReal: base.monthlyContribution * 2,
    });

    expect(doubled.monthlyContribution).toBe(base.monthlyContribution * 2);
    // Expense-driven, except that the NPS pension offsetting it depends on the age work stops.
    expect(Math.abs(doubled.fireNumber / base.fireNumber - 1)).toBeLessThan(0.01);
    expect(doubled.yearsToRegular).toBeLessThanOrEqual(base.yearsToRegular);
  });

  // #176 — a recurring line that ENDS (a home-loan EMI, a school fee, a lease) must be counted in
  // the ACCUMULATION leg while it is live (it genuinely eats the savings residual) but EXCLUDED
  // from the RETIREMENT expense base once it has ended, because the corpus never has to fund it.
  //
  // Before the fix `derive()` never read `endYear`, so one undifferentiated recurring total fed
  // BOTH legs and the EMI inflated `baseFireNumber` by `annualEMI / SWR` forever — on the QN-1
  // reference persona (Amit, ₹1 L/mo EMI clearing at 45, retiring at 50) roughly ₹3.4 Cr of
  // target for money he will not be spending. Optimistic in the WRONG direction for the target
  // persona: it tells a salaried accumulator he needs ~₹3.4 Cr more than he does.
  describe("#176 — a recurring line that ends before retirement", () => {
    /** Amit: 35 today, ₹1 L/mo EMI ending the calendar year he turns 45, retiring at 50. */
    function amit(endYear: number | undefined) {
      const h = useHouseholdStore();
      h.data.members = [
        {
          id: "amit", name: "Amit", dateOfBirth: `${PINNED_CURRENT_YEAR - 35}-01-01`, role: "ADULT",
          targetRetirementAge: 50, planToAge: 85, relation: "",
          city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Married",
          employmentStatus: "Employed", salary: { annualCTC: 3_600_000, hikePercent: 8 },
        },
      ] as typeof h.data.members;
      h.data.expenses.avgMonthly = 60_000;
      h.data.expenses.recurring = [
        {
          id: "emi-home", label: "EMI — Home loan", amount: 100_000, frequency: "M",
          source: "auto-loan", sourceRefId: "loan-1", endYear,
        },
      ] as typeof h.data.expenses.recurring;
      return h;
    }

    it("is EXCLUDED from the retirement expense base — a strictly lower FIRE number than the same line with no endYear", () => {
      const a = useAssumptionsStore();
      setActivePinia(createPinia());
      const forever = derive(amit(undefined).data, a.values, LENS_176);
      setActivePinia(createPinia());
      const ends = derive(amit(PINNED_CURRENT_YEAR + 10).data, a.values, LENS_176);

      // The EMI clears at 45, five years before the age-50 retirement the plan funds.
      expect(ends.fireNumber).toBeLessThan(forever.fireNumber);
      // Magnitude: the base leg must drop by almost exactly the capitalised annual EMI.
      // ADR-0009: both bases include the tax on drawing them.
      const expectedBaseDrop =
        corpusFor(forever.retirementAnnualExpensesToday, forever.effectiveSWR, forever.taxProfile) -
        corpusFor(forever.retirementAnnualExpensesToday - 100_000 * 12, ends.effectiveSWR, ends.taxProfile);
      expect(forever.baseFireNumber - ends.baseFireNumber).toBeCloseTo(expectedBaseDrop, -2);
    });

    it("is still counted in the ACCUMULATION leg — the savings residual is unchanged by endYear", () => {
      const a = useAssumptionsStore();
      setActivePinia(createPinia());
      const forever = derive(amit(undefined).data, a.values, LENS_176);
      setActivePinia(createPinia());
      const ends = derive(amit(PINNED_CURRENT_YEAR + 10).data, a.values, LENS_176);

      // The loan is live today, so today's residual (and the corpus inflow it drives) must not move.
      expect(ends.annualSavings).toBe(forever.annualSavings);
      expect(ends.monthlyContribution).toBe(forever.monthlyContribution);
      // ...and the displayed household expense total is still the real bill being paid today.
      expect(ends.annualExpensesToday).toBe(forever.annualExpensesToday);
    });

    it("a line ending AT the first retirement year is RETAINED (conservative boundary)", () => {
      const a = useAssumptionsStore();
      // Retires at 50, i.e. 15 years from the pinned year; endYear == that year means the line is
      // still being paid in the first retirement year, so the corpus must fund it.
      setActivePinia(createPinia());
      const atBoundary = derive(amit(PINNED_CURRENT_YEAR + 15).data, a.values, LENS_176);
      setActivePinia(createPinia());
      const forever = derive(amit(undefined).data, a.values, LENS_176);
      expect(atBoundary.baseFireNumber).toBe(forever.baseFireNumber);

      // One year earlier is genuinely over before retirement ⇒ excluded.
      setActivePinia(createPinia());
      const justBefore = derive(amit(PINNED_CURRENT_YEAR + 14).data, a.values, LENS_176);
      expect(justBefore.baseFireNumber).toBeLessThan(forever.baseFireNumber);
    });

    it("a line with no endYear is untouched by the fix (the no-op guarantee)", () => {
      const a = useAssumptionsStore();
      setActivePinia(createPinia());
      const h = amit(undefined);
      const k = derive(h.data, a.values, LENS_176);
      // ₹60k lump + ₹1 L EMI = ₹1.6 L/mo, and with no endYear the retirement base still
      // capitalises the WHOLE bill — the pre-fix behaviour, preserved exactly for these lines.
      expect(k.annualExpensesToday).toBe(160_000 * 12);
      expect(k.baseFireNumber).toBeCloseTo(corpusFor(160_000 * 12, k.effectiveSWR, k.taxProfile), -2);
    });
  });

  // #176 — cross-seed proof the horizon split is a general property, not something tuned to the
  // synthetic `amit()` fixture above. For EACH of the 5 personas: the retirement expense base
  // must equal the accumulation total minus exactly the annual ₹ of recurring lines whose
  // `endYear` falls strictly before the household's own retirement calendar year (derived from
  // the SAME `anchorAge`/`targetRetirementAge`/pinned-year the kernel itself resolves) — and must
  // equal the accumulation total unchanged for a seed with no ending lines.
  describe("#176 — seed-anchored retirement-base cross-check (all 5 personas)", () => {
    const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;

    const seeds: { name: string; load: (h: ReturnType<typeof useHouseholdStore>, a: ReturnType<typeof useAssumptionsStore>) => void }[] = [
      { name: "Sharmas", load: loadSeedPersona },
      { name: "Iyers", load: loadIyersSeed },
      { name: "Mehtas", load: loadMehtasSeed },
      { name: "Vermas", load: loadVermasSeed },
      { name: "Empty", load: loadEmptySeed },
    ];

    for (const { name, load } of seeds) {
      it(`${name}: retirement base = accumulation total − recurring lines ending before retirement`, () => {
        const h = useHouseholdStore();
        const a = useAssumptionsStore();
        load(h, a);
        const k = derive(h.data, a.values, LENS);

        const retirementCalendarYear =
          PINNED_CURRENT_YEAR + Math.max(0, k.targetRetirementAge - k.anchorAge);
        const expectedEnded = h.data.expenses.recurring.reduce((s, r) => {
          if (typeof r.endYear !== "number" || !Number.isFinite(r.endYear)) return s;
          if (r.endYear >= retirementCalendarYear) return s;
          return s + toMonthly({ amount: r.amount, period: r.frequency }) * 12;
        }, 0);

        expect(k.retirementAnnualExpensesToday).toBeCloseTo(
          Math.max(0, k.annualExpensesToday - expectedEnded),
          2,
        );

        if (expectedEnded > 0) {
          // A seed WITH an ending line: the retirement base is strictly lower than the
          // accumulation total (the class this fix targets — Sharmas' + Vermas' home loans).
          expect(k.retirementAnnualExpensesToday).toBeLessThan(k.annualExpensesToday);
        } else {
          // A seed with NO ending lines (Iyers' loan has no endYear; Mehtas/Empty carry none):
          // the two bases must be byte-identical — the no-op guarantee, per-seed.
          expect(k.retirementAnnualExpensesToday).toBe(k.annualExpensesToday);
        }
      });
    }
  });

  // #176 — no-drift guard: `derivedEndYear`/the horizon split must key off the PINNED kernel
  // year, never the wall clock. Two `currentYear` overrides a year apart must move
  // `baseFireNumber` ONLY through the pinned-year effect on the horizon split itself (the
  // retirement calendar year shifting by exactly one year) — never silently through some other
  // wall-clock read creeping back in. Using the Sharmas' seed (has an ending EMI, so the split is
  // live) with a household member's retirement calendar year comfortably far out that shifting
  // the pinned year by 1 does not cross the loan's own endYear boundary.
  it("#176 no-drift: baseFireNumber does not silently drift when only the pinned year advances one year (loan boundary unaffected)", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    // #176 round 3: pin the seed's OWN `currentFY` to match `lensNoDrift` below — the seed's
    // `dobFromAge()` DOB synthesis anchors to `currentFY` too (round 3 fix), so leaving this at
    // its wall-clock default would make `anchorAge` disagree with the pinned kernel `currentYear`
    // overrides purely because of the day this test happens to run, reintroducing exactly the
    // class of drift this test exists to catch.
    loadSeedPersona(h, a, "2025-26");
    const lensNoDrift = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" } as const;

    const y1 = deriveKernel(h.data, a.values, lensNoDrift, { currentYear: 2026 });
    const y2 = deriveKernel(h.data, a.values, lensNoDrift, { currentYear: 2027 });

    // Sharmas' EMI ends ~2037; retiring at 47/50 puts the retirement calendar year around 2042
    // either way — a 1-year pinned-year shift does not cross that boundary, so the
    // EXCLUDED annual amount is identical in both runs (no drift introduced by #176's own code).
    const retirementYear1 = 2026 + Math.max(0, y1.targetRetirementAge - y1.anchorAge);
    const retirementYear2 = 2027 + Math.max(0, y2.targetRetirementAge - y2.anchorAge);
    const excluded1 = y1.annualExpensesToday - y1.retirementAnnualExpensesToday;
    const excluded2 = y2.annualExpensesToday - y2.retirementAnnualExpensesToday;
    // #176 round 3: `anchorAge` is now ALSO pinned to the kernel's `currentYear` (it used to read
    // the wall clock directly — a second, sibling leak this round found and fixed alongside
    // `derivedEndYear`). So advancing the pinned year by 1 advances the member's derived age by
    // 1 too, in lockstep — the person is one calendar year older in the +1 world — which cancels
    // out in `targetRetirementAge - anchorAge`, leaving the ABSOLUTE retirement calendar year
    // INVARIANT (not `+1`). That invariance is the real proof of no-drift here: the retirement
    // year is a property of the person's fixed DOB + fixed target age, not of which year we
    // happen to be asking from.
    expect(retirementYear2).toBe(retirementYear1);
    // Since the loan's endYear (~2037) is comfortably before the (invariant) retirement year, the
    // EXCLUDED annual amount is identical in both runs — proving the split tracks the person's
    // real calendar retirement year, not the wall clock or the pinned-year seam itself.
    expect(excluded2).toBeCloseTo(excluded1, 2);
  });

  it("`targetRetirementAge` moves the horizon-dependent layers (SWR / glide / bridge), not just a label", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    const ui = useUiStore();
    loadSeedPersona(h, a);

    const base = derive(h.data, a.values, lens(ui));
    const later = derive(h.data, a.values, lens(ui), { targetRetirementAge: base.targetRetirementAge + 10 });

    expect(later.targetRetirementAge).toBe(base.targetRetirementAge + 10);
    // A longer working life ⇒ a shorter drawdown ⇒ a higher (or equal) horizon-SWR ⇒ a
    // smaller-or-equal FIRE number. This is the proof the override reaches the real layers.
    expect(later.effectiveSWR).toBeGreaterThanOrEqual(base.effectiveSWR);
    expect(later.fireNumber).toBeLessThanOrEqual(base.fireNumber);
  });
});

/**
 * gh #218 — the CASH-vs-SAVINGS identity locks.
 *
 * `monthlyTakeHome` became a real cash figure (net of both PF legs, any VPF and professional
 * tax). The thing that MUST NOT move with it is the savings/corpus side: PF is funded OUT of
 * the savings residual and already reaches the corpus through the auto-flowed EPF investment
 * row (gh #11 LOCK), so subtracting it from `annualSavings` too would count the same rupees
 * twice and push every EPF household's FIRE date years later.
 *
 * These three identities are what a future "just net PF off savings as well" edit trips on.
 */
describe("gh #218 — take-home is cash; savings is the residual (identity locks)", () => {
  beforeEach(() => setActivePinia(createPinia()));

  const SEEDS: Array<{ name: string; load: (h: ReturnType<typeof useHouseholdStore>, a: ReturnType<typeof useAssumptionsStore>) => void }> = [
    { name: "sharmas", load: (h, a) => loadSeedPersona(h, a, LENS_176.currentFY) },
    { name: "iyers", load: (h, a) => loadIyersSeed(h, a) },
    { name: "mehtas", load: (h, a) => loadMehtasSeed(h, a) },
    { name: "vermas", load: (h, a) => loadVermasSeed(h, a, LENS_176.currentFY) },
  ];

  for (const seed of SEEDS) {
    it(`${seed.name}: savings is still income − tax − expenses (PF NOT netted off)`, () => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      seed.load(h, a);
      const k = derive(h.data, a.values, LENS_176);
      expect(
        k.annualIncome.total - k.annualTax,
        `${seed.name}: annualSavings + expenses must reconstruct post-tax income`,
      ).toBeCloseTo(k.annualSavings + k.annualExpensesToday, 0);
    });

    it(`${seed.name}: take-home is post-tax gross MINUS every PF leg and professional tax`, () => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      seed.load(h, a);
      const k = derive(h.data, a.values, LENS_176);
      const pf = pfFromInvestmentRows(h.data, null);
      const expected =
        k.annualIncome.total -
        k.annualTax -
        pf -
        employerNpsOf(h.data.members) -
        k.lensedEarners.length * PROFESSIONAL_TAX_ANNUAL_PER_EARNER;
      expect(k.monthlyTakeHome, `${seed.name}: cash figure`).toBe(Math.round(expected / 12));
      // …and therefore strictly BELOW the old `gross − tax` figure it replaced.
      expect(k.monthlyTakeHome).toBeLessThan(Math.round((k.annualIncome.total - k.annualTax) / 12));
    });

    it(`${seed.name}: annualSavings is large enough to FUND the PF it is charged with`, () => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      seed.load(h, a);
      const k = derive(h.data, a.values, LENS_176);
      expect(k.annualSavings).toBeGreaterThanOrEqual(
        pfFromInvestmentRows(h.data, null) +
          k.lensedEarners.length * PROFESSIONAL_TAX_ANNUAL_PER_EARNER,
      );
    });

    it(`${seed.name}: the PF deducted from cash IS the PF the corpus receives (same rows)`, () => {
      const h = useHouseholdStore();
      const a = useAssumptionsStore();
      seed.load(h, a);
      const k = derive(h.data, a.values, LENS_176);
      // The rupees leaving the payslip and the rupees entering the corpus are read from the SAME
      // EPF_VPF rows — this is what makes the take-home fix introduce no second basic base and
      // therefore move nothing downstream.
      const fromRows = h.data.investments
        .filter((i) => i.type === "EPF_VPF")
        .reduce((sum, i) => sum + (i.monthlyContribution ?? 0) * 12, 0);
      expect(pfFromInvestmentRows(h.data, null)).toBe(fromRows);
      expect(fromRows, `${seed.name} has a real EPF outflow`).toBeGreaterThan(0);
      expect(k.monthlyTakeHome * 12).toBeCloseTo(
        k.annualIncome.total -
          k.annualTax -
          fromRows -
          employerNpsOf(h.data.members) -
          k.lensedEarners.length * PROFESSIONAL_TAX_ANNUAL_PER_EARNER,
        -1,
      );
    });
  }
});

describe("NPS is split on the balance and rule at the exit year", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("counts less of the NPS as spendable for a government early retiree", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };
    for (const i of h.data.investments) if (i.type === "NPS") i.value = 3_000_000;
    const privateSector = derive(h.data, a.values, lens);
    for (const m of h.data.members) if (m.salary) m.salary.employerSector = "government";
    const government = derive(h.data, a.values, lens);
    expect(government.fireWithdrawableCorpus).toBeLessThan(privateSector.fireWithdrawableCorpus);
  });

  it("a display-only NPS step-up plan never moves the date", () => {
    const h = useHouseholdStore();
    const a = useAssumptionsStore();
    loadSeedPersona(h, a);
    const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2025-26" };
    const plain = derive(h.data, a.values, lens);
    for (const i of h.data.investments)
      if (i.type === "NPS")
        i.contributionSchedule = [
          { startAtAge: 30, amount: 500_000, stepUpPercentPerYear: 10 },
        ] as typeof i.contributionSchedule;
    expect(derive(h.data, a.values, lens).yearsToRegular).toBe(plain.yearsToRegular);
  });
});
