/** Common-sense checks on the calculation the trial uses, over made-up households. Run with SENSE=1. */
import { describe, it } from "vitest";
import { writeFileSync } from "node:fs";
import { applyQuickAnswers } from "@/lib/quick-number";
import { derive } from "@/lib/derive";
import { emptyHousehold } from "@/stores/household";
import { DEFAULT_ASSUMPTIONS } from "@/types/assumptions";
import { getCurrentFinancialYear } from "@/lib/expense-history";
import { todayIsoLocal } from "@/lib/as-of-date";
import { toQuick, type Draft } from "./answers";

let seed = 7;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
type T = Record<string, number>;
const make = (): { t: T; pf: boolean } => {
  const age = pick([24, 30, 35, 40, 45, 52]);
  const income = pick([30, 50, 80, 120, 200, 300]) * 1000;
  const spend = Math.round((income * pick([0.35, 0.5, 0.7, 0.9])) / 1000) * 1000;
  const kids = pick([0, 0, 1, 2]);
  const emi = rnd() < 0.3 ? Math.round((income * 0.2) / 1000) * 1000 : 0;
  return {
    pf: rnd() < 0.5,
    t: {
      age, targetAge: Math.max(40, age + pick([8, 15, 20])), income, spend, emi, loanYearsLeft: emi ? pick([5, 12, 20]) : 0,
      market: pick([0, 2, 10, 50, 200]) * 1e5, safe: pick([0, 3, 15, 40]) * 1e5, deposits: pick([0, 2, 10, 30]) * 1e5,
      sip: Math.round((Math.max(0, income - spend - emi) * pick([0, 0.5, 1])) / 1000) * 1000,
      kids, kidsAge: kids ? pick([2, 8, 14]) : 0, education: kids ? pick([0, 20, 60]) * 1e5 : 0, wedding: kids ? pick([0, 10, 30]) * 1e5 : 0,
    },
  };
};
const run = (t: T, pf: boolean, premium?: number) => {
  const draft: Draft = { typed: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, String(v)])), partner: false, hasEpf: pf };
  const hh = applyQuickAnswers(emptyHousehold(), toQuick(draft), { assumptions: DEFAULT_ASSUMPTIONS }).household;
  if (premium != null) hh.healthPremiumAfterJob = premium;
  const d = derive(hh, DEFAULT_ASSUMPTIONS, { isFamilyView: false, viewingMemberId: null, currentFY: getCurrentFinancialYear(), asOfDate: todayIsoLocal() }, { currentYear: new Date().getFullYear() });
  const a = d.householdFireAge;
  return a != null && a <= d.planToAge && Number.isFinite(d.yearsToRegular) ? a : 999;
};
// [name, change, whether a later age is the sensible direction]
const CHANGES: [string, (t: T) => T, "later" | "earlier"][] = [
  ["spend +10%", (t) => ({ ...t, spend: Math.round(t.spend! * 1.1) }), "later"],
  ["college +10L", (t) => (t.kids ? { ...t, education: t.education! + 1e6 } : t), "later"],
  ["wedding +10L", (t) => (t.kids ? { ...t, wedding: t.wedding! + 1e6 } : t), "later"],
  ["EMI +10k", (t) => ({ ...t, emi: t.emi! + 10000, loanYearsLeft: t.loanYearsLeft || 10 }), "later"],
  ["funds +5L", (t) => ({ ...t, market: t.market! + 5e5 }), "earlier"],
  ["PF balance +5L", (t) => ({ ...t, safe: t.safe! + 5e5 }), "earlier"],
  ["deposits +5L", (t) => ({ ...t, deposits: t.deposits! + 5e5 }), "earlier"],
  ["invest +5k", (t) => ({ ...t, sip: t.sip! + 5000 }), "earlier"],
  ["take-home +10%, all of the rise invested", (t) => ({ ...t, income: Math.round(t.income! * 1.1), sip: t.sip! + Math.round(t.income! * 0.1) }), "earlier"],
  ["take-home +10%, investing unchanged", (t) => ({ ...t, income: Math.round(t.income! * 1.1) }), "earlier"],
];
describe.runIf(process.env.SENSE)("common sense", () => {
  it("never moves the age the wrong way", () => {
    const N = Number(process.env.SENSE_N ?? 300);
    const bad: Record<string, { n: number; worst: number; example: string }> = {};
    const note = (name: string, gap: number, example: string) => {
      const b = (bad[name] ??= { n: 0, worst: 0, example });
      b.n++;
      if (gap > b.worst) Object.assign(b, { worst: gap, example });
    };
    for (let i = 0; i < N; i++) {
      const { t, pf } = make();
      if (i && i % 10 === 0) writeFileSync("/tmp/trial/sense.txt", `households ${i}\n` + Object.entries(bad).map(([k, v]) => `${k}: ${v.n} wrong, worst ${v.worst} years\n  ${v.example}`).join("\n"));
      const base = run(t, pf);
      for (const [name, change, dir] of CHANGES) {
        const next = run(change(t), pf);
        const wrong = dir === "later" ? base - next : next - base;
        if (wrong > 0) note(name, wrong, `pf=${pf} ${JSON.stringify(t)} ${base}->${next}`);
      }
      const a = run(t, pf, 20000);
      const b = run(t, pf, 60000);
      if (b < a) note("premium 20k->60k", a - b, `pf=${pf} ${JSON.stringify(t)} ${a}->${b}`);
    }
    console.log(`households ${N}\n` + Object.entries(bad).map(([k, v]) => `${k}: ${v.n} wrong, worst ${v.worst} years\n  ${v.example}`).join("\n"));
  }, 900000);
});
