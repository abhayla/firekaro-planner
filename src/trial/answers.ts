import type { Extras } from "./extras";
import { emptyQuickAnswers, type QuickAnswersDraft } from "@/types/quick-number";
import { words } from "./format";

/** What the trial asks. Text as typed, so nothing is silently changed. */
export type Typed = Record<FieldKey, string>;
export type FieldKey =
  | "age" | "targetAge" | "income" | "partner" | "spouseCorpus" | "spend" | "emi" | "loanYearsLeft"
  | "market" | "safe" | "deposits" | "sip" | "kids" | "kidsAge" | "education" | "wedding";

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
    note: "After tax and PF.",
    fields: [{ key: "income", label: "Take-home, a month", unit: "₹", per: " a month" }],
  },
  {
    title: "What do you spend in a month?",
    note: "Include rent and other loan EMIs. Leave out investing.",
    fields: [
      { key: "spend", label: "Spending, without home loan EMI", unit: "₹", per: " a month" },
      { key: "emi", label: "Home loan EMI (empty if none)", unit: "₹", per: " a month", optional: true },
      { key: "loanYearsLeft", label: "Years left on the loan", optional: true },
    ],
  },
  {
    title: "What have you saved?",
    note: "Leave out gold and your home. Type 0 if none.",
    fields: [
      { key: "market", label: "Mutual funds and shares", unit: "₹" },
      { key: "safe", label: "Provident funds, public provident fund (PPF) and pension", unit: "₹" },
      { key: "deposits", label: "Fixed deposits and bank savings", unit: "₹", optional: true },
      { key: "spouseCorpus", label: "Partner's savings", unit: "₹", optional: true, onlyWithPartner: true },
    ],
  },
  {
    title: "How much do you invest a month?",
    note: "Include PF cut from pay. 0 if none.",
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
  hasEpf: boolean | null;
  /** True once they confirm or change the spending figure: money left over then is not spending. */
  spendFixed?: boolean;
  /** Added after the questions; see extras.ts. */
  extras?: Extras;
}
export const emptyDraft = (): Draft => ({ typed: {}, partner: false, hasEpf: null });

const num = (s: string | undefined) => Number(String(s ?? "").replace(/[₹,\s]/g, "") || 0);

export function fieldError(f: Field, d: Draft): string {
  const raw = String(d.typed[f.key] ?? "").trim();
  const n = num(raw);
  if (f.onlyWithPartner && !d.partner) return "";
  if (!raw) {
    if (f.key === "loanYearsLeft" && num(d.typed.emi)) return "Type the years left, so the loan is counted correctly.";
    const cost = num(d.typed.education) || num(d.typed.wedding);
    if (cost && (f.key === "kids" || f.key === "kidsAge")) return "Needed to count the children's costs.";
    return f.optional ? "" : f.unit ? "Type an amount." : "Type a number.";
  }
  if (!/^₹?[\d,\s]+$/.test(raw)) return f.unit ? "Type the full number: 500000 for 5 lakh." : "Type a whole number, like 32.";
  const age = num(d.typed.age);
  if (f.key === "age" && (n < 18 || n > 65)) return "Type an age from 18 to 65.";
  if (f.key === "targetAge" && age >= 18 && age <= 65) {
    const low = Math.max(40, age + 1);
    if (n < low || n > 70) return `Choose an age from ${low} to 70.`;
  }
  if (f.key === "loanYearsLeft" && (n > 30 || (num(d.typed.emi) && n < 1))) return "Type 1 to 30 years.";
  if (f.key === "kids" && (n > 6 || (n < 1 && (num(d.typed.education) || num(d.typed.wedding))))) return "Type 1 to 6 children.";
  if (f.key === "kidsAge" && (n > 25 || (age && num(d.typed.kids) && age - n < 15))) return "Type the youngest child's age, 0 to 25, at least 15 years below yours.";
  if (!f.unit) return "";
  if (f.key === "spend" && n === 0) return "Spending cannot be 0.";
  if (f.key === "income" && n === 0) return "With no pay coming in, we cannot work out an age.";
  if (n > 0 && n < 1000) return `That is only ₹${n}. Did you mean ${words(n * (f.per ? 1000 : 1e5))}?`;
  if (n > (f.per ? 1e7 : 1e10)) return "That looks too large. Please check.";
  const income = num(d.typed.income);
  if (f.key === "spend" && income && n > income * 3) return "That is over three times what comes home. Please check.";
  if (f.key === "sip" && income && n > income) return "That is more than what comes home. Please check.";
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
  const deposits = num(t.deposits);
  const corpus = market + safe + deposits;
  const emi = num(t.emi);
  return {
    ...emptyQuickAnswers(num(t.age)),
    age: num(t.age),
    targetAge: num(t.targetAge),
    income: num(t.income),
    hasEpf: d.hasEpf === true,
    spend: num(t.spend),
    ...(d.spendFixed ? { spendFixed: true } : {}),
    hasLoan: emi > 0,
    emi,
    loanYearsLeft: num(t.loanYearsLeft),
    corpus,
    debtSharePercent: corpus ? (safe / corpus) * 100 : 0,
    depositSharePercent: corpus ? (deposits / corpus) * 100 : 0,
    spouseCorpus: d.partner ? num(t.spouseCorpus) : 0,
    includeSpouse: d.partner,
    sip: num(t.sip),
    kids: num(t.kids),
    kidsAge: num(t.kidsAge),
    education: num(t.education),
    wedding: num(t.wedding),
  };
}
