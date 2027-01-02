import { ageFromDOB } from "@/lib/age";

/**
 * The household stops together: the first earner takes `age` and the other partner the age they
 * will be in that same year, so their older entry cannot override what was just chosen. An age
 * past what a person can save (over 80) is left blank, and one under 30 is held at 30.
 */
export function householdTargets(
  earners: readonly { id: string; dateOfBirth?: string; relation?: string }[],
  age: number,
  asOf: Date = new Date(),
): { id: string; targetRetirementAge: number | undefined }[] {
  const ownerAge = earners[0] ? ageFromDOB(earners[0].dateOfBirth, asOf) : 0;
  const others = earners
    .slice(1)
    .filter((m) => !/\b(child|son|daughter|brother|sister|sibling|parent|father|mother)\b/i.test(m.relation ?? ""));
  return [...earners.slice(0, 1), ...others].map((m, i) => {
    const own = ageFromDOB(m.dateOfBirth, asOf);
    const theirs = i > 0 && own > 0 && ownerAge > 0 ? age - ownerAge + own : age;
    return { id: m.id, targetRetirementAge: theirs > 80 ? undefined : Math.max(30, theirs) };
  });
}

/** What "Set as my target" replaced, and whether it is still safe to put it back. PURE. */
export interface TargetUndo {
  /** The age that was set. */
  age: number;
  slider: number | null;
  delayOn: boolean;
  /** What each person had (`targetRetirementAge`) and what was written over it (`setTo`). */
  targets: { id: string; targetRetirementAge: number | undefined; setTo: number | undefined }[];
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
