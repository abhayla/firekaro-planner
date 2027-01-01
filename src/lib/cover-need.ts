/**
 * How much term cover each salaried earner's family would need if that earner died, and the
 * health cover commonly advised. A rule of thumb agreed with the calculation recheck (1 Jan
 * 2027), not a statutory figure. In today's money, with no growth and no discounting. PURE.
 *
 * Need = loans + (yearly spending − the other earner's after-tax pay) × years + planned goals
 *        − money that can be spent now. With nobody depending on the earner: loans only.
 */
import { ageFromDOB } from "@/lib/age";
import { toMonthly } from "@/lib/cashflow";
import { computeTax } from "@/lib/tax";
import { isAdultRole, type Household, type Investment, type Member } from "@/types/household";

const CHILD_INDEPENDENT_AT = 22;
const MIN_YEARS = 10;
const DEFAULT_STOP_AGE = 60;
const SPENDABLE = new Set<Investment["type"]>(["Stocks", "MutualFunds", "REIT", "International", "Cash", "FD", "Gold"]);

export interface CoverNeed {
  memberId: string;
  need: number;
  /** False ⇒ only the loans are counted. */
  someoneDepends: boolean;
  years: number;
}

const pay = (m: Member) => m.salary?.annualCTC ?? 0;

export function lifeCoverNeeds(household: Household, today: Date, fy: string): CoverNeed[] {
  const year = today.getFullYear();
  const age = (m: Member) => ageFromDOB(m.dateOfBirth, today);
  const takeHome = (m: Member) =>
    pay(m) > 0 ? pay(m) - computeTax({ grossIncome: pay(m), regime: "NEW", fy }).totalTax : 0;

  const loans = household.liabilities.reduce((s, l) => s + l.outstandingBalance, 0);
  // Loan EMIs are left out: the balance above pays them off.
  const spending =
    household.expenses.avgMonthly * 12 +
    household.expenses.recurring
      .filter((r) => r.source !== "auto-loan" && (r.endYear == null || r.endYear >= year))
      .reduce((s, r) => s + toMonthly({ amount: r.amount, period: r.frequency }) * 12, 0);
  const goals = household.expenses.plannedFuture
    .filter((g) => g.targetYear >= year)
    .reduce((s, g) => s + g.todayAmount, 0);
  const spendable = household.investments
    .filter((i) => SPENDABLE.has(i.type) && !(i.type === "Gold" && i.subtype === "Physical"))
    .reduce((s, i) => s + i.value, 0);

  return household.members
    .filter((m) => pay(m) > 0)
    .map((earner) => {
      const others = household.members.filter((m) => m.id !== earner.id);
      const dependents = others.filter((m) => !isAdultRole(m.role));
      const partners = others.filter((m) => isAdultRole(m.role));
      const otherPay = partners.reduce((s, m) => s + takeHome(m), 0);
      const someoneDepends = dependents.length > 0 || (partners.length > 0 && otherPay < spending);
      if (!someoneDepends) {
        return { memberId: earner.id, need: Math.round(Math.max(0, loans - spendable)), someoneDepends, years: 0 };
      }
      const childYears = dependents.map((m) => CHILD_INDEPENDENT_AT - age(m)).filter((y) => y <= CHILD_INDEPENDENT_AT);
      const partnerYears = partners.map((m) => (m.targetRetirementAge ?? DEFAULT_STOP_AGE) - age(m));
      const years = Math.max(MIN_YEARS, ...childYears, ...partnerYears);
      const need = loans + Math.max(0, spending - otherPay) * years + goals - spendable;
      return { memberId: earner.id, need: Math.round(Math.max(0, need)), someoneDepends, years };
    });
}

/** Common advice, not a requirement: a family floater, and a separate cover for dependent parents. */
export function healthCoverTarget(household: Household, today: Date): number {
  const dependants = household.members.filter((m) => !isAdultRole(m.role));
  const parents = dependants.filter((m) => ageFromDOB(m.dateOfBirth, today) >= 45);
  const family = household.members.length > 1;
  return (family ? 10_00_000 : 5_00_000) + (parents.length ? 10_00_000 : 0);
}
