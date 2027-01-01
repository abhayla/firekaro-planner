/** Later than this, or closer than this to the end of the plan, a stop age is not an answer. */
const LATEST_ANSWER_AGE = 70;
const MIN_YEARS_LEFT = 10;

/** The latest future age the app quotes as "you can stop at". A later one reads as not reached. PURE. */
export function latestStopAge(planToAge: number): number {
  return Math.min(LATEST_ANSWER_AGE, planToAge - MIN_YEARS_LEFT);
}

/** Today is always an answer: someone who can already stop is never told they cannot. */
export function isAnswerAge(
  age: number | null | undefined,
  planToAge: number,
  todayAge = 0,
): age is number {
  return age != null && Number.isFinite(age) && age <= Math.max(latestStopAge(planToAge), Math.ceil(todayAge));
}

/** Years from today to the latest stop age. */
export function answerYearsLeft(todayAge: number, planToAge: number): number {
  return Math.max(0, latestStopAge(planToAge) - todayAge);
}

/** The same limit for a figure held as years from today. */
export function isAnswerYears(years: number, todayAge: number, planToAge: number): boolean {
  return Number.isFinite(years) && (years <= 0 || todayAge + years <= latestStopAge(planToAge));
}
