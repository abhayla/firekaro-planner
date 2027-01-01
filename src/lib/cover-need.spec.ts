import { describe, it, expect } from "vitest";
import { healthCover, lifeCoverNeeds } from "./cover-need";
import type { Household } from "@/types/household";

const today = new Date("2027-06-01");
const person = (id: string, relation: string, dob: string, extra: object = {}) => ({
  id,
  relation,
  role: "ADULT",
  dateOfBirth: dob,
  ...extra,
});
const me = person("a", "", "1987-01-01", { salary: { annualCTC: 12_00_000 } }); // 40
const spouse = person("b", "Spouse", "1987-01-01");
const child = person("c", "Child", "2019-01-01", { role: "DEPENDENT" }); // 8

function home(members: unknown[], extra: object = {}, expenses: object = {}): Household {
  return {
    members,
    businesses: [],
    liabilities: [],
    investments: [],
    insurance: [],
    expenses: { avgMonthly: 50_000, recurring: [], plannedFuture: [], ...expenses },
    ...extra,
  } as unknown as Household;
}
const need = (h: Household) => lifeCoverNeeds(h, today, "2026-27")[0]!;

describe("lifeCoverNeeds", () => {
  it("with nobody depending, only loans less money at hand", () => {
    const h = home([me], {
      liabilities: [{ outstandingBalance: 30_00_000 }],
      investments: [{ type: "Cash", value: 5_00_000 }],
    });
    expect(need(h)).toMatchObject({ need: 25_00_000, someoneDepends: false });
  });
  it("counts the spending until the child is 22 and the partner would have stopped", () => {
    const r = need(home([me, spouse, child]));
    expect(r.years).toBe(20);
    expect(r.need).toBe(6_00_000 * 20);
  });
  it("charges a bill with an end year only until it ends", () => {
    const fee = { source: "manual", amount: 20_000, frequency: "M", endYear: 2028 };
    const r = need(home([me, spouse], {}, { recurring: [fee] }));
    expect(r.need).toBe(6_00_000 * 20 + 2_40_000 * 2);
  });
  it("takes off the partner's pay only while they work", () => {
    const working = person("b", "Spouse", "1969-01-01", { salary: { annualCTC: 40_00_000 } }); // 58
    const r = need(home([me, working]));
    expect(r.need).toBe(6_00_000 * 8); // 10 years, the partner earning for 2 of them
  });
  it("does not treat a parent or a sibling as a partner", () => {
    const father = person("p", "Father", "1957-01-01");
    const sister = person("s", "Sister", "1990-01-01", { salary: { annualCTC: 30_00_000 } });
    const r = need(home([me, father, sister]));
    expect(r).toMatchObject({ someoneDepends: true, years: 10, need: 6_00_000 * 10 });
  });
  it("reads an unlabelled much younger adult as the partner", () => {
    const r = need(home([me, person("b", "", "2004-01-01")]));
    expect(r.someoneDepends).toBe(true);
  });
  it("keeps a wife labelled by what she is to someone else as the partner", () => {
    for (const relation of ["Daughter-in-law", "Son"]) {
      expect(need(home([me, person("b", relation, "1989-01-01")])).someoneDepends).toBe(true);
    }
  });
  it("takes PF and professional tax off the partner's pay too", () => {
    const working = person("b", "Spouse", "1987-01-01", { salary: { annualCTC: 5_00_000 } });
    const pf = { type: "EPF_VPF", ownerId: "b", monthlyContribution: 2_000, value: 0 };
    const without = need(home([me, working])).need;
    expect(need(home([me, working], { investments: [pf] })).need).toBeGreaterThan(without);
  });
  it("leaves out the premium on the earner's own life", () => {
    const line = { source: "auto-insurance", sourceRefId: "t", amount: 3_000, frequency: "M" };
    const h = home([me, spouse], { insurance: [{ id: "t", type: "Life", insuredPersonId: "a" }] }, { recurring: [line] });
    expect(need(h).need).toBe(6_00_000 * 20);
  });
  it("judges nothing without any spending", () => {
    expect(lifeCoverNeeds(home([me, child], {}, { avgMonthly: 0 }), today, "2026-27")).toEqual([]);
  });
});

describe("healthCover", () => {
  const policy = (insuredPersonId: string, sumAssured: number) => ({ type: "Health", insuredPersonId, sumAssured });
  it("is 5 lakh for one person and 10 for a family", () => {
    expect(healthCover(home([me]), today).target).toBe(5_00_000);
    expect(healthCover(home([me, child]), today).target).toBe(10_00_000);
  });
  it("asks separately for dependent parents, and their cover does not stand in for the family's", () => {
    const h = home([me, child, person("p", "Mother", "1960-01-01")], { insurance: [policy("p", 25_00_000)] });
    expect(healthCover(h, today)).toEqual({ target: 20_00_000, covered: 10_00_000 });
  });
});
