import { describe, it, expect } from "vitest";
import { memberDifferenceLine } from "@/lib/member-view-copy";

describe("memberDifferenceLine", () => {
  it("names the share and the member's own stop age", () => {
    const line = memberDifferenceLine({ name: "Priya", share: 0.5, stopAge: 50, householdStopAge: 47 });
    expect(line).toContain("Priya's own money and costs plus 50% of shared;");
    expect(line).toContain("family goals");
    expect(line).toContain("It stops at 50, not 47.");
    expect(line).toContain("after stopping");
    expect(line).toContain("these savings still carry the family's present costs");
  });

  it("says nothing about stop age when both are the same", () => {
    const line = memberDifferenceLine({ name: "Rohit", share: 0.6, stopAge: 47, householdStopAge: 47 });
    expect(line).toContain("60%");
    expect(line).not.toContain("It stops at");
  });
});
