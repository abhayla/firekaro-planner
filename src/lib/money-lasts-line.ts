/** Whether the money lasts, in one sentence, for the screens that say it beside an age. PURE. */
export interface LastsLineInput {
  stopAge: number;
  planToAge: number;
  /** True when the money is already enough, so the stop is today. */
  stopNow: boolean;
  steadyRunsOutAge: number | null;
  badStartRunsOutAge: number | null;
}

export function moneyLastsSentence(input: LastsLineInput): string {
  const { stopAge, planToAge, steadyRunsOutAge: steady, badStartRunsOutAge: bad } = input;
  const stop = input.stopNow ? "Stop now" : `Stop at ${stopAge}`;
  // The bad start is said only when it is worse.
  if (steady !== null) {
    const worse = bad !== null && bad < steady ? `; after a bad start, at ${bad}` : "";
    if (steady < stopAge) return `Your money runs out at ${steady}, while you are still working${worse}.`;
    return `${stop}: your money runs out at ${steady}${worse}.`;
  }
  return bad === null
    ? `${stop}: your money lasts to ${planToAge}, even after a bad start.`
    : `${stop}: your money lasts to ${planToAge}; after a bad start, only to ${bad}.`;
}
