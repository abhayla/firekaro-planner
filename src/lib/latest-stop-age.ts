/** Later than this, or closer than this to the end of the plan, a stop age is not an answer. */
const LATEST_ANSWER_AGE = 70;
const MIN_YEARS_LEFT = 10;

/** The latest age the app quotes as "you can stop at". A later one reads as not reached. PURE. */
export function latestStopAge(planToAge: number): number {
  return Math.min(LATEST_ANSWER_AGE, planToAge - MIN_YEARS_LEFT);
}

export function isAnswerAge(age: number | null | undefined, planToAge: number): age is number {
  return age != null && Number.isFinite(age) && age <= latestStopAge(planToAge);
}
