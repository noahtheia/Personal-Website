// Where a month sits on the growth-inflation plane of the two pillar indexes,
// described in neutral words. The site has one set of regime names, the
// Signals engine's (lib/regime/labels.ts, read from the regime JSON); the
// pillar scatter on the overview only says which side of trend each index is
// on. Kept apart from the view builders so the client chart stays small. Pure.

export type RegimePoint = { date: string; growth: number; inflation: number };

export type Side = "above" | "below";

export type Quadrant = {
  key: "up-up" | "up-down" | "down-up" | "down-down";
  growth: Side;
  inflation: Side;
  /** "growth above trend, inflation above trend". */
  label: string;
};

/** Zero counts as above trend, so a reading exactly on an axis has one side. */
export function sideOf(v: number): Side {
  return v >= 0 ? "above" : "below";
}

/** The quadrant of a growth and an inflation reading, each in σ from its own trend. */
export function quadrantOf(growth: number, inflation: number): Quadrant {
  const g = sideOf(growth);
  const i = sideOf(inflation);
  return {
    key: `${g === "above" ? "up" : "down"}-${i === "above" ? "up" : "down"}` as Quadrant["key"],
    growth: g,
    inflation: i,
    label: `growth ${g} trend, inflation ${i} trend`,
  };
}

/** The four quadrants, for corner labels: [growth side, inflation side]. */
export const QUADRANTS: readonly [Side, Side][] = [
  ["below", "above"],
  ["above", "above"],
  ["below", "below"],
  ["above", "below"],
];
