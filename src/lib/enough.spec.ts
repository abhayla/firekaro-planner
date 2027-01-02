/** A date has to be one the money reaches the plan-to age from, not only one the amount is met at. */
import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useAssumptionsStore } from "@/stores/assumptions";
import { derive } from "@/lib/derive";
import { moneyLasts, LATEST_QUOTED_AGE } from "@/lib/enough";
import { moneyAtStop } from "@/lib/money-at-stop";
import { howLongMoneyLasts } from "@/lib/money-lasts";
import { requiredMonthlyContributionFor } from "@/lib/required-contribution";
import type { Household } from "@/types/household";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2027-01-02" };
// Made up: a household on rent and savings that meets the amount years before its money lasts.
const HOUSEHOLD = {"name":"z","setupMode":"Single","profileComplete":true,"wizardCompleted":true,"members":[{"id":"m1","name":"m1","dateOfBirth":"1988-06-15","role":"ADULT","planToAge":82,"targetRetirementAge":57,"city":"Metro","health":"Healthy","riskAppetite":"Moderate","marital":"Single","employmentStatus":"Employed","salary":{"annualCTC":3120655,"hikePercent":6,"hasEpf":true}}],"businesses":[],"otherIncome":[{"id":"o1","type":"Rental","source":"Direct","amount":41100,"frequency":"M","ownerId":"m1","isTaxExempt":false,"label":"Let flat"}],"investments":[{"id":"i0","type":"EPF_VPF","value":11521256,"monthlyContribution":31207,"ownerId":"m1"},{"id":"i1","type":"MutualFunds","value":957480,"monthlyContribution":11000,"ownerId":"m1"},{"id":"i2","type":"FD","value":12043910,"monthlyContribution":0,"ownerId":"m1"},{"id":"i3","type":"PPF","value":8652437,"monthlyContribution":0,"ownerId":"m1"},{"id":"i4","type":"NPS","value":7627489,"monthlyContribution":0,"ownerId":"m1"}],"liabilities":[],"insurance":[],"expenses":{"avgMonthly":101000,"recurring":[],"plannedFuture":[]},"extendedFamilyContingencyPercent":0.075,"healthcareCorpusReservationPercent":0.2,"glidePath":{"enabled":false}} as unknown as Household;

describe("a date the money lasts from", () => {
  beforeEach(() => setActivePinia(createPinia()));

  const shortAt = (stopAge: number) =>
    howLongMoneyLasts(
      moneyAtStop({ snapshot: HOUSEHOLD, assumptions: useAssumptionsStore().values, lens: LENS, stopAge, currentYear: 2027 }),
    ).steadyRunsOutAge;

  it("moves past an age where the amount is met and the money runs out", () => {
    const assumptions = useAssumptionsStore().values;
    const amount = derive(HOUSEHOLD, assumptions, LENS, { currentYear: 2027, amountOnly: true });
    const k = derive(HOUSEHOLD, assumptions, LENS, { currentYear: 2027 });
    expect(shortAt(amount.householdFireAge!)).not.toBeNull();
    expect(k.householdFireAge!).toBeGreaterThan(amount.householdFireAge!);
    expect(shortAt(k.householdFireAge!)).toBeNull();
    for (const date of [k.yearsToLean, k.expectedYearsToRegular, k.yearsToFat]) {
      expect(date).toBeGreaterThanOrEqual(k.yearsToRegular);
    }
  });

  it("does not call a short age on time, at today's pace or with more saved", () => {
    const assumptions = useAssumptionsStore().values;
    const age = derive(HOUSEHOLD, assumptions, LENS, { currentYear: 2027, amountOnly: true }).householdFireAge!;
    const r = requiredMonthlyContributionFor({ snapshot: HOUSEHOLD, assumptions, lens: LENS, targetAge: age, currentYear: 2027 });
    expect(r.paceFireAge == null || r.paceFireAge > age).toBe(true);
    if (Number.isFinite(r.requiredMonthlyReal)) {
      expect(
        moneyLasts({ snapshot: HOUSEHOLD, assumptions, lens: LENS, stopAge: age, currentYear: 2027, overrides: { monthlyContributionReal: r.requiredMonthlyReal } }),
      ).toBe(true);
    } else {
      expect(r.moneyRunsShort).toBe(true);
    }
  });

  it("does not call a short age on time in one partner's view either", () => {
    const assumptions = useAssumptionsStore().values;
    const h = JSON.parse(JSON.stringify(HOUSEHOLD));
    const [m1] = h.members;
    m1.salary.annualCTC = 1788386;
    m1.planToAge = 86;
    m1.targetRetirementAge = 51;
    const m2 = { ...JSON.parse(JSON.stringify(m1)), id: "m2", dateOfBirth: "1990-06-15" };
    m2.salary.annualCTC = 837142;
    m2.salary.hikePercent = 5;
    h.members.push(m2);
    for (const r of h.otherIncome) r.amount = 51907;
    const view = { ...LENS, viewingMemberId: m1.id };
    for (const targetAge of [39, 45]) {
      const r = requiredMonthlyContributionFor({ snapshot: h, assumptions, lens: view, targetAge, currentYear: 2027 });
      const short = !moneyLasts({ snapshot: h, assumptions, lens: LENS, stopAge: r.paceFireAge ?? 70, currentYear: 2027 });
      expect(r.paceFireAge != null && short).toBe(false);
    }
  });

  it("reads the age as the viewed partner's own, whichever partner is older", () => {
    const assumptions = useAssumptionsStore().values;
    const h = JSON.parse(JSON.stringify(HOUSEHOLD));
    const [m1] = h.members;
    Object.assign(m1, { planToAge: 86, targetRetirementAge: 51 });
    m1.salary.annualCTC = 1500000;
    const m2 = { ...JSON.parse(JSON.stringify(m1)), id: "m2", dateOfBirth: "1983-06-15" };
    m2.salary.hikePercent = 5;
    h.members.push(m2);
    for (const r of h.otherIncome) r.amount = 51907;
    h.investments = [15503928, 1288462, 16207253, 11643415, 10264162].map((value, i) => ({
      ...h.investments[i], value: value / 2, ownerId: "m2",
    }));
    const view = { ...LENS, viewingMemberId: "m2" };
    for (const targetAge of [45, 50]) {
      const r = requiredMonthlyContributionFor({ snapshot: h, assumptions, lens: view, targetAge, currentYear: 2027 });
      // m2 is five years older than m1, and the run counts m1's age.
      const lastsAt = (age: number) => moneyLasts({ snapshot: h, assumptions, lens: LENS, stopAge: age - 5, currentYear: 2027 });
      if (r.paceFireAge != null) expect(lastsAt(r.paceFireAge)).toBe(true);
      if (r.requiredMonthlyReal === 0) expect(lastsAt(targetAge)).toBe(true);
    }
  });
  it("never gives a partner a date the shared money does not last from", () => {
    const assumptions = useAssumptionsStore().values;
    const h = JSON.parse(JSON.stringify(HOUSEHOLD));
    const [first] = h.members;
    const person = (id: string, born: number, annualCTC: number, targetRetirementAge: number) => ({
      ...JSON.parse(JSON.stringify(first)),
      id, dateOfBirth: `${born}-06-15`, planToAge: 83, targetRetirementAge,
      salary: { ...first.salary, annualCTC },
    });
    h.members = [person("m1", 1981, 658006, 52), person("m2", 1989, 884610, 55)];
    h.otherIncome = [];
    h.expenses.avgMonthly = 50695;
    const row = (type: string, value: number, monthlyContribution: number, ownerId: string) =>
      ({ id: `${type}-${ownerId}`, type, value, monthlyContribution, ownerId });
    h.investments = [
      row("EPF_VPF", 6438751, 15053, "m2"), row("MutualFunds", 577936, 10591, "m1"),
      row("FD", 7088839, 0, "m1"), row("PPF", 1025694, 0, "m1"), row("NPS", 1387664, 0, "m2"),
    ];
    const k = derive(h, assumptions, LENS, { currentYear: 2027 });
    for (const m of k.individualFireByMember) {
      if (!(m.individualFireAge <= LATEST_QUOTED_AGE)) continue;
      // The run counts the first earner's age.
      const stopAge = m.individualFireAge + k.anchorAge - m.anchorAge;
      expect(moneyLasts({ snapshot: h, assumptions, lens: LENS, stopAge, currentYear: 2027 })).toBe(true);
    }
  });

  it("holds a partner's date to the run, on a household where the amount alone named a short one", () => {
    const assumptions = useAssumptionsStore().values;
    const h = {"name":"z","setupMode":"Couple","profileComplete":true,"wizardCompleted":true,"members":[{"id":"m1","name":"m1","dateOfBirth":"1986-06-15","role":"ADULT","planToAge":90,"targetRetirementAge":59,"city":"Metro","health":"Healthy","riskAppetite":"Moderate","marital":"Married","employmentStatus":"Employed","salary":{"annualCTC":1069069,"hikePercent":6,"hasEpf":true}},{"id":"m2","name":"m2","dateOfBirth":"1984-06-15","role":"ADULT","planToAge":84,"targetRetirementAge":48,"city":"Metro","health":"Healthy","riskAppetite":"Moderate","marital":"Married","employmentStatus":"Employed","salary":{"annualCTC":2730537,"hikePercent":6,"hasEpf":true}}],"businesses":[],"otherIncome":[{"id":"o1","type":"Rental","source":"Direct","amount":15952,"frequency":"M","ownerId":"m1","isTaxExempt":false,"label":"r"}],"investments":[{"id":"EPF_VPF","type":"EPF_VPF","value":6724679,"monthlyContribution":2686,"ownerId":"m2"},{"id":"MutualFunds","type":"MutualFunds","value":7103025,"monthlyContribution":32382,"ownerId":"m2"},{"id":"FD","type":"FD","value":13149508,"monthlyContribution":0,"ownerId":"m2"},{"id":"PPF","type":"PPF","value":3631058,"monthlyContribution":0,"ownerId":"m2"},{"id":"NPS","type":"NPS","value":1485511,"monthlyContribution":0,"ownerId":"m1"}],"liabilities":[],"insurance":[],"expenses":{"avgMonthly":138944,"recurring":[],"plannedFuture":[]},"extendedFamilyContingencyPercent":0.075,"healthcareCorpusReservationPercent":0.2,"glidePath":{"enabled":false}} as unknown as Household;
    const k = derive(h, assumptions, { ...LENS, viewingMemberId: "m2" }, { currentYear: 2027 });
    const m = k.individualFireByMember.find((x) => x.memberId === "m2")!;
    if (m.individualFireAge <= LATEST_QUOTED_AGE) {
      const stopAge = m.individualFireAge + k.anchorAge - m.anchorAge;
      expect(moneyLasts({ snapshot: h, assumptions, lens: LENS, stopAge, currentYear: 2027 })).toBe(true);
    }
  });

  it("marks a surplus that would not last, and only one", () => {
    const assumptions = useAssumptionsStore().values;
    let marked = 0;
    for (let targetAge = 40; targetAge <= 55; targetAge++) {
      const r = requiredMonthlyContributionFor({ snapshot: HOUSEHOLD, assumptions, lens: LENS, targetAge, currentYear: 2027 });
      const lasts = moneyLasts({ snapshot: HOUSEHOLD, assumptions, lens: LENS, stopAge: targetAge, currentYear: 2027 });
      if (r.surplusWillNotLast) {
        marked++;
        expect(r.gapReal).toBeLessThanOrEqual(0);
        expect(lasts).toBe(false);
      } else if (r.gapReal <= 0) {
        expect(r.moneyRunsShort).toBe(false);
      }
    }
    expect(marked).toBeGreaterThan(0);
  });
});
