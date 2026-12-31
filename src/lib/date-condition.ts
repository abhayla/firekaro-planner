/**
 * A FIRE date assumes the money keeps earning enough after stopping. When the household's own
 * holdings do not, every screen that names the date has to name that condition with it.
 */
import type { derive } from "./derive";
import { returnShortfall } from "./decumulation";
import { isReached } from "./stress-test";

export interface DateCondition {
  /** The FIRE age the screens show. */
  age: number;
  /** Return a year the money lived on needs after stopping, and what today's mix earns. */
  needs: number;
  earns: number;
  /** The age that works if the money stays invested as it is, or null when none does. */
  todaysMixAge: number | null;
  runsShortAge: number;
}

type DeriveResult = ReturnType<typeof derive>;

export function dateConditionFor(
  shown: DeriveResult,
  atTodaysMix: () => DeriveResult,
): DateCondition | null {
  const age = shown.householdFireAge;
  if (age == null || !isReached(shown.yearsToRegular, shown.planToAge - shown.anchorAge)) return null;
  const plan = shown.latePlan ?? shown;
  const short = returnShortfall({
    swr: plan.effectiveSWR,
    stopAge: age,
    planToAge: shown.planToAge,
    retirementReturn: plan.retirementReturn,
    realLivingReturn: plan.realLivingReturn,
    householdInflation: plan.householdInflation,
  });
  if (!short) return null;
  // Someone holding more than the date asks for may be covered on today's mix all the same.
  const own = atTodaysMix();
  const todaysMixAge =
    own.householdFireAge != null && isReached(own.yearsToRegular, own.planToAge - own.anchorAge)
      ? own.householdFireAge
      : null;
  if (todaysMixAge != null && todaysMixAge <= age) return null;
  return { age, needs: short.needs, earns: short.earns, todaysMixAge, runsShortAge: short.runsShortAge };
}

const percent = (r: number) => `${(r * 100).toFixed(1)}%`;

export function dateConditionText(c: DateCondition): { headline: string; detail: string } {
  const headline = `Age ${c.age} if the money you live on earns about ${percent(c.needs)} a year after you stop.`;
  const today = `Today's mix earns about ${percent(c.earns)}`;
  return {
    headline,
    detail:
      c.todaysMixAge != null
        ? `${today}: left as it is, age ${c.todaysMixAge}. Stopping at ${c.age} on it, money runs short around age ${c.runsShortAge}.`
        : `${today}: left as it is, no age works, and stopping at ${c.age} runs short around age ${c.runsShortAge}.`,
  };
}
