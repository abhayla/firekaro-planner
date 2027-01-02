/** The order in which two partners were typed changes nothing. */
import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { derive } from "./derive";
import { isAnswerAge } from "./latest-stop-age";
import { requiredMonthlyContributionFor } from "./required-contribution";
import { emptyHousehold } from "@/stores/household";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Household } from "@/types/household";

const AS_OF = "2027-06-15";
const lens = { isFamilyView: false, viewingMemberId: null, currentFY: "2027-28", asOfDate: AS_OF };

interface Person {
  born: string;
  pay: number;
  target?: number;
  planToAge?: number;
}

function couple(first: Person, second: Person, monthly: number): Household {
  setActivePinia(createPinia());
  const household = emptyHousehold();
  const member = (id: string, p: Person) => ({
    id,
    name: id,
    role: "ADULT",
    dateOfBirth: p.born,
    targetRetirementAge: p.target,
    planToAge: p.planToAge,
    salary: { annualCTC: p.pay },
  });
  household.members = [member("a", first), member("b", second)] as unknown as Household["members"];
  household.expenses.avgMonthly = monthly;
  return household;
}

/** Everything as calendar years and money, so the two orders can be compared. */
function answers(household: Household) {
  const k = derive(household, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2027 });
  // Counted from the plan's year, as the first person's birthday may not have come round yet.
  const inYear = (age: number) => k.planYear + age - k.anchorAge;
  const year = (years: number) => {
    const age = Number.isFinite(years) ? k.anchorAge + Math.ceil(years) : null;
    return isAnswerAge(age, k.planToAge, k.anchorAge, k.olderAgeShift) ? inYear(age) : null;
  };
  return {
    date: year(k.yearsToRegular),
    lean: year(k.yearsToLean),
    fat: year(k.yearsToFat),
    target: inYear(k.targetRetirementAge),
    end: inYear(k.planToAge),
    number: Math.round(k.fireNumber),
    planYear: k.planYear,
  };
}

const CASES: [string, Person, Person, number][] = [
  ["a blank target beside a typed one", { born: "1992-01-01", pay: 2_400_000, target: 60 }, { born: "1982-01-01", pay: 1_600_000 }, 110_000],
  ["a target already passed", { born: "1976-03-01", pay: 2_400_000, target: 50 }, { born: "1982-11-01", pay: 1_600_000, target: 60 }, 110_000],
  ["a date past 70 for the older one", { born: "1992-01-01", pay: 1_800_000, target: 50 }, { born: "1972-01-01", pay: 1_200_000, target: 55 }, 130_000],
  ["birthdays either side of today", { born: "1985-03-01", pay: 3_000_000, target: 50 }, { born: "1987-11-01", pay: 1_200_000, target: 52 }, 90_000],
  ["one typed plan-to age", { born: "1990-01-01", pay: 2_000_000, target: 50, planToAge: 80 }, { born: "1994-01-01", pay: 2_000_000, target: 50 }, 80_000],
];

describe("the typing order of a couple", () => {
  it.each(CASES)("changes nothing with %s", (_name, x, y, monthly) => {
    expect(answers(couple(x, y, monthly))).toEqual(answers(couple(y, x, monthly)));
  });

  it("plans a blank plan-to age to 90 at least", () => {
    const [, x, y, monthly] = CASES[4]!;
    expect(answers(couple(x, y, monthly)).end).toBe(2027 + 90 - 33);
  });
});

describe("pay counted after 60", () => {
  const byName = (h: Household) =>
    derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2027 }).earnsPast60
      .map((p) => `${p.name} ${p.untilAge}`)
      .sort();

  it("names the partner who is needed past 60, whoever was typed first", () => {
    const older = { born: "1975-01-01", pay: 1_800_000, target: 55 };
    const younger = { born: "1990-01-01", pay: 2_400_000, target: 55 };
    const named = byName(couple(older, younger, 80_000));
    expect(named).toEqual([expect.stringMatching(/^a (6[1-9]|70)$/)]);
    expect(byName(couple(younger, older, 80_000))).toEqual(named.map((n) => n.replace("a ", "b ")));
  });

  it("says nothing when both finish by 60", () => {
    const x = { born: "1992-01-01", pay: 3_000_000, target: 50 };
    expect(byName(couple(x, x, 60_000))).toEqual([]);
  });
});

describe("what else follows the date", () => {
  const withFunds = (x: Person, y: Person, monthly: number, owner: string, value: number) => {
    const h = couple(x, y, monthly);
    h.investments = [{ id: "f", type: "MutualFunds", label: "f", ownerId: owner, value }] as Household["investments"];
    return h;
  };

  it("names the age pay is counted to from the date shown, also where a bad start moves it", () => {
    const h = withFunds(
      { born: "1992-01-01", pay: 1_800_000, target: 50 },
      { born: "1977-01-01", pay: 2_400_000, target: 50 },
      80_000,
      "b",
      10_000_000,
    );
    const k = derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2027 });
    const olderAtDate = k.anchorAge + k.olderAgeShift + Math.ceil(k.yearsToRegular);
    expect(k.earnsPast60.map((p) => p.untilAge)).toEqual(olderAtDate > 60 ? [olderAtDate] : []);
  });

  it.each([40_000, 90_000])("gives each partner the same own date at %i a month", (monthly) => {
    const x = { born: "1992-01-01", pay: 1_800_000, target: 50 };
    const y = { born: "1972-01-01", pay: 2_400_000, target: 60 };
    const own = (h: Household) =>
      derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2027 })
        .individualFireByMember.map((m) => [m.memberId, m.individualFireAge, Math.round(m.individualFireNumber)])
        .sort();
    const first = withFunds(x, y, monthly, "b", 3_000_000);
    const other = withFunds(x, y, monthly, "b", 3_000_000);
    other.members.reverse();
    expect(own(other)).toEqual(own(first));
  });
});

describe("an age past the older partner's limit", () => {
  it("is said to be that, not an amount nobody could save", () => {
    const h = couple({ born: "1992-01-01", pay: 1_800_000, target: 50 }, { born: "1972-01-01", pay: 2_400_000, target: 60 }, 80_000);
    const at = (targetAge: number) =>
      requiredMonthlyContributionFor({ snapshot: h, assumptions: DEFAULT_ASSUMPTIONS, lens, targetAge, currentYear: 2027 });
    expect(at(51)).toMatchObject({ pastOlderLimit: true, requiredMonthlyReal: Number.POSITIVE_INFINITY });
    expect(at(50).pastOlderLimit).toBe(false);
  });
});

describe("money locked to 60, held by either partner", () => {
  const household = () => {
    const h = couple({ born: "1981-03-01", pay: 2_500_000, target: 60 }, { born: "1974-09-01", pay: 375_000, target: 50 }, 62_500);
    const row = (id: string, type: string, value: number, monthlyContribution: number, ownerId: string) =>
      ({ id, type, label: id, value, monthlyContribution, ownerId }) as Household["investments"][number];
    h.investments = [
      row("pf", "EPF_VPF", 3_000_000, 50_000, "b"),
      row("mf", "MutualFunds", 0, 50_000, "a"),
      row("na", "NPS", 10_000_000, 55_000, "b"),
      row("fd", "FD", 2_000_000, 0, "a"),
    ];
    return h;
  };

  it("gives the same money, tax and date whoever was typed first", () => {
    const figures = (h: Household) => {
      const k = derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2027 });
      return {
        years: Math.ceil(k.yearsToRegular),
        number: Math.round(k.fireNumber),
        usable: Math.round(k.fireWithdrawableCorpus),
        pension: Math.round(k.taxProfile.pensionAnnual),
      };
    };
    const swapped = household();
    swapped.members.reverse();
    expect(figures(swapped)).toEqual(figures(household()));
  });
});

describe("locked money opens at its owner's own 60", () => {
  const pensionMix = (ownerId: "a" | "b") => {
    const h = couple({ born: "1972-03-01", pay: 2_400_000, target: 55 }, { born: "1987-03-01", pay: 1_800_000, target: 45 }, 60_000);
    h.investments = [
      { id: "pf", type: "EPF_VPF", label: "pf", value: 20_000_000, monthlyContribution: 0, ownerId },
      { id: "mf", type: "MutualFunds", label: "mf", value: 8_000_000, monthlyContribution: 10_000, ownerId: "a" },
    ] as Household["investments"];
    return derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2027 }).fireNumber;
  };

  it("needs more when the money is the older partner's, who reaches 60 sooner", () => {
    expect(pensionMix("a")).toBeGreaterThan(pensionMix("b"));
  });
});

describe("locked money of a partner who does not earn", () => {
  const number = (born: string) => {
    const h = couple({ born: "1987-03-01", pay: 2_400_000, target: 45 }, { born, pay: 0, target: 45 }, 60_000);
    h.investments = [
      { id: "ppf", type: "PPF", label: "ppf", value: 10_000_000, monthlyContribution: 0, ownerId: "b" },
      { id: "mf", type: "MutualFunds", label: "mf", value: 8_000_000, monthlyContribution: 10_000, ownerId: "a" },
    ] as Household["investments"];
    return derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2027 }).fireNumber;
  };

  it("opens at their own 60, not the earner's", () => {
    expect(number("1968-03-01")).toBeGreaterThan(number("1987-03-01"));
  });
});

describe("no amount for a stop with the older partner past 70, whoever was typed first", () => {
  const amount = (swap: boolean) => {
    const h = couple({ born: "1975-03-01", pay: 2_400_000, target: 60 }, { born: "1987-03-01", pay: 1_200_000, target: 60 }, 60_000);
    if (swap) h.members.reverse();
    const base = derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2027 });
    // The older is 51 now: a stop 22 years on finds them 73.
    const result = requiredMonthlyContributionFor({
      snapshot: h, assumptions: DEFAULT_ASSUMPTIONS, lens, currentYear: 2027, targetAge: base.anchorAge + 22,
    });
    return { past: result.pastOlderLimit, reachable: Number.isFinite(result.requiredMonthlyReal) };
  };

  it("says the same in both orders", () => {
    expect(amount(false)).toEqual({ past: true, reachable: false });
    expect(amount(true)).toEqual({ past: true, reachable: false });
  });
});

describe("NPS that brings a date back inside the age limit", () => {
  const figures = (swap: boolean) => {
    const h = couple({ born: "1968-03-01", pay: 2_400_000, target: 55 }, { born: "1982-03-01", pay: 1_200_000, target: 55 }, 80_000);
    h.investments = [
      { id: "n", type: "NPS", label: "n", value: 20_000_000, monthlyContribution: 50_000, ownerId: "a" },
    ] as Household["investments"];
    if (swap) h.members.reverse();
    const k = derive(h, DEFAULT_ASSUMPTIONS, lens, { currentYear: 2027 });
    return { years: Math.ceil(k.yearsToRegular), number: Math.round(k.fireNumber), usable: Math.round(k.fireWithdrawableCorpus) };
  };

  it("keeps the number for the date NPS reaches, in both orders", () => {
    expect(figures(true)).toEqual(figures(false));
    // Judging the age limit before NPS was taken gave this couple ₹3.19 Cr.
    expect(figures(false).number).toBeGreaterThan(40_000_000);
  });
});
