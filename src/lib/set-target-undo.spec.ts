import { describe, it, expect } from "vitest";
import { householdTargets, undoStillApplies, type TargetNow, type TargetUndo } from "./set-target-undo";

const undo: TargetUndo = {
  age: 48,
  slider: 48,
  delayOn: true,
  targets: [{ id: "a", targetRetirementAge: 47, setTo: 48 }],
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

describe("setting the household's target", () => {
  const asOf = new Date("2027-01-02T00:00:00");
  const older = { id: "older", dateOfBirth: "1987-01-01" };
  const younger = { id: "younger", dateOfBirth: "1991-01-01" };

  it("writes the same year for both, whoever is first", () => {
    expect(householdTargets([older, younger], 55, asOf)).toEqual([
      { id: "older", targetRetirementAge: 55 },
      { id: "younger", targetRetirementAge: 51 },
    ]);
    expect(householdTargets([younger, older], 51, asOf)).toEqual([
      { id: "younger", targetRetirementAge: 51 },
      { id: "older", targetRetirementAge: 55 },
    ]);
  });
});
