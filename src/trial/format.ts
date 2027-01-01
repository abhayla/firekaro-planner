const L = 1e5;
const CR = 1e7;

export const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");

/** One money style everywhere: ₹x.xx Cr, ₹x.x L, or the full figure under a lakh. */
export function money(v: number): string {
  if (!Number.isFinite(v)) return "—";
  if (Math.abs(v) >= CR - 5000) return `₹${(v / CR).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0Cr`;
  if (Math.abs(v) >= L) return `₹${(v / L).toFixed(1)}\u00a0L`;
  return inr(v);
}

/** The value as it is printed, so a difference can be taken from the two figures on screen. */
export function printed(v: number): number {
  const step = Math.abs(v) >= CR - 5000 ? L : Math.abs(v) >= L ? 10_000 : 1;
  return Math.round(v / step) * step;
}

export function words(v: number): string {
  if (v >= CR) return `₹${(+(v / CR).toFixed(2)).toLocaleString("en-IN")} crore`;
  if (v >= L) return `₹${+(v / L).toFixed(2)} lakh`;
  return inr(v);
}

/** Printed parts that add to the printed total: round in the total's own step. */
export function partsThatAdd(total: number, parts: number[]): number[] {
  const step = total >= CR - 5000 ? L : total >= L ? 10_000 : 1;
  const target = Math.round(total / step);
  const raw = parts.map((p) => p / step);
  const out = raw.map(Math.floor);
  const order = raw.map((r, i) => [r - out[i], i]).sort((a, b) => b[0] - a[0]);
  const spare = target - out.reduce((s, x) => s + x, 0);
  for (let k = 0; k < spare && k < order.length; k += 1) out[order[k][1]] += 1;
  return out.map((x) => x * step);
}

export const pct = (v: number) => `${+(v * 100).toFixed(1)}%`;

/** A goal's name, the same on every screen. */
export const goalName = (label: string) =>
  label.replace(" — all kids", "").replace("Education", "College").replace(" (every 3 yrs)", ", every 3 years: only the first counted").replace("overseas Masters", "study abroad").replace(/ abroad$/, ": study abroad").replace("study: study", "study");
