/** Starting again erases the household, so ask first when something has been entered. PURE. */
import type { Household } from "@/types/household";

export const START_OVER_QUESTION = "Start again? Everything entered so far will be erased.";

export function hasEntries(h: Household): boolean {
  return (
    h.members.length > 0 ||
    h.businesses.length > 0 ||
    h.otherIncome.length > 0 ||
    h.investments.length > 0 ||
    h.liabilities.length > 0 ||
    h.insurance.length > 0 ||
    h.expenses.avgMonthly > 0 ||
    h.expenses.recurring.length > 0 ||
    h.expenses.plannedFuture.length > 0
  );
}

/** Anything beyond who is in the family: income, money, loans, cover or spending. PURE. */
export function hasMoney(h: Household): boolean {
  return hasEntries({ ...h, members: [] }) || h.members.some((m) => (m.salary?.annualCTC ?? 0) > 0);
}

/** Only a plan never finished and holding no money may be replaced without asking. PURE. */
export function mayReplaceSilently(h: Household): boolean {
  return !h.wizardCompleted && !hasMoney(h);
}

export const SAMPLE_QUESTION = "Load this sample? Everything entered so far will be erased.";
export const REPLACE_PLAN_QUESTION =
  "Replace your saved plan with these answers? Everything you entered about your household, including insurance and goals, will be erased. Your assumptions and feature choices stay.";
