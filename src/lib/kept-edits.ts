/** What a person changed on a form, with what each box held before they changed it. */
export type KeptEdits = Record<string, { value: unknown; was: unknown }>;

export function editsOf(form: Record<string, unknown>, fresh: Record<string, unknown>): KeptEdits {
  return Object.fromEntries(
    Object.entries(form)
      .filter(([key, value]) => value !== fresh[key])
      .map(([key, value]) => [key, { value, was: fresh[key] }]),
  );
}

/** The form as it starts again: a figure that has since changed elsewhere wins over the typed one. */
export function withEdits(fresh: Record<string, unknown>, edits: KeptEdits): Record<string, unknown> {
  const out = { ...fresh };
  for (const [key, edit] of Object.entries(edits)) if (edit.was === fresh[key]) out[key] = edit.value;
  return out;
}
