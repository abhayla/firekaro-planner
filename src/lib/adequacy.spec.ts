import { describe, it, expect } from "vitest";
import { lifeCoverAdequacy, householdLifeCover, healthCoverAdequacy, allocationByAge, educationAdequacy } from "./adequacy";

describe("lifeCoverAdequacy", () => {
  it("returns advisory for non-earner (zero income)", () => {
    const r = lifeCoverAdequacy(5000000, 0);
    expect(r.status).toBe("advisory");
    expect(r.message).toContain("non-earner");
  });

  it("returns adequate when cover ≥ 10× income", () => {
    const r = lifeCoverAdequacy(25000000, 2500000); // 10× ₹25L = ₹2.5Cr
    expect(r.status).toBe("adequate");
  });

  it("returns under when cover < 10× income", () => {
    const r = lifeCoverAdequacy(10000000, 2500000); // only 4×
    expect(r.status).toBe("under");
    expect(r.message).toContain("10×");
  });

  it("borderline case at exactly 10×", () => {
    const r = lifeCoverAdequacy(25000000, 2500000);
    expect(r.status).toBe("adequate");
  });
});

describe("healthCoverAdequacy", () => {
  it("returns adequate at ₹5L metro benchmark", () => {
    expect(healthCoverAdequacy(500000, true).status).toBe("adequate");
    expect(healthCoverAdequacy(1000000, true).status).toBe("adequate");
  });

  it("returns under when below ₹5L metro", () => {
    expect(healthCoverAdequacy(300000, true).status).toBe("under");
  });

  it("uses ₹3L threshold for non-metro", () => {
    expect(healthCoverAdequacy(300000, false).status).toBe("adequate");
    expect(healthCoverAdequacy(200000, false).status).toBe("under");
  });
});

describe("allocationByAge", () => {
  it("recommends 60-100% equity for under 45", () => {
    const r = allocationByAge(30, 800000, 1000000); // 80% equity
    expect(r.status).toBe("adequate");
    expect(r.recommendedMinEquity).toBe(60);
    expect(r.recommendedMaxEquity).toBe(100);
  });

  it("flags under when 30-yr-old has only 30% equity", () => {
    const r = allocationByAge(30, 300000, 1000000);
    expect(r.status).toBe("under");
    expect(r.message).toContain("rebalanc");
  });

  it("uses 40-60% range for 45-55", () => {
    const r = allocationByAge(50, 500000, 1000000); // 50% equity
    expect(r.status).toBe("adequate");
    expect(r.recommendedMinEquity).toBe(40);
  });

  it("uses 0-40% range for 55+", () => {
    const r = allocationByAge(60, 350000, 1000000); // 35% equity
    expect(r.status).toBe("adequate");
    expect(r.recommendedMaxEquity).toBe(40);
  });

  it("handles zero corpus gracefully (0% equity)", () => {
    const r = allocationByAge(30, 0, 0);
    expect(r.equityPercent).toBe(0);
  });
});

describe("educationAdequacy (Sharma S1 — education goal funding)", () => {
  const common = {
    educationInflation: 0.09,
    expectedReturn: 0.11,
    currentYear: 2026,
  };

  it("inflates the target at the education rate and computes a positive required SIP", () => {
    const r = educationAdequacy({
      ...common,
      goals: [{ label: "Aarav UG", todayAmount: 5_000_000, targetYear: 2040 }],
      availableMonthlySIP: 100_000,
    });
    expect(r.rows).toHaveLength(1);
    const row = r.rows[0];
    expect(row.yearsToTarget).toBe(14);
    // FV must exceed today's amount (14 yrs of 9% inflation).
    expect(row.futureValue).toBeGreaterThan(5_000_000);
    expect(row.requiredMonthlySIP).toBeGreaterThan(0);
  });

  it("flags on-track when available savings cover the total required SIP", () => {
    const r = educationAdequacy({
      ...common,
      goals: [{ label: "Aarav", todayAmount: 2_000_000, targetYear: 2044 }],
      availableMonthlySIP: 1_000_000,
    });
    expect(r.onTrack).toBe(true);
    expect(r.shortfallMonthly).toBe(0);
  });

  it("flags shortfall when required SIP exceeds available savings", () => {
    const r = educationAdequacy({
      ...common,
      goals: [{ label: "Overseas Masters", todayAmount: 15_000_000, targetYear: 2032 }],
      availableMonthlySIP: 10_000,
    });
    expect(r.onTrack).toBe(false);
    expect(r.shortfallMonthly).toBeGreaterThan(0);
  });

  it("aggregates required SIP across multiple education goals", () => {
    const r = educationAdequacy({
      ...common,
      goals: [
        { label: "Aarav", todayAmount: 5_000_000, targetYear: 2040 },
        { label: "Meera", todayAmount: 5_000_000, targetYear: 2042 },
      ],
      availableMonthlySIP: 50_000,
    });
    expect(r.rows).toHaveLength(2);
    expect(r.totalRequiredMonthlySIP).toBe(
      r.rows[0].requiredMonthlySIP + r.rows[1].requiredMonthlySIP,
    );
  });

  it("a goal due now needs the full lump (months <= 0)", () => {
    const r = educationAdequacy({
      ...common,
      goals: [{ todayAmount: 1_000_000, targetYear: 2026 }],
      availableMonthlySIP: 0,
    });
    expect(r.rows[0].yearsToTarget).toBe(0);
    expect(r.rows[0].requiredMonthlySIP).toBe(r.rows[0].futureValue);
  });
});

/*
 * The `retireByAgeRequiredSIP` block (6 cases) was DELETED with the function it tested
 * (ADR-0006 Phase 1b HIGH-2). It locked the behaviour of a SECOND reverse-FIRE solver — constant
 * today's-₹ target, `rate/12`, no step-up — that disagreed with the dashboard hero for the same
 * household. Its consumer (`/fire-goals/what-if`) now calls the ONE solver, whose own coverage
 * lives in `required-contribution.spec.ts` (incl. the re-feed round trip these cases mirrored).
 * The `educationAdequacy` cases above stay: that function is still live on `FamilyLayerCard`.
 */

describe("requiredSIP compounding (ADR-0006 Phase 1b) — the true monthly equivalent, not r/12", () => {
  it("a goal needs MORE per month under (1+r)^(1/12)−1 than under the over-compounding r/12", () => {
    // `r/12` grows to `(1+r/12)^12 > 1+r`, so it credits the saver with returns they will not
    // earn and quotes too small a SIP — optimistic, on a prescription.
    const goals = [{ label: "UG", todayAmount: 5_000_000, targetYear: 2040 }];
    const r = educationAdequacy({
      goals,
      educationInflation: 0.09,
      expectedReturn: 0.11,
      currentYear: 2026,
      availableMonthlySIP: 0,
    });
    const months = 14 * 12;
    const naive = 0.11 / 12;
    const naiveSip = r.rows[0].futureValue / ((Math.pow(1 + naive, months) - 1) / naive);
    expect(r.rows[0].requiredMonthlySIP).toBeGreaterThan(naiveSip);

    // …and it agrees with the kernel's own convention to the rupee.
    const eff = Math.pow(1.11, 1 / 12) - 1;
    const exact = r.rows[0].futureValue / ((Math.pow(1 + eff, months) - 1) / eff);
    expect(r.rows[0].requiredMonthlySIP).toBe(Math.round(exact));
  });
});

describe("householdLifeCover", () => {
  const members = [
    { id: "a", salary: { annualCTC: 2_000_000 } },
    { id: "b", salary: { annualCTC: 1_000_000 } },
    { id: "c" },
  ];

  it("does not let one earner's surplus cover another's gap", () => {
    const r = householdLifeCover(members, [{ type: "Life", insuredPersonId: "a", sumAssured: 100_000_000 }]);
    expect(r).toEqual({ target: 30_000_000, covered: 20_000_000, adequate: false });
  });

  it("is adequate when each earner has ten times their own pay", () => {
    const r = householdLifeCover(members, [
      { type: "Life", insuredPersonId: "a", sumAssured: 20_000_000 },
      { type: "Life", insuredPersonId: "b", sumAssured: 10_000_000 },
    ]);
    expect(r.adequate).toBe(true);
  });
});
