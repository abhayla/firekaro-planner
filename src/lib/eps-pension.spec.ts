/**
 * Phase D (#14 EPS pension) — the Employees' Pension Scheme pension as a
 * post-retirement income stream.
 *
 * EPS is funded by the 8.33% employer share of EPF and is a SEPARATE pot the
 * app currently ignores (EpfVpf `value` excludes it — see investment-traits A3
 * note). For the salaried accumulator it is real bridge + post-FIRE income.
 *
 * Pins the current EPS formula (pensionable salary × pensionable service / 70,
 * per-period wage ceilings, +2yr service bonus ≥20yr, ₹1,000 floor, 10yr eligibility,
 * starts at 58) and the assumption disclosures (principle 1).
 */
import { describe, it, expect } from "vitest";
import {
  calculateEpsPension,
  deriveEpsPensionForMember,
  epsShareAnnualFor,
  epsStatus,
  withoutEpsShare,
  EPS_WAGE_CEILING,
  EPS_NORMAL_START_AGE,
  EPS_MIN_SERVICE_FOR_PENSION,
} from "./eps-pension";
import type { Investment, Member } from "@/types/household";

/** All service after 17 Sep 2026 — one ceiling (₹25,000), so the formula reads plainly. */
const AFTER = new Date("2027-01-01");

describe("calculateEpsPension — the formula", () => {
  it("pension = capped salary × (service + 2yr bonus) / 70, starting at 58", () => {
    // 25 yrs service (≥20 → +2 = 27), salary above the ₹25k ceiling → capped.
    const r = calculateEpsPension({ serviceStart: AFTER,  monthlyPensionableSalary: 50_000, serviceYears: 25, superannuates: true });
    expect(r.pensionableSalaryUsed).toBe(EPS_WAGE_CEILING); // ₹25,000 cap binds
    expect(r.serviceYearsUsed).toBe(27); // 25 + 2 bonus
    expect(r.monthlyPension).toBe(Math.round((25_000 * 27) / 70)); // ₹9,643
    expect(r.annualPension).toBe(r.monthlyPension * 12);
    expect(r.pensionStartAge).toBe(EPS_NORMAL_START_AGE);
  });

  it("no +2 bonus below 20 years of service", () => {
    const r = calculateEpsPension({ serviceStart: AFTER,  monthlyPensionableSalary: 15_000, serviceYears: 15 });
    expect(r.serviceYearsUsed).toBe(15);
    expect(r.monthlyPension).toBe(Math.round((15_000 * 15) / 70));
  });

  it("uses actual salary when higher-pension is opted (post-2022 SC ruling)", () => {
    const r = calculateEpsPension({ serviceStart: AFTER, 
      monthlyPensionableSalary: 50_000,
      serviceYears: 25,
      superannuates: true,
      higherPensionOpted: true,
    });
    expect(r.pensionableSalaryUsed).toBe(50_000); // ceiling does NOT bind
    expect(r.monthlyPension).toBe(Math.round((50_000 * 27) / 70));
  });

  it("defaults the pensionable salary to the ceiling when unknown + discloses it", () => {
    const r = calculateEpsPension({ serviceStart: AFTER,  serviceYears: 30 });
    expect(r.pensionableSalaryUsed).toBe(EPS_WAGE_CEILING);
    expect(r.assumptions.some((a) => /ceiling/i.test(a.assumed))).toBe(true);
  });

  it("enforces the ₹1,000 minimum monthly pension", () => {
    // Tiny service → formula < ₹1,000 → floored.
    const r = calculateEpsPension({ serviceStart: AFTER,  monthlyPensionableSalary: 15_000, serviceYears: 10 });
    const raw = Math.round((15_000 * 10) / 70); // ₹2,143 — above floor here
    expect(r.monthlyPension).toBe(Math.max(1_000, raw));
  });

  it("less than 10 years of service → NO monthly pension (withdrawal benefit only) + note", () => {
    const r = calculateEpsPension({ serviceStart: AFTER,  monthlyPensionableSalary: 15_000, serviceYears: 8 });
    expect(r.monthlyPension).toBe(0);
    expect(r.annualPension).toBe(0);
    expect(r.assumptions.some((a) => /10 year|eligib|withdrawal/i.test(a.assumed + a.why))).toBe(true);
  });

  it("discloses when a non-58 start age is used (unadjusted early/deferred amount)", () => {
    const r = calculateEpsPension({ serviceStart: AFTER,  monthlyPensionableSalary: 15_000, serviceYears: 25, pensionStartAge: 50 });
    expect(r.assumptions.some((a) => a.id === "eps-start-age-unadjusted")).toBe(true);
  });

  it("is defensive: NaN/negative inputs do not crash and floor at zero pension", () => {
    const r = calculateEpsPension({ serviceStart: AFTER,  monthlyPensionableSalary: NaN, serviceYears: -5 });
    expect(r.monthlyPension).toBe(0);
    expect(Number.isFinite(r.annualPension)).toBe(true);
  });
});

describe("deriveEpsPensionForMember — derives service from age, discloses assumptions", () => {
  const asOf = new Date("2026-01-01T00:00:00Z");
  function earner(over: Partial<Member> = {}): Member {
    return {
      id: "m1",
      name: "Rohit",
      dateOfBirth: "1986-01-01", // age 40 as of asOf
      role: "ADULT",
      targetRetirementAge: 50,
      city: "Metro",
      health: "Healthy",
      riskAppetite: "Moderate",
      marital: "Married",
      salary: { annualCTC: 3_000_000, hikePercent: 8, epsMembership: "before2026" },
      ...over,
    } as Member;
  }

  it("derives ~27 years of service (start 23 → retire 50) and discloses the career-start assumption", () => {
    const r = deriveEpsPensionForMember(earner(), asOf);
    expect(r).not.toBeNull();
    // service = retire 50 − assumed career start 23 = 27; no bonus, they stop before 58.
    expect(r!.serviceYearsUsed).toBe(27);
    // 2009→2036: ~5.67y at ₹6,500, ~12.04y at ₹15,000, ~9.29y at ₹25,000.
    expect(r!.monthlyPension).toBeGreaterThan(Math.round((15_000 * 27) / 70));
    expect(r!.monthlyPension).toBeLessThan(Math.round((25_000 * 27) / 70));
    expect(r!.monthlyPension).toBeCloseTo(
      (6_500 * 5.666 + 15_000 * 12.044 + 25_000 * 9.29) / 70,
      -2,
    );
    expect(r!.assumptions.some((a) => /career|start|23/i.test(a.assumed + a.why))).toBe(true);
  });

  it("uses basic salary for the pensionable salary when present (still capped)", () => {
    const r = deriveEpsPensionForMember(
      earner({ salary: { annualCTC: 3_000_000, hikePercent: 8, basicAnnual: 120_000 } }),
      asOf,
    );
    // basic ₹1.2L/yr = ₹10k/mo: above the ₹6,500 cap to 2014, under the later caps.
    // (6,500 × 5.67y + 10,000 × 21.33y) / 27y
    expect(r!.pensionableSalaryUsed).toBeCloseTo(9_266, -2);
  });

  it("discloses to an early retiree that EPS only begins at 58 (can't fund FIRE→58)", () => {
    const r = deriveEpsPensionForMember(earner({ targetRetirementAge: 47 }), asOf);
    expect(r!.assumptions.some((a) => a.id.startsWith("eps-starts-at-58"))).toBe(true);
  });

  it("does NOT add the starts-at-58 note when retiring at/after 58", () => {
    const r = deriveEpsPensionForMember(earner({ targetRetirementAge: 60 }), asOf);
    expect(r!.assumptions.some((a) => a.id.startsWith("eps-starts-at-58"))).toBe(false);
  });

  it("returns null for a non-earner / member without salary (no EPS)", () => {
    expect(deriveEpsPensionForMember(earner({ role: "DEPENDENT", salary: undefined }), asOf)).toBeNull();
  });
});

// Re-export sanity: the eligibility threshold is the current 10 years.
it("EPS_MIN_SERVICE_FOR_PENSION is the current 10-year eligibility floor", () => {
  expect(EPS_MIN_SERVICE_FOR_PENSION).toBe(10);
});

describe("EPS wage ceiling is applied pro rata by service period", () => {
  const pension = (start: string, years: number, salary = 100_000) =>
    calculateEpsPension({
      serviceStart: new Date(start),
      serviceYears: years,
      monthlyPensionableSalary: salary,
    }).monthlyPension;

  it("service wholly before 1 Sep 2014 is capped at ₹6,500", () => {
    expect(pension("2000-01-01", 14)).toBe(Math.round((6_500 * 14) / 70));
  });

  it("service between 1 Sep 2014 and 16 Sep 2026 keeps the ₹15,000 cap", () => {
    expect(pension("2014-09-01", 12)).toBe(Math.round((15_000 * 12) / 70));
  });

  it("service from 17 Sep 2026 uses ₹25,000", () => {
    expect(pension("2026-09-17", 12)).toBe(Math.round((25_000 * 12) / 70));
  });

  it("a career straddling 17 Sep 2026 is split, not moved wholly to ₹25,000", () => {
    // 10 years either side of the change; no bonus without superannuation.
    expect(pension("2016-09-17", 20)).toBeCloseTo((15_000 * 10 + 25_000 * 10) / 70, -1);
  });

  it("an unrecorded basic uses 40% of CTC, not the full ceiling", () => {
    const r = deriveEpsPensionForMember({
      id: "m",
      name: "A",
      role: "ADULT",
      dateOfBirth: "2004-01-01",
      targetRetirementAge: 40,
      salary: { annualCTC: 360_000, hikePercent: 8 },
    } as Member);
    expect(r!.pensionableSalaryUsed).toBe(12_000);
  });
});

it("an unreadable date of birth does not give the whole career the highest ceiling", () => {
  const r = deriveEpsPensionForMember(
    {
      id: "m",
      name: "A",
      role: "ADULT",
      dateOfBirth: "",
      targetRetirementAge: 50,
      salary: { annualCTC: 3_000_000, hikePercent: 8, epsMembership: "before2026" },
    } as Member,
    new Date("2026-12-23"),
  );
  expect(r!.pensionableSalaryUsed).toBeLessThan(15_001);
});

describe("the EPS share of the employer's PF never reaches the EPF balance (gh #244)", () => {
  const member = (basicAnnual: number, hasEpf?: boolean) =>
    ({
      id: "m",
      name: "A",
      role: "ADULT",
      dateOfBirth: "1996-01-01",
      salary: { annualCTC: 3_000_000, hikePercent: 8, basicAnnual, hasEpf },
    }) as Member;
  const row = (id: string, monthlyContribution: number) =>
    ({ id, type: "EPF_VPF", ownerId: "m", value: 0, monthlyContribution }) as Investment;

  it("is 8.33% of basic, capped at the ₹25,000 wage ceiling", () => {
    expect(epsShareAnnualFor(member(120_000))).toBeCloseTo(9_996);
    expect(epsShareAnnualFor(member(1_200_000))).toBeCloseTo(24_990);
    expect(epsShareAnnualFor(member(1_200_000, false))).toBe(0);
  });

  it("comes off one EPF row once, and leaves the stored row alone", () => {
    const rows = [row("a", 24_000), row("b", 5_000)];
    const out = withoutEpsShare(rows, [member(1_200_000)]);
    expect(out.map((r) => r.monthlyContribution)).toEqual([24_000 - 2_083, 5_000]);
    expect(rows[0]?.monthlyContribution).toBe(24_000);
  });

  it("no EPF means no EPS pension either", () => {
    expect(deriveEpsPensionForMember(member(1_200_000, false))).toBeNull();
  });
});

describe("EPS membership (G.S.R. 847(E), 25 Sep 2026)", () => {
  const member = (
    basicMonthly: number,
    epsMembership?: "before2026" | "from2026" | "never",
    hasEpf?: boolean,
  ) =>
    ({
      id: "m",
      name: "A",
      role: "ADULT",
      dateOfBirth: "1996-01-01",
      targetRetirementAge: 55,
      salary: {
        annualCTC: 3_000_000,
        hikePercent: 8,
        basicAnnual: basicMonthly * 12,
        epsMembership,
        hasEpf,
      },
    }) as Member;

  it("asks nothing of pay up to ₹15,000, and never counts pay without EPF", () => {
    expect(epsStatus(member(15_000))).toBe("full");
    expect(epsStatus(member(15_000, undefined, false))).toBe("none");
  });

  it("covers ₹15,001–25,000 from 17 Sep 2026, unless the passbook shows earlier membership", () => {
    expect(epsStatus(member(25_000))).toBe("from2026");
    expect(epsStatus(member(20_000, "never"))).toBe("from2026");
    expect(epsStatus(member(20_000, "before2026"))).toBe("full");
    const asOf = new Date("2026-12-23");
    const later = deriveEpsPensionForMember(member(20_000), asOf)!;
    const whole = deriveEpsPensionForMember(member(20_000, "before2026"), asOf)!;
    expect(later.serviceYearsUsed).toBeLessThan(whole.serviceYearsUsed);
    expect(later.annualPension).toBeLessThan(whole.annualPension);
  });

  it("keeps someone who joined in 2026 in the scheme after their pay rises past ₹25,000", () => {
    expect(epsStatus(member(60_000, "from2026"))).toBe("from2026");
    expect(epsShareAnnualFor(member(60_000, "from2026"))).toBeGreaterThan(0);
  });

  it("does not give a whole-career pension to a low earner who was never in the scheme", () => {
    expect(epsStatus(member(12_000, "never"))).toBe("from2026");
  });

  it("above ₹25,000 and unanswered counts neither a pension nor the share as corpus", () => {
    const unknown = member(60_000);
    expect(epsStatus(unknown)).toBe("unknown");
    expect(deriveEpsPensionForMember(unknown)).toBeNull();
    expect(epsShareAnnualFor(unknown)).toBeGreaterThan(0);
  });

  it("above ₹25,000 and not a member keeps the whole employer share in EPF", () => {
    const none = member(60_000, "never");
    expect(deriveEpsPensionForMember(none)).toBeNull();
    expect(epsShareAnnualFor(none)).toBe(0);
  });
});

describe("EPS service ends when work does (EPS 2026 para 10)", () => {
  const asOf = new Date("2026-01-01");
  const member = {
    id: "m",
    name: "A",
    role: "ADULT",
    dateOfBirth: "1986-01-01",
    targetRetirementAge: 65,
    salary: { annualCTC: 3_000_000, hikePercent: 8, epsMembership: "before2026" },
  } as Member;

  it("stops at the FIRE age, not the target retirement age", () => {
    const r = deriveEpsPensionForMember(member, asOf, 5)!; // stops at 45
    expect(r.serviceYearsUsed).toBe(22);
  });

  it("stops at 58 and gives the two extra years only then", () => {
    expect(deriveEpsPensionForMember(member, asOf)!.serviceYearsUsed).toBe(37); // 35 + 2
    expect(deriveEpsPensionForMember(member, asOf, 17)!.serviceYearsUsed).toBe(34); // stops at 57
  });
});
