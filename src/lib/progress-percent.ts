/** Whole percent, 0 to 100. Short of the target is never shown as 100. */
export function progressTowards(have: number, target: number): number {
  if (!(target > 0) || !Number.isFinite(have)) return 0;
  if (have >= target) return 100;
  return Math.min(99, Math.max(0, Math.round((have / target) * 100)));
}
