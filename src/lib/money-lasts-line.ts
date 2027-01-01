/** Whether the money lasts, in one sentence, for the screens that say it beside an age. PURE. */
export interface LastsLineInput {
  stopAge: number;
  planToAge: number;
  /** True when the money is already enough, so the stop is today. */
  stopNow: boolean;
  steadyRunsOutAge: number | null;
  badStartRunsOutAge: number | null;
  /** What falls due or is still locked when the money runs out, from `runOutCause`. */
  cause?: string;
}

/** A goal this many years before the run-out still counts as falling due around then. */
const GOAL_NEAR_YEARS = 3;

/**
 * What is going on when the money runs out: the largest goal due around then, and money that has
 * not yet opened. Said as facts beside the age, not as a proof of which one did it. Empty when
 * neither is there. Years count from today, as in the money-lasts run.
 */
export function runOutCause(input: {
  anchorAge: number;
  runsOutAge: number;
  stopYear: number;
  goals: ReadonlyArray<{ year: number; amount: number; label?: string; todayAmount?: number }>;
  pots: ReadonlyArray<{ opensYear: number; valueAtStop: number }>;
  money: (rupees: number) => string;
}): string {
  const out = input.runsOutAge - input.anchorAge;
  // A goal dated before work stops is paid in the stop year.
  const due = input.goals
    .map((g) => ({ ...g, paid: Math.max(g.year, input.stopYear) }))
    .filter((g) => g.label && g.paid <= out && g.paid >= out - GOAL_NEAR_YEARS)
    .sort((a, b) => b.amount - a.amount)[0];
  const locked = input.pots.filter((p) => p.opensYear > out).reduce((s, p) => s + Math.max(0, p.valueAtStop), 0);
  const goal = due ? `${due.label} (${input.money(due.todayAmount ?? due.amount)} at today's prices) falls due around then` : "";
  const shut = locked >= 1e5 ? `${input.money(locked)} is still locked` : "";
  const said = [goal, shut].filter(Boolean).join(", and ");
  return said ? ` ${said.charAt(0).toUpperCase()}${said.slice(1)}.` : "";
}

export function moneyLastsSentence(input: LastsLineInput): string {
  const { stopAge, planToAge, steadyRunsOutAge: steady, badStartRunsOutAge: bad } = input;
  const stop = input.stopNow ? "Stop now" : `Stop at ${stopAge}`;
  // The bad start is said only when it is worse.
  if (steady !== null) {
    const worse = bad !== null && bad < steady ? `; after a bad start, at ${bad}` : "";
    if (steady < stopAge) return `Your money runs out at ${steady}, while you are still working${worse}.`;
    return `${stop}: your money runs out at ${steady}${worse}.${input.cause ?? ""}`;
  }
  return bad === null
    ? `${stop}: your money lasts to ${planToAge}, even after a bad start.`
    : `${stop}: your money lasts to ${planToAge}; after a bad start, only to ${bad}.`;
}
