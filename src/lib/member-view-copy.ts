/** Wording for the "Viewing as <member>" screens. Each reason mirrors `individual-fire.ts`. */
export function memberDifferenceLine(input: {
  name: string;
  /** The member's share of shared rows, 0 to 1 (`jointShareFor`). */
  share: number;
  stopAge: number;
  householdStopAge: number;
}): string {
  const { name, share, stopAge, householdStopAge } = input;
  const stop = stopAge === householdStopAge ? "" : ` It stops at ${stopAge}, not ${householdStopAge}.`;
  return `Differs from the household: only ${name}'s own money and costs plus ${Math.round(share * 100)}% of shared; no dependents' costs, family goals or locked-savings check. The number assumes others pay the rest after stopping, children and family goals included; until then these savings still carry the family's present costs.${stop}`;
}
