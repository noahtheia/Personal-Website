// The growth-inflation quadrant a month sits in, from the two pillar indexes.
// Kept apart from the view builders so the client chart stays small. Pure.

export type RegimePoint = { date: string; growth: number; inflation: number };

export type Regime = { key: "overheating" | "goldilocks" | "stagflation" | "slowdown"; label: string; blurb: string };

export const REGIMES: Record<Regime["key"], Regime> = {
  overheating: { key: "overheating", label: "Overheating", blurb: "growth and inflation both above trend" },
  goldilocks: { key: "goldilocks", label: "Goldilocks", blurb: "growth above trend, inflation below" },
  stagflation: { key: "stagflation", label: "Stagflation risk", blurb: "growth below trend, inflation above" },
  slowdown: { key: "slowdown", label: "Slowdown", blurb: "growth and inflation both below trend" },
};

/** Zero counts as above trend, so a reading exactly on an axis has one quadrant. */
export function regimeOf(growth: number, inflation: number): Regime {
  if (growth >= 0) return inflation >= 0 ? REGIMES.overheating : REGIMES.goldilocks;
  return inflation >= 0 ? REGIMES.stagflation : REGIMES.slowdown;
}
