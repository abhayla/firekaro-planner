import { describe, it, expect } from "vitest";
import { stackLabels, labelWidth, type LabelledPin } from "./ladder-labels";

const pin = (x: number, amountText: string, subText: string): LabelledPin => ({ x, amountText, subText });

function overlaps(pins: LabelledPin[]) {
  const { places } = stackLabels(pins, 640);
  return pins.some((a, i) =>
    pins.some(
      (b, j) =>
        i < j &&
        places[i]!.row === places[j]!.row &&
        Math.abs(places[i]!.labelX - places[j]!.labelX) < (labelWidth(a) + labelWidth(b)) / 2,
    ),
  );
}

describe("milestone ladder labels", () => {
  it("stacks labels that would print over each other", () => {
    const close = [
      pin(560, "You · ₹5.00 Cr", "today"),
      pin(380, "₹3.10 Cr", "Lean · 45"),
      pin(555, "₹4.95 Cr", "Regular · 47"),
      pin(600, "₹5.60 Cr", "Fat · 50"),
    ];
    expect(overlaps(close)).toBe(false);
    expect(stackLabels(close, 640).rows).toBeGreaterThan(1);
  });

  it("keeps one row when the pins are apart, and keeps labels inside the frame", () => {
    const apart = [pin(38, "You · ₹10.0 L", "today"), pin(250, "₹2 Cr", "Lean"), pin(420, "₹3 Cr", "Regular"), pin(602, "₹5 Cr", "Fat")];
    const { places, rows } = stackLabels(apart, 640);
    expect(rows).toBe(1);
    places.forEach((p, i) => {
      expect(p.labelX - labelWidth(apart[i]!) / 2).toBeGreaterThanOrEqual(0);
      expect(p.labelX + labelWidth(apart[i]!) / 2).toBeLessThanOrEqual(640);
    });
  });
});
