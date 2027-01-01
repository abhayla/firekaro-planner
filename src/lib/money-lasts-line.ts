/** Whether the money lasts, in one sentence, for the screens that say it beside an age. PURE. */
import { howLongMoneyLasts, type MoneyLastsInput } from "@/lib/money-lasts";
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

/**
 * What is behind the money running out, shown only when the run proves it: the goal whose removal
 * moves the age most, and money not yet open, if being able to use it would move the age. Property
 * waiting to be sold is not "locked money". Empty when neither changes the answer.
 */
export function runOutCause(input: MoneyLastsInput, runsOutAge: number): string {
  const later = (changed: Partial<MoneyLastsInput>) => {
    const age = howLongMoneyLasts({ ...input, ...changed }).steadyRunsOutAge;
    return age === null ? Infinity : age;
  };
  const says = (age: number) => (age === Infinity ? "to the end of your plan" : `to ${age}`);
  const said: string[] = [];

  let named = "";
  let best = runsOutAge;
  input.goals.forEach((goal, i) => {
    if (!goal.label) return;
    const age = later({ goals: input.goals.filter((_, j) => j !== i) });
    if (age > best) [best, named] = [age, goal.label];
  });
  if (named) said.push(`Without ${named}, it would last ${says(best)}.`);

  const shut = (p: MoneyLastsInput["pots"][number]) => !p.property && p.opensYear > runsOutAge - input.anchorAge;
  if (input.pots.some(shut)) {
    const age = later({ pots: input.pots.map((p) => (shut(p) ? { ...p, opensYear: 0 } : p)) });
    if (age > runsOutAge) said.push(`If savings still locked at ${runsOutAge} could be used, it would last ${says(age)}.`);
  }
  return said.length ? ` ${said.join(" ")}` : "";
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
