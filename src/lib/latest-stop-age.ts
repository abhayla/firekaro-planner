/** Later than this, or closer than this to the end of the plan, a stop age is not an answer. */
const LATEST_ANSWER_AGE = 70;
const MIN_YEARS_LEFT = 10;

/**
 * The latest future age the app quotes as "you can stop at". A later one reads as not reached. PURE.
 * `olderBy` is how much older the older partner is than the person whose age is quoted, so that the
 * age limit does not depend on which of the two was typed first.
 */
export function latestStopAge(planToAge: number, olderBy = 0): number {
  return Math.min(LATEST_ANSWER_AGE - olderBy, planToAge - MIN_YEARS_LEFT);
}

/** Today is always an answer: someone who can already stop is never told they cannot. */
export function isAnswerAge(
  age: number | null | undefined,
  planToAge: number,
  todayAge = 0,
  olderBy = 0,
): age is number {
  return age != null && Number.isFinite(age) && age <= Math.max(latestStopAge(planToAge, olderBy), Math.ceil(todayAge));
}

/** Years from today to the latest stop age. */
export function answerYearsLeft(todayAge: number, planToAge: number, olderBy = 0): number {
  return Math.max(0, latestStopAge(planToAge, olderBy) - todayAge);
}

/** The same limit for a figure held as years from today. */
export function isAnswerYears(years: number, todayAge: number, planToAge: number, olderBy = 0): boolean {
  return Number.isFinite(years) && (years <= 0 || todayAge + years <= latestStopAge(planToAge, olderBy));
}
