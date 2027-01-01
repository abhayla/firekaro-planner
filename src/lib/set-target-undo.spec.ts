import { describe, it, expect } from "vitest";
import { undoStillApplies, type TargetNow, type TargetUndo } from "./set-target-undo";

const undo: TargetUndo = {
  age: 48,
  slider: 48,
  delayOn: true,
  targets: [{ id: "a", targetRetirementAge: 47 }],
  viewing: null,
};
const after: TargetNow = {
  slider: null,
  delayOn: false,
  viewing: null,
  members: [
    { id: "a", targetRetirementAge: 48 },
    { id: "b", targetRetirementAge: 55 },
  ],
};

describe("undoing Set as my target", () => {
  it("is offered while nothing has changed since", () => {
    expect(undoStillApplies(undo, after)).toBe(true);
  });
  it("is withdrawn once the saved age changes some other way", () => {
    const members = [{ id: "a", targetRetirementAge: 51 }];
    expect(undoStillApplies(undo, { ...after, members })).toBe(false);
  });
  it("is withdrawn once the slider moves, the delay move returns, or another person is viewed", () => {
    expect(undoStillApplies(undo, { ...after, slider: 50 })).toBe(false);
    expect(undoStillApplies(undo, { ...after, delayOn: true })).toBe(false);
    expect(undoStillApplies(undo, { ...after, viewing: "a" })).toBe(false);
  });
});
