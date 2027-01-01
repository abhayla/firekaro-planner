/** What "Set as my target" replaced, and whether it is still safe to put it back. PURE. */
export interface TargetUndo {
  /** The age that was set. */
  age: number;
  slider: number | null;
  delayOn: boolean;
  targets: { id: string; targetRetirementAge: number | undefined }[];
  viewing: string | null;
}

export interface TargetNow {
  slider: number | null;
  delayOn: boolean;
  viewing: string | null;
  members: readonly { id: string; targetRetirementAge?: number }[];
}

/** False once anything it would put back has been changed since, so Undo never overwrites a later choice. */
export function undoStillApplies(undo: TargetUndo, now: TargetNow): boolean {
  if (now.slider != null || now.delayOn || now.viewing !== undo.viewing) return false;
  return undo.targets.every(
    (t) => now.members.find((m) => m.id === t.id)?.targetRetirementAge === undo.age,
  );
}
