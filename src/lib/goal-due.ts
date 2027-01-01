/**
 * The line under a planned goal that falls due before work stops and is paid from savings.
 * `offset` counts from the plan's own year (`planYearOf`), which before a birthday is one less
 * than the calendar year. PURE.
 */
export function paidGoalWhen(
  planYear: number,
  offset: number,
  shortfalls: readonly { year: number }[],
): string {
  const due = planYear + offset;
  return shortfalls.some((s) => s.year === due)
    ? `due ${due}, before you stop; your savings do not fully cover it, so the plan assumes you borrow`
    : `due ${due}, before you stop, and taken from your savings then`;
}
