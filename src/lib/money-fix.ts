/**
 * When the money runs short at a stop age, the one change to suggest, tried in this order: save
 * more each month, stop later, spend less. Each is checked with the same calculation that said the
 * money runs short. PURE.
 */
import { latestStopAge } from "@/lib/latest-stop-age";
import { partnerAgeGaps } from "@/lib/derive";
import { howLongMoneyLasts, type MoneyLastsInput, type MoneyPot } from "@/lib/money-lasts";
import { moneyAtStop, type MoneyAtStop, type MoneyAtStopInput } from "@/lib/money-at-stop";
import { MIN_LIVING_RETENTION, requiredMonthlyContributionFor } from "@/lib/required-contribution";

export type MoneyFix =
  /** ₹ a month over today's saving, in today's money. */
  | { kind: "save-more"; monthlyMore: number }
  | { kind: "stop-later"; age: number }
  /** ₹ a month from the stop, in today's money, beside what the plan assumes. */
  | { kind: "spend-less"; monthlySpend: number; monthlyPlanned: number };

const SAVING_STEP = 500;
const SPENDING_STEP = 500;

const lasts = (money: MoneyLastsInput): boolean => {
  const result = howLongMoneyLasts(money);
  return result.status === "ok" && result.steadyRunsOutAge === null;
};

/** The money at the stop with `monthly` more saved in every year until then, credited at year end. */
function withMoreSaved(money: MoneyLastsInput, monthly: number): MoneyLastsInput {
  let added = 0;
  for (let year = 0; year < money.stopYear; year++) {
    const growth = money.realReturn(year);
    added = added * (1 + (Number.isFinite(growth) ? growth : 0)) + monthly * 12;
  }
  const open = money.pots.filter((p) => p.opensYear <= money.stopYear);
  const openValue = open.reduce((s, p) => s + p.valueAtStop, 0);
  // Held the same way as the money already open.
  const pots: MoneyPot[] =
    openValue > 0
      ? money.pots.map((p) =>
          p.opensYear <= money.stopYear
            ? { ...p, valueAtStop: p.valueAtStop * (1 + added / openValue) }
            : p,
        )
      : [...money.pots, { opensYear: money.stopYear, valueAtStop: added, taxAs: "deposits", sharesShare: 0 }];
  return { ...money, pots };
}

function saveMore(input: MoneyAtStopInput, money: MoneyAtStop): MoneyFix | null {
  // Not offered where today's spare money is no guide: none to start with, or a salary ends first.
  if (money.stopYear === 0 || money.gapNow > 0 || money.salaryEndsBeforeStop) return null;
  const solved = requiredMonthlyContributionFor({
    ...input,
    lens: { ...input.lens, isFamilyView: false, viewingMemberId: null },
    targetAge: input.stopAge,
    solve: false,
  });
  // No more than the household could put away and still live.
  const spare = solved.feasibleMonthlyCeilingReal - solved.currentMonthlyReal;
  const most = Math.floor(spare / SAVING_STEP);
  if (!(most > 0) || !lasts(withMoreSaved(money, most * SAVING_STEP))) return null;
  let low = 0;
  let high = most;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (lasts(withMoreSaved(money, mid * SAVING_STEP))) high = mid;
    else low = mid;
  }
  return { kind: "save-more", monthlyMore: high * SAVING_STEP };
}

function stopLater(input: MoneyAtStopInput, money: MoneyAtStop): MoneyFix | null {
  // Nothing to put off for a household in which nobody draws a salary.
  if (!input.snapshot.members.some((m) => (m.salary?.annualCTC ?? 0) > 0)) return null;
  const asOf = new Date(input.lens.asOfDate ?? `${input.currentYear}-04-01`);
  const last = latestStopAge(money.anchorAge + money.endYear, partnerAgeGaps(input.snapshot, asOf).older);
  for (let age = money.anchorAge + money.workStopsYear + 1; age <= last; age++) {
    if (lasts(moneyAtStop({ ...input, stopAge: age }))) return { kind: "stop-later", age };
  }
  return null;
}

const livingAt = (money: MoneyAtStop) => (money.spendAt(money.workStopsYear) - money.premiumAt(money.workStopsYear)) / 12;

/** The same money with living costs of `monthly` from the stop. Health premiums stay in full. */
function withSpending(money: MoneyAtStop, monthly: number): MoneyLastsInput {
  const at = money.workStopsYear;
  const living = livingAt(money);
  return {
    ...money,
    spendAt: (year) =>
      year < at
        ? money.spendAt(year)
        : (money.spendAt(year) - money.premiumAt(year)) * (monthly / living) + money.premiumAt(year),
  };
}

function spendLess(money: MoneyAtStop): MoneyFix | null {
  const at = money.workStopsYear;
  const living = livingAt(money);
  const spending = (monthly: number) => withSpending(money, monthly);
  // A cut past half is not a plan, the same floor the monthly-saving solver keeps.
  const floor = Math.ceil((living * MIN_LIVING_RETENTION) / SPENDING_STEP);
  let low = floor;
  let high = Math.floor(living / SPENDING_STEP) + 1;
  if (!(floor > 0) || !lasts(spending(floor * SPENDING_STEP))) return null;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (lasts(spending(mid * SPENDING_STEP))) low = mid;
    else high = mid;
  }
  const premium = money.premiumAt(at) / 12;
  return {
    kind: "spend-less",
    monthlySpend: Math.round(low * SPENDING_STEP + premium),
    monthlyPlanned: Math.round(living + premium),
  };
}

/** How long the money lasts with one suggested change made. Nothing is saved. */
export function previewFix(input: MoneyAtStopInput, fix: MoneyFix) {
  if (fix.kind === "stop-later") return howLongMoneyLasts(moneyAtStop({ ...input, stopAge: fix.age }));
  const money = moneyAtStop(input);
  if (fix.kind === "save-more") return howLongMoneyLasts(withMoreSaved(money, fix.monthlyMore));
  const premium = money.premiumAt(money.workStopsYear) / 12;
  // The figure shown carries the premium and is rounded; the living part is a whole step.
  const living = Math.round((fix.monthlySpend - premium) / SPENDING_STEP) * SPENDING_STEP;
  return howLongMoneyLasts(withSpending(money, living));
}

/** Every single change that would be enough, the one to suggest first. Empty when the money lasts. */
export function moneyFixes(input: MoneyAtStopInput): MoneyFix[] {
  const money = moneyAtStop(input);
  const now = howLongMoneyLasts(money);
  if (now.status !== "ok" || now.steadyRunsOutAge === null) return [];
  return [saveMore(input, money), stopLater(input, money), spendLess(money)].filter(
    (f): f is MoneyFix => f !== null,
  );
}

/** Null when the money already lasts, when nothing can be worked out, or when no one change is enough. */
export function moneyFix(input: MoneyAtStopInput): MoneyFix | null {
  return moneyFixes(input)[0] ?? null;
}
