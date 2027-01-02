import { ageFromDOB } from "@/lib/age";

/**
 * The household stops together: the first earner takes `age` and every other earner the age they
 * will be in that same year, so a partner's older entry cannot override what was just chosen.
 */
export function householdTargets(
  earners: readonly { id: string; dateOfBirth?: string }[],
  age: number,
  asOf: Date = new Date(),
): { id: string; targetRetirementAge: number }[] {
  const ownerAge = earners[0] ? ageFromDOB(earners[0].dateOfBirth, asOf) : 0;
  return earners.map((m) => {
    const own = ageFromDOB(m.dateOfBirth, asOf);
    return { id: m.id, targetRetirementAge: own > 0 && ownerAge > 0 ? age - ownerAge + own : age };
  });
}

/** What "Set as my target" replaced, and whether it is still safe to put it back. PURE. */
export interface TargetUndo {
  /** The age that was set. */
  age: number;
  slider: number | null;
  delayOn: boolean;
  /** What each person had (`targetRetirementAge`) and what was written over it (`setTo`). */
  targets: { id: string; targetRetirementAge: number | undefined; setTo: number }[];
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
    (t) => now.members.find((m) => m.id === t.id)?.targetRetirementAge === t.setTo,
  );
}
