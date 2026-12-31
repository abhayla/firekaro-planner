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

/**
 * What the family part holds: the planned goals, the tax on selling to pay for them, and support
 * for extended family, which is paid for life. They add back to the part they explain.
 */
export function familyLines(input: {
  /** The family part of the number, today's rupees at the stop age. */
  goals: number;
  /** Planned goals plus support, priced today. */
  familyToday: number;
  /** Planned goals as typed, today's rupees, before tax. */
  goalsToday: number;
  /** How much must be sold to pay a rupee of goals after tax. */
  taxGrossUp: number;
  /** How far the stop age's need has moved from today's. */
  drift: number;
}): Array<{ label: string; value: number }> {
  const grossUp = Math.max(1, input.taxGrossUp || 1);
  const support = Math.min(
    input.goals,
    Math.max(0, (input.familyToday - input.goalsToday * grossUp) * (input.drift || 1)),
  );
  const paid = input.goals - support;
  return [
    { label: "Goals still to pay then, such as education and weddings", value: paid / grossUp },
    { label: "Tax on selling investments to pay for them", value: paid - paid / grossUp },
    { label: "Support for extended family, for life", value: support },
  ].filter((r) => r.value >= 1000);
}
