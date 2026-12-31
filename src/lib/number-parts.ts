/** The FIRE number split into its three parts, for the bar under "Why is the number so big?". */
export interface NumberPart {
  key: "living" | "goals" | "medical";
  label: string;
  value: number;
  /** Share of the whole, 0 to 100. */
  share: number;
}

export function numberParts(parts: { living: number; goals: number; medical: number }): NumberPart[] {
  const rows = [
    { key: "living" as const, label: "Your living, with its tax", value: parts.living },
    { key: "goals" as const, label: "Family goals and support", value: parts.goals },
    { key: "medical" as const, label: "Medical and health cover", value: parts.medical },
  ].map((r) => ({ ...r, value: Number.isFinite(r.value) ? Math.max(0, r.value) : 0 }));
  const total = rows.reduce((s, r) => s + r.value, 0);
  return rows.filter((r) => r.value >= 1).map((r) => ({ ...r, share: (r.value / total) * 100 }));
}
