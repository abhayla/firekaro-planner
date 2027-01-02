/**
 * A FIRE date assumes the money keeps earning enough after stopping. When the household's own
 * holdings do not, every screen that names the date has to name that condition with it.
 */
import { isAnswerAge, latestStopAge } from "@/lib/latest-stop-age";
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
  /** Later ages were tried up to this one; null when none was left to try. */
  searchedTo?: number | null;
  /** Extra months of saving today's mix needs, when it still lands on the same age. */
  extraMonths: number;
  runsShortAge: number;
}

type DeriveResult = ReturnType<typeof derive>;

export function dateConditionFor(
  shown: DeriveResult,
  atTodaysMix: (targetRetirementAge?: number) => DeriveResult,
): DateCondition | null {
  const age = shown.householdFireAge;
  if (!isAnswerAge(age, shown.planToAge, shown.anchorAge, shown.olderAgeShift) || !isReached(shown.yearsToRegular, shown.planToAge - shown.anchorAge)) return null;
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
  const atPlanned = workingAge(own, shown.planToAge);
  // Compared in years, not ages: two dates months apart can round to the same age.
  const extraYears = atPlanned == null ? 0 : own.yearsToRegular - shown.yearsToRegular;
  // Under half a month rounds to no extra saving at all.
  if (atPlanned != null && extraYears < 1 / 24) return null;
  const todaysMixAge = atPlanned ?? laterAge(age, latestStopAge(shown.planToAge, shown.olderAgeShift), shown.planToAge, atTodaysMix);
  if (atPlanned == null && todaysMixAge != null && todaysMixAge < age) return null;
  return {
    age,
    needs: short.needs,
    earns: short.earns,
    todaysMixAge,
    searchedTo: shown.anchorAge < latestStopAge(shown.planToAge, shown.olderAgeShift) ? latestStopAge(shown.planToAge, shown.olderAgeShift) : null,
    extraMonths: Math.round(extraYears * 12),
    runsShortAge: short.runsShortAge,
  };
}

const workingAge = (r: DeriveResult, planToAge: number): number | null =>
  isAnswerAge(r.householdFireAge, planToAge, r.anchorAge, r.olderAgeShift) && isReached(r.yearsToRegular, r.planToAge - r.anchorAge)
    ? r.householdFireAge
    : null;

/**
 * The planned age can be the hardest to reach, as it asks the money to last longest. So before
 * saying no age works, ask at later ones: the horizon shortens, so once one works, later ones do.
 */
function laterAge(from: number, last: number, planToAge: number, at: (stopAge: number) => DeriveResult): number | null {
  const works = (stopAge: number) => {
    const found = workingAge(at(stopAge), planToAge);
    return found != null && found <= stopAge ? found : null;
  };
  let low = from + 1;
  let high = last;
  let best = high >= low ? works(high) : null;
  if (best == null) return null;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const found = works(mid);
    if (found == null) low = mid + 1;
    else [best, high] = [Math.min(best, found), mid];
  }
  return best;
}

const percent = (r: number) => `${(r * 100).toFixed(1)}%`;

export function dateConditionText(c: DateCondition): { headline: string; detail: string } {
  const headline = `Age ${c.age} if the money you live on earns about ${percent(c.needs)} a year after you stop.`;
  const today = `Today's mix earns about ${percent(c.earns)}`;
  const short = `money runs short around age ${c.runsShortAge}`;
  let detail = `${today}: left as it is, ${c.searchedTo == null ? "it does not work" : `no age up to ${c.searchedTo} works`}, and stopping at ${c.age} ${short.replace("money ", "")}.`;
  if (c.todaysMixAge != null) {
    detail =
      c.todaysMixAge > c.age
        ? `${today}: left as it is, age ${c.todaysMixAge}. Stopping at ${c.age} on it, ${short}.`
        : `${today}: left as it is, you need about ${c.extraMonths} more ${c.extraMonths === 1 ? "month" : "months"} of saving. Without them, ${short}.`;
  }
  return { headline, detail };
}
