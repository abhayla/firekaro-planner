import { describe, it, expect } from "vitest";
import { isAnswerAge, isAnswerYears, latestStopAge } from "./latest-stop-age";

describe("latest stop age", () => {
  it("is 70, or ten years before the plan ends when that is earlier", () => {
    expect(latestStopAge(90)).toBe(70);
    expect(latestStopAge(75)).toBe(65);
  });
  it("quotes ages up to it and nothing later", () => {
    expect(isAnswerAge(70, 90)).toBe(true);
    expect(isAnswerAge(71, 90)).toBe(false);
    expect(isAnswerAge(null, 90)).toBe(false);
    expect(isAnswerAge(Infinity, 90)).toBe(false);
  });
  it("keeps today as an answer for someone already past the limit", () => {
    expect(isAnswerAge(72, 90, 72)).toBe(true);
    expect(isAnswerAge(73, 90, 72)).toBe(false);
    expect(isAnswerYears(0, 72, 90)).toBe(true);
    expect(isAnswerYears(1, 72, 90)).toBe(false);
    expect(isAnswerYears(20, 55, 90)).toBe(false);
  });
});
