/** The order in which two partners were typed changes nothing. */
import { describe, it, expect } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { derive } from "./derive";
import { isAnswerAge } from "./latest-stop-age";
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
