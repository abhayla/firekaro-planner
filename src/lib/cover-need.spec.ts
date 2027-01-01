import { describe, it, expect } from "vitest";
import { healthCoverTarget, lifeCoverNeeds } from "./cover-need";
import type { Household } from "@/types/household";

const today = new Date("2027-06-01");
const adult = (id: string, ctc: number, dob = "1987-01-01") => ({
  id,
  role: "ADULT",
  dateOfBirth: dob,
  salary: ctc ? { annualCTC: ctc } : undefined,
});
const child = { id: "c", role: "DEPENDENT", dateOfBirth: "2019-01-01" };

function home(members: unknown[], extra: Partial<{ loan: number; cash: number; monthly: number }> = {}): Household {
  const { loan = 0, cash = 0, monthly = 50_000 } = extra;
  return {
    members,
    liabilities: loan ? [{ outstandingBalance: loan }] : [],
    investments: cash ? [{ type: "Cash", value: cash }] : [],
    expenses: { avgMonthly: monthly, recurring: [], plannedFuture: [] },
  } as unknown as Household;
}
const need = (h: Household) => lifeCoverNeeds(h, today, "2026-27")[0]!;

describe("lifeCoverNeeds", () => {
  it("with nobody depending, only loans less money at hand", () => {
    expect(need(home([adult("a", 12_00_000)], { loan: 30_00_000, cash: 5_00_000 }))).toMatchObject({
      need: 25_00_000,
      someoneDepends: false,
    });
  });
  it("counts the family's spending until the youngest child is 22, at least 10 years", () => {
    // child aged 8 ⇒ 14 years; non-earning partner aged 40 ⇒ 20 years to 60.
    const r = need(home([adult("a", 12_00_000), adult("b", 0), child], { loan: 10_00_000 }));
    expect(r.years).toBe(20);
    expect(r.need).toBe(10_00_000 + 6_00_000 * 20);
  });
  it("takes off the partner's after-tax pay, never below nothing", () => {
    const r = lifeCoverNeeds(home([adult("a", 12_00_000), adult("b", 40_00_000), child]), today, "2026-27")[0]!;
    expect(r.need).toBe(0);
  });
});

describe("healthCoverTarget", () => {
  it("is 10 lakh for a family, 5 for one person, and 10 more for dependent parents", () => {
    expect(healthCoverTarget(home([adult("a", 1)]), today)).toBe(5_00_000);
    expect(healthCoverTarget(home([adult("a", 1), child]), today)).toBe(10_00_000);
    const parent = { id: "p", role: "DEPENDENT", dateOfBirth: "1957-01-01" };
    expect(healthCoverTarget(home([adult("a", 1), parent]), today)).toBe(20_00_000);
  });
});
