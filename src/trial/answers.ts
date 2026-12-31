import { emptyQuickAnswers, type QuickAnswersDraft } from "@/types/quick-number";
import { words } from "./format";

/** What the trial asks. Text as typed, so nothing is silently changed. */
export type Typed = Record<FieldKey, string>;
export type FieldKey =
  | "age" | "targetAge" | "income" | "partner" | "spouseCorpus" | "spend" | "emi" | "loanYearsLeft"
  | "market" | "safe" | "sip" | "kids" | "kidsAge" | "education" | "wedding";

export interface Field {
  key: FieldKey;
  label: string;
  unit?: "₹";
  per?: " a month";
  optional?: boolean;
  onlyWithPartner?: boolean;
}
export interface Step {
  title: string;
  note?: string;
  fields: Field[];
}

export const STEPS: Step[] = [
  {
    title: "How old are you?",
    fields: [
      { key: "age", label: "Your age" },
      { key: "targetAge", label: "Age you would like to stop working" },
    ],
  },
  {
    title: "What comes home each month?",
    note: "After tax and PF, everyone's pay together.",
    fields: [{ key: "income", label: "Take-home a month", unit: "₹", per: " a month" }],
  },
  {
    title: "What do you spend in a month?",
    note: "Rent and money to parents count. Leave out investing.",
    fields: [
      { key: "spend", label: "Spending, without home loan EMI", unit: "₹", per: " a month" },
      { key: "emi", label: "Home loan EMI (empty if none)", unit: "₹", per: " a month", optional: true },
      { key: "loanYearsLeft", label: "Years left on the loan", optional: true },
    ],
  },
  {
    title: "What have you saved?",
    note: "Leave out the home you live in.",
    fields: [
      { key: "market", label: "Mutual funds and shares", unit: "₹" },
      { key: "safe", label: "PF, PPF, NPS and deposits", unit: "₹" },
      { key: "spouseCorpus", label: "Partner's savings", unit: "₹", optional: true, onlyWithPartner: true },
    ],
  },
  {
    title: "How much do you invest a month?",
    note: "Include the PF taken from pay.",
    fields: [{ key: "sip", label: "Invested a month", unit: "₹", per: " a month" }],
  },
  {
    title: "Any big costs for children?",
    note: "Today's prices, all children together. Skip if none.",
    fields: [
      { key: "kids", label: "Number of children", optional: true },
      { key: "kidsAge", label: "Age of the youngest", optional: true },
      { key: "education", label: "College costs", unit: "₹", optional: true },
      { key: "wedding", label: "Wedding costs", unit: "₹", optional: true },
    ],
  },
];

export interface Draft {
  typed: Partial<Typed>;
  partner: boolean;
  hasEpf: boolean;
}
export const emptyDraft = (): Draft => ({ typed: {}, partner: false, hasEpf: true });

const num = (s: string | undefined) => Number(String(s ?? "").replace(/[₹,\s]/g, "") || 0);

export function fieldError(f: Field, d: Draft): string {
  const raw = String(d.typed[f.key] ?? "").trim();
  if (f.onlyWithPartner && !d.partner) return "";
  if (!raw) return f.optional ? "" : f.unit ? "Type an amount." : "Type a number.";
  if (!/^₹?[\d,\s]+$/.test(raw)) return "Use digits only, like 50000.";
  const n = num(raw);
  const age = num(d.typed.age);
  if (f.key === "age" && (n < 18 || n > 65)) return "Type an age from 18 to 65.";
  if (f.key === "targetAge") {
    const low = Math.max(40, age + 1);
    if (n < low || n > 70) return `Choose an age from ${low} to 70.`;
  }
  if (f.key === "loanYearsLeft" && n > 30) return "30 years at most.";
  if (f.key === "kids" && n > 6) return "6 at most.";
  if (f.key === "kidsAge" && n > 30) return "30 at most.";
  if (!f.unit) return "";
  if (f.key === "spend" && n === 0) return "Spending cannot be 0.";
  if (n > 0 && n < 1000) {
    const lakh = !f.per;
    return `That is only ₹${n}. Did you mean ${words(n * (lakh ? 1e5 : 1000))}?`;
  }
  const most = f.per ? 1e7 : 1e10;
  if (n > most) return "That looks too large. Please check.";
  return "";
}

export function echo(f: Field, raw: string | undefined): string {
  const n = num(raw);
  return f.unit && n && /^₹?[\d,\s]+$/.test(raw ?? "") ? words(n) + (f.per ?? "") : "";
}

/** The app's own ten-card answers, so the trial's figures are the ones `/quick` would produce. */
export function toQuick(d: Draft): QuickAnswersDraft {
  const t = d.typed;
  const market = num(t.market);
  const safe = num(t.safe);
  const corpus = market + safe;
  const emi = num(t.emi);
  return {
    ...emptyQuickAnswers(num(t.age)),
    age: num(t.age),
    targetAge: num(t.targetAge),
    income: num(t.income),
    hasEpf: d.hasEpf,
    spend: num(t.spend),
    hasLoan: emi > 0,
    emi,
    loanYearsLeft: num(t.loanYearsLeft) || 10,
    corpus,
    debtSharePercent: corpus ? (safe / corpus) * 100 : 0,
    spouseCorpus: d.partner ? num(t.spouseCorpus) : 0,
    includeSpouse: d.partner,
    sip: num(t.sip),
    kids: num(t.kids),
    kidsAge: num(t.kidsAge),
    education: num(t.education),
    wedding: num(t.wedding),
  };
}
