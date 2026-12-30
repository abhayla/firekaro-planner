export interface LabelledPin {
  x: number;
  amountText: string;
  subText: string;
}

export interface LabelPlace {
  labelX: number;
  /** 0 is next to the rail; higher rows sit further from it. */
  row: number;
}

/** Widest of the two lines, at the ladder's 12px mono and 11px sans. */
export const labelWidth = (p: LabelledPin): number =>
  Math.max(p.amountText.length * 7.4, p.subText.length * 6.2);

const GAP = 8;

/**
 * Where each pin's label goes: centred on the pin, pulled inside the frame, and moved out a row
 * when it would print over a label already placed.
 */
export function stackLabels(pins: LabelledPin[], width: number): { places: LabelPlace[]; rows: number } {
  const places: LabelPlace[] = pins.map(() => ({ labelX: 0, row: 0 }));
  const rowEnds: number[] = [];
  const order = pins.map((_, i) => i).sort((a, b) => pins[a]!.x - pins[b]!.x);
  for (const i of order) {
    const half = labelWidth(pins[i]!) / 2;
    const labelX = Math.min(Math.max(pins[i]!.x, half), width - half);
    let row = 0;
    while (row < rowEnds.length && labelX - half < rowEnds[row]! + GAP) row++;
    rowEnds[row] = labelX + half;
    places[i] = { labelX, row };
  }
  return { places, rows: Math.max(1, rowEnds.length) };
}
