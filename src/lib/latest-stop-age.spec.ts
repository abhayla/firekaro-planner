import { describe, it, expect } from "vitest";
import { isAnswerAge, latestStopAge } from "./latest-stop-age";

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
});
