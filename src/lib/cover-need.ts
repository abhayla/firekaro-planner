import { basicForNpsCap, employerPfInPay } from "@/lib/salary-cash";
import { singleEarnerNpsArgs } from "@/lib/tax";
/**
 * How much term cover each earner's family would need if that earner died, and the health cover
 * commonly advised. A rule of thumb agreed with the calculation recheck (1 Jan 2027), not a
 * statutory figure. In today's money, with no growth and no discounting. PURE.
 *
 * Need = loans + Σ over the years (family's spending − partner's take-home while they still work)
 *        + planned goals − money that can be spent now. With nobody depending: loans only.
 */
import { ageFromDOB } from "@/lib/age";
import { toMonthly } from "@/lib/cashflow";
import { isEarningMember } from "@/lib/member-earning";
import { employerNpsOf, netCashSalary, pfFromInvestmentRows, PROFESSIONAL_TAX_ANNUAL_PER_EARNER } from "@/lib/salary-cash";
import { computeTax } from "@/lib/tax";
import type { Household, Investment, Member } from "@/types/household";

const CHILD_INDEPENDENT_AT = 22;
const MIN_YEARS = 10;
const DEFAULT_STOP_AGE = 60;
/** A parent is this much older than the earner; an earner who calls themselves one is not. */
const PARENT_AGE_GAP = 15;
const SPENDABLE = new Set<Investment["type"]>(["Stocks", "MutualFunds", "REIT", "International", "Cash", "FD", "Gold"]);

export interface CoverNeed {
  memberId: string;
  need: number;
  /** False ⇒ only the loans are counted. */
  someoneDepends: boolean;
  years: number;
}

const born = (m: Member) => Number(m.dateOfBirth.slice(0, 4));

/** How one person stands to another, read from the free-text relation and the age gap. */
function kin(m: Member, to: Member): "partner" | "child" | "parent" | "other" {
  const relation = m.relation ?? "";
  if (/\b(brother|sister|sibling)\b/i.test(relation)) return "other";
  if (/\b(parent|father|mother|mom|mum|dad|grand\w*|in-law)\b/i.test(relation) && born(to) - born(m) >= PARENT_AGE_GAP) {
    return "parent";
  }
  if (/\b(spouse|wife|husband|partner)\b/i.test(relation)) return "partner";
  const younger = born(m) - born(to) >= PARENT_AGE_GAP;
  // "Son" or "Daughter-in-law" can describe the user or their partner: read as a child only with
  // the age gap, or as a dependant.
  if (/\b(child|son|daughter)\b/i.test(relation) && !/in-law/i.test(relation) && (m.role === "DEPENDENT" || younger)) {
    return "child";
  }
  if (m.role === "ADULT") return "partner";
  return younger ? "child" : "other";
}

export function lifeCoverNeeds(household: Household, today: Date, fy: string): CoverNeed[] {
  const year = today.getFullYear();
  const age = (m: Member) => ageFromDOB(m.dateOfBirth, today);
  const takeHome = (m: Member) => {
    const pay = m.salary?.annualCTC ?? 0;
    if (pay <= 0) return 0;
    return netCashSalary({
      annualCTC: pay,
      annualPf: pfFromInvestmentRows(household, m.id),
      annualEmployerNps: employerNpsOf([m]),
      annualTax: computeTax({
        grossIncome: pay,
        regime: "NEW",
        fy,
        ...singleEarnerNpsArgs(
          m.salary?.employerNpsAnnual ?? 0,
          basicForNpsCap(m.salary),
          m.salary?.employerSector ?? "private",
          employerPfInPay(m.salary, pfFromInvestmentRows(household, m.id)),
        ),
      }).totalTax,
      professionalTax: PROFESSIONAL_TAX_ANNUAL_PER_EARNER,
    }).annual;
  };
  const { avgMonthly, recurring, plannedFuture } = household.expenses;
  // With no spending entered there is nothing to judge against.
  if (avgMonthly <= 0 && !recurring.some((r) => r.source === "manual" && r.amount > 0)) return [];

  const loans = household.liabilities.reduce((s, l) => s + l.outstandingBalance, 0);
  const goals = plannedFuture.filter((g) => g.targetYear >= year).reduce((s, g) => s + g.todayAmount, 0);
  const spendable = household.investments
    .filter((i) => SPENDABLE.has(i.type) && !(i.type === "Gold" && i.subtype === "Physical"))
    .reduce((s, i) => s + i.value, 0);

  return household.members
    .filter((m) => isEarningMember(m, household.businesses))
    .map((earner) => {
      const others = household.members.filter((m) => m.id !== earner.id);
      const children = others.filter((m) => kin(m, earner) === "child" && age(m) < CHILD_INDEPENDENT_AT);
      const parents = others.filter((m) => kin(m, earner) === "parent" && !(m.salary?.annualCTC ?? 0));
      const partners = others.filter((m) => kin(m, earner) === "partner");
      const stopIn = (m: Member) => (m.targetRetirementAge ?? DEFAULT_STOP_AGE) - age(m);
      const years = Math.max(
        MIN_YEARS,
        ...children.map((m) => CHILD_INDEPENDENT_AT - age(m)),
        ...partners.map(stopIn),
      );
      // The earner's own life premiums end with them. Loan EMIs are in the balance already.
      const ownPolicies = new Set(
        household.insurance.filter((p) => p.type === "Life" && p.insuredPersonId === earner.id).map((p) => p.id),
      );
      const lines = recurring.filter(
        (r) => r.source !== "auto-loan" && !(r.source === "auto-insurance" && ownPolicies.has(r.sourceRefId ?? "")),
      );
      let gap = 0;
      for (let k = 0; k < years; k++) {
        const spend =
          avgMonthly * 12 +
          lines
            .filter((r) => r.endYear == null || r.endYear >= year + k)
            .reduce((s, r) => s + toMonthly({ amount: r.amount, period: r.frequency }) * 12, 0);
        const partnerPay = partners.reduce((s, m) => s + (k < stopIn(m) ? takeHome(m) : 0), 0);
        gap += Math.max(0, spend - partnerPay);
      }
      const someoneDepends = children.length > 0 || parents.length > 0 || (partners.length > 0 && gap > 0);
      const need = someoneDepends ? loans + gap + goals - spendable : loans - spendable;
      return { memberId: earner.id, need: Math.round(Math.max(0, need)), someoneDepends, years: someoneDepends ? years : 0 };
    });
}

/**
 * Common advice, not a requirement: 10 lakh for a family (5 for one person), and a separate 10
 * lakh on parents who depend on it. `covered` counts each part only up to its own figure, so a
 * large cover on the parents does not stand in for the family's.
 */
export function healthCover(
  household: Household,
  today: Date,
): { target: number; covered: number } {
  const first = household.members.find((m) => m.role === "ADULT");
  const parentIds = new Set(
    first
      ? household.members
          .filter((m) => m.id !== first.id && kin(m, first) === "parent" && !(m.salary?.annualCTC ?? 0))
          .map((m) => m.id)
      : [],
  );
  const sum = (forParents: boolean) =>
    household.insurance
      .filter((p) => p.type === "Health" && parentIds.has(p.insuredPersonId) === forParents)
      .reduce((s, p) => s + p.sumAssured, 0);
  const family = household.members.length - parentIds.size > 1 ? 10_00_000 : 5_00_000;
  const parents = parentIds.size ? 10_00_000 : 0;
  return { target: family + parents, covered: Math.min(sum(false), family) + Math.min(sum(true), parents) };
}
