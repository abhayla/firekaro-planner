/**
 * Bills with an end year that are still running on the stop day. The number counts such a bill
 * for the whole retirement (the kernel's rule, gh #176), so it drops when the stop is later than
 * the bill's end. The screen says which bill, so the jump is not a mystery. PURE.
 */
export function billsStillRunning(
  lines: readonly { label: string; endYear?: number; amount: number }[],
  currentYear: number,
  yearsToStop: number,
): { label: string; endYear: number; more: number } | null {
  const stopYear = currentYear + Math.max(0, yearsToStop);
  const running = lines
    .filter((l) => l.amount > 0 && typeof l.endYear === "number" && l.endYear >= stopYear)
    .sort((a, b) => b.amount - a.amount);
  const top = running[0];
  return top ? { label: top.label, endYear: top.endYear!, more: running.length - 1 } : null;
}
