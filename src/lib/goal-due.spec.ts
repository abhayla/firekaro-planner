import { describe, it, expect } from "vitest";
import { paidGoalWhen } from "./goal-due";

describe("paidGoalWhen", () => {
  // Before a birthday the plan's year is one behind the calendar's: the goal keeps its own year.
  it("matches a shortfall in the plan's year frame", () => {
    expect(paidGoalWhen(2026, 5, [{ year: 2031 }])).toContain("due 2031");
    expect(paidGoalWhen(2026, 5, [{ year: 2031 }])).toContain("borrow");
    expect(paidGoalWhen(2026, 5, [{ year: 2032 }])).toContain("taken from your savings");
  });
});
