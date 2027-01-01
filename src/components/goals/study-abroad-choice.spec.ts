import { describe, it, expect } from "vitest";
import { possibleSameCourse } from "@/lib/study-abroad-effect";

const names = ["Asha", "Ravi"];
const goals = (...labels: string[]) => labels.map((label) => ({ label }));
const found = (typed: string, ...labels: string[]) =>
  possibleSameCourse(goals(...labels), typed, names).map((g) => g.label);

describe("education goals that could be the course being added", () => {
  it("asks about every one of two unnamed goals", () => {
    expect(found("College abroad", "School fees", "College fund")).toEqual(["School fees", "College fund"]);
  });
  it("asks about every goal for the same child, and unnamed ones", () => {
    expect(found("Asha abroad", "Asha school fees", "Asha abroad", "College fund")).toHaveLength(3);
  });
  it("leaves out a goal that names the other child", () => {
    expect(found("Asha abroad", "Ravi's degree")).toEqual([]);
  });
});
