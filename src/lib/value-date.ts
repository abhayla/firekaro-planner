/** "Updated on" for a holding: the day its value was last entered, as YYYY-MM-DD local time. PURE. */
import type { Investment } from "@/types/household";

export const todayIso = (now: Date = new Date()): string => now.toLocaleDateString("en-CA");

export function formatValueDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y!, m! - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** Dates every holding whose value is new or changed against `previous`; the rest keep their date. */
export function stampValueDates(next: Investment[], previous: Investment[], today: string = todayIso()): Investment[] {
  const before = new Map(previous.map((i) => [i.id, i]));
  return next.map((i) => {
    const old = before.get(i.id);
    const date = old && old.value === i.value ? old.valueUpdatedOn : today;
    return date ? { ...i, valueUpdatedOn: date } : i;
  });
}

/** One line for under a total: the oldest date, and how many values have none. */
export function oldestValueNote(rows: Investment[]): string {
  if (rows.length === 0) return "";
  const dates = rows.flatMap((r) => (r.valueUpdatedOn ? [r.valueUpdatedOn] : [])).sort();
  const undated = rows.length - dates.length;
  const parts: string[] = [];
  if (dates[0]) parts.push(`Oldest value entered on ${formatValueDate(dates[0])}.`);
  if (undated > 0) parts.push(`Date not recorded for ${undated} of ${rows.length} ${rows.length === 1 ? "holding" : "holdings"}.`);
  return parts.join(" ");
}
