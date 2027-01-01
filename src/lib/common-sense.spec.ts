/**
 * Common sense, over a few hundred made-up households: more pay or savings never gives a later FIRE
 * date, and more cost or debt never gives an earlier one. Spending is held fixed while pay moves.
 *
 * SENSE_N and SENSE_SEED change which households are tried; SENSE_SHOW=1 prints every failure.
 */
import { describe, it, expect } from "vitest";
import { derive } from "@/lib/derive";
import { emptyHousehold } from "@/stores/household";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import type { Household, Investment } from "@/types/household";

const LENS = { isFamilyView: false, viewingMemberId: null, currentFY: "2026-27", asOfDate: "2026-12-31" };
const HOUSEHOLDS = Number(process.env.SENSE_N ?? 300);

let seed = Number(process.env.SENSE_SEED ?? 7);
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = <T>(values: T[]) => values[Math.floor(rnd() * values.length)]!;

interface Made {
  age: number;
  stopAt: number;
  annualPay: number;
  monthlySpend: number;
  funds: number;
  pf: number;
  deposits: number;
  invested: number;
  emi: number;
  loanYears: number;
  goal: number;
}

function make(): Made {
  const age = pick([24, 30, 35, 40, 45, 52]);
  const annualPay = pick([5, 8, 12, 18, 30, 60]) * 1e5;
  const monthly = annualPay / 12;
  const emi = rnd() < 0.3 ? Math.round(monthly * 0.15) : 0;
  return {
    age,
    stopAt: Math.max(40, age + pick([8, 15, 20])),
    annualPay,
    monthlySpend: Math.round(monthly * pick([0.25, 0.4, 0.55, 0.7])),
    funds: pick([0, 2, 10, 50, 200]) * 1e5,
    pf: pick([0, 3, 15, 40]) * 1e5,
    deposits: pick([0, 2, 10, 30]) * 1e5,
    invested: Math.round(monthly * pick([0, 0.1, 0.25])),
    emi,
    loanYears: emi ? pick([5, 12, 20]) : 0,
    goal: pick([0, 0, 10, 30]) * 1e5,
  };
}

function household(m: Made): Household {
  const h = emptyHousehold();
  h.members = [
    {
      id: "a", name: "A", dateOfBirth: `${2026 - m.age}-01-01`, role: "ADULT", targetRetirementAge: m.stopAt,
      city: "Metro", health: "Healthy", riskAppetite: "Moderate", marital: "Single",
      salary: { annualCTC: m.annualPay, hikePercent: 0, hasEpf: false },
    },
  ];
  const row = (id: string, type: Investment["type"], value: number, monthlyContribution = 0): Investment =>
    ({ id, type, label: id, value, monthlyContribution, ownerId: "a" });
  h.investments = [
    row("funds", "MutualFunds", m.funds, m.invested),
    row("pf", "PPF", m.pf),
    row("deposits", "FD", m.deposits),
  ].filter((i) => i.value > 0 || i.monthlyContribution! > 0);
  h.expenses.avgMonthly = m.monthlySpend;
  if (m.emi > 0) {
    const endYear = 2026 + m.loanYears;
    h.liabilities = [
      {
        id: "loan", name: "Home loan", type: "HomeLoan", outstandingBalance: m.emi * 12 * m.loanYears * 0.65,
        monthlyEMI: m.emi, interestRate: 8.5, ownerId: "a", isSharedWithSpouse: false, derivedEndYear: endYear,
      },
    ];
    h.expenses.recurring = [
      {
        id: "auto-loan-loan", label: "EMI", amount: m.emi, frequency: "M", source: "auto-loan",
        sourceRefId: "loan", endYear, ownerId: "a",
      },
    ];
  }
  if (m.goal > 0) {
    h.expenses.plannedFuture = [
      {
        id: "goal", label: "Goal", todayAmount: m.goal, targetYear: 2034, isMultiYear: false,
        kind: "general", inflationBucket: "general", ownerId: "Household",
      },
    ];
  }
  return h;
}

/** Years to FIRE as a user can reach it; never is a very large number. */
function years(m: Made): number {
  const d = derive(household(m), DEFAULT_ASSUMPTIONS, LENS, { currentYear: 2026 });
  return d.householdFireAge != null && Number.isFinite(d.yearsToRegular) ? d.yearsToRegular : 999;
}

const BETTER: Record<string, (m: Made) => Made> = {
  "funds +5L": (m) => ({ ...m, funds: m.funds + 5e5 }),
  "PF +5L": (m) => ({ ...m, pf: m.pf + 5e5 }),
  "deposits +5L": (m) => ({ ...m, deposits: m.deposits + 5e5 }),
  "funds +1 rupee": (m) => ({ ...m, funds: m.funds + 1 }),
  "investing +5k a month": (m) => ({ ...m, invested: m.invested + 5000 }),
  "pay +10%": (m) => ({ ...m, annualPay: Math.round(m.annualPay * 1.1) }),
};
const WORSE: Record<string, (m: Made) => Made> = {
  "spending +10%": (m) => ({ ...m, monthlySpend: Math.round(m.monthlySpend * 1.1) }),
  "goal +10L": (m) => ({ ...m, goal: m.goal + 1e6 }),
  "EMI +10k": (m) => ({ ...m, emi: m.emi + 10_000, loanYears: m.loanYears || 10 }),
};

/** The date is worked out in whole months. */
const ONE_MONTH = 1 / 12;

/**
 * A date held back by the money reachable before 60 is in whole years, so one just free of that
 * hold can differ from it by a few months while the age shown is the same.
 */
const sameAgeWholeYears = (a: number, b: number) =>
  Math.ceil(a - 1e-9) === Math.ceil(b - 1e-9) && (Number.isInteger(a) || Number.isInteger(b));

describe("common sense over made-up households", () => {
  it("never moves the date the wrong way", () => {
    const wrong: string[] = [];
    for (let i = 0; i < HOUSEHOLDS; i++) {
      const m = make();
      const base = years(m);
      for (const [dir, changes] of [[1, BETTER], [-1, WORSE]] as const) {
        for (const [name, change] of Object.entries(changes)) {
          const next = years(change(m));
          if ((next - base) * dir > ONE_MONTH + 1e-6 && !sameAgeWholeYears(base, next)) {
            wrong.push(`${name}: ${base.toFixed(2)} then ${next.toFixed(2)} ${JSON.stringify(m)}`);
          }
        }
      }
    }
    if (process.env.SENSE_SHOW) console.log(`WRONG ${wrong.length}\n${wrong.join("\n")}`);
    expect(wrong.slice(0, 10)).toEqual([]);
  }, 600_000);
});
